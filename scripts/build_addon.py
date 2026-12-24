"""Unified build, verification, dev-pack sync, and .mcaddon packager for Infected Mutants.

Source of truth: addon/Enhanced Mutant Creatures BP and addon/Enhanced Mutant Creatures RP.
Unlike the legacy export_addon.py, this script never overwrites animation controllers,
revised model clips, or hand-maintained behavior scripts.

Usage:
    python scripts/build_addon.py
"""
from __future__ import annotations

import json
import os
import pathlib
import re
import subprocess
import sys
import zipfile
from concurrent.futures import ThreadPoolExecutor

ROOT = pathlib.Path(__file__).resolve().parent.parent
ADDON_DIR = ROOT / "addon"
BP_DIR = ADDON_DIR / "Enhanced Mutant Creatures BP"
RP_DIR = ADDON_DIR / "Enhanced Mutant Creatures RP"
SCRIPTS_DIR = ROOT / "scripts"
MCADDON_PATH = ADDON_DIR / "Enhanced Mutant Creatures.mcaddon"

EXPECTED_RP_UUID = "ab8a9894-2bd7-443c-bd60-0f357408deb5"
EXPECTED_BP_UUID = "73778e40-cf26-4125-913a-95868d0f61b3"
MIRRORED_SCRIPTS = ("slam.js", "vortex.js", "barrage.js")


def read_json(path: pathlib.Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def sync_mirrored_scripts() -> None:
    bp_scripts = BP_DIR / "scripts"
    for name in MIRRORED_SCRIPTS:
        src = bp_scripts / name
        dst = SCRIPTS_DIR / name
        if src.exists() and (not dst.exists() or dst.read_bytes() != src.read_bytes()):
            dst.write_bytes(src.read_bytes())


def validate_packs() -> int:
    json_count = 0
    for pack in (BP_DIR, RP_DIR):
        for f in sorted(pack.rglob("*.json")):
            read_json(f)
            json_count += 1

    # Bedrock rejects the whole property list when a float default is encoded as an integer.
    for f in (BP_DIR / "entities").glob("*.json"):
        props = read_json(f)["minecraft:entity"]["description"].get("properties", {})
        for key, spec in props.items():
            if spec["type"] == "float":
                assert type(spec["default"]) is float, f"{f.name}: {key} requires a float default"
                assert all(type(n) is float for n in spec["range"]), f"{f.name}: {key} requires float bounds"

    # 1. Manifest UUIDs & dependencies
    rp_manifest = read_json(RP_DIR / "manifest.json")
    bp_manifest = read_json(BP_DIR / "manifest.json")
    assert rp_manifest["header"]["uuid"] == EXPECTED_RP_UUID, "RP header UUID drifted!"
    assert bp_manifest["header"]["uuid"] == EXPECTED_BP_UUID, "BP header UUID drifted!"
    assert any(d.get("uuid") == EXPECTED_RP_UUID for d in bp_manifest["dependencies"]), "BP missing RP dependency"
    assert any(d.get("uuid") == EXPECTED_BP_UUID for d in rp_manifest["dependencies"]), "RP missing BP dependency"
    assert any(d.get("module_name") == "@minecraft/server" for d in bp_manifest["dependencies"]), "BP missing @minecraft/server"

    # 2. RP animations, controllers, particles, sounds, geometry cross-checks
    entity_desc = read_json(RP_DIR / "entity/mutant_zombie.entity.json")["minecraft:client_entity"]["description"]
    anims = read_json(RP_DIR / "animations/mutant_zombie.animation.json")["animations"]
    anims.update(read_json(RP_DIR / "animations/mutant_zombie_posture.animation.json")["animations"])
    controllers = read_json(RP_DIR / "animation_controllers/mutant_zombie.animation_controllers.json")["animation_controllers"]
    geo_bones = {
        b["name"]
        for b in read_json(RP_DIR / "models/entity/mutant_zombie.geo.json")["minecraft:geometry"][0]["bones"]
    }
    particle_ids = {
        read_json(p)["particle_effect"]["description"]["identifier"]
        for p in (RP_DIR / "particles").glob("*.particle.json")
    }

    for alias, ref in entity_desc["animations"].items():
        if ref.startswith("animation."):
            assert ref in anims, f"Missing animation {ref} (alias {alias})"
        elif ref.startswith("controller."):
            assert ref in controllers, f"Missing controller {ref} (alias {alias})"

    for eff_alias, pid in entity_desc.get("particle_effects", {}).items():
        if pid.startswith("infected:"):
            assert pid in particle_ids, f"Missing custom particle {pid} (alias {eff_alias})"

    bank = read_json(RP_DIR / "sounds/sound_definitions.json")["sound_definitions"]
    refs = set(entity_desc["sound_effects"].values())
    for script in (BP_DIR / "scripts").glob("*.js"):
        refs.update(re.findall(r"infected[.]mutant[.]\w+", script.read_text(encoding="utf-8")))
    for event in refs:
        if event.startswith("infected.mutant."):
            assert event in bank and bank[event]["sounds"], f"Missing audio event {event}"
    for event in bank.values():
        for sample in event["sounds"]:
            path = RP_DIR / (sample + ".ogg")
            assert path.read_bytes().startswith(b"OggS"), f"Invalid audio asset {path}"

    for anim_name, clip in anims.items():
        for bone_name in clip.get("bones", {}):
            assert bone_name in geo_bones, f"Animation {anim_name} references unknown bone {bone_name}"
        for ts, sound in clip.get("sound_effects", {}).items():
            assert 0 <= float(ts) < clip["animation_length"], f"Sound outside {anim_name}@{ts}"
            eff = sound["effect"]
            assert eff in entity_desc["sound_effects"], f"Animation {anim_name}@{ts} references unknown sound {eff}"

    for ctl_name, ctl in controllers.items():
        states = ctl["states"]
        for st_name, st in states.items():
            for alias in st.get("animations", []):
                anim_key = next(iter(alias)) if isinstance(alias, dict) else alias
                assert anim_key in entity_desc["animations"], f"Controller {ctl_name}.{st_name} missing alias {anim_key}"
            for tr in st.get("transitions", []):
                target_state = next(iter(tr))
                assert target_state in states, f"Controller {ctl_name}.{st_name} transitions to missing state {target_state}"

    # 3. BP items -> RP item_texture.json -> PNG texture files
    item_tex = read_json(RP_DIR / "textures/item_texture.json")["texture_data"]
    for item_file in (BP_DIR / "items").glob("*.json"):
        item_data = read_json(item_file)["minecraft:item"]
        icon_key = item_data["components"]["minecraft:icon"]["textures"]["default"]
        assert icon_key in item_tex, f"Item {item_file.name} icon '{icon_key}' missing in item_texture.json"
        tex_rel = item_tex[icon_key]["textures"]
        tex_path = RP_DIR / f"{tex_rel}.png"
        assert tex_path.exists(), f"Missing item texture file: {tex_path}"

    # 4. BP delayed attack, timer sync & damage_sensor cause whitelist
    valid_causes = {
        "all", "anvil", "block_explosion", "charging", "contact", "drowning", "entity_attack",
        "entity_explosion", "fall", "falling_block", "fire", "fire_tick", "fireworks", "fly_into_wall",
        "freezing", "lava", "lightning", "mace_smash", "magic", "magma", "none", "override", "piston",
        "projectile", "ram_attack", "SelfDestruct", "self_destruct", "sonic_boom", "soul_campfire",
        "stalactite", "stalagmite", "starve", "suffocation", "temperature", "thorns", "void", "wither",
    }
    bp_entity = read_json(BP_DIR / "entities/mutant_zombie.json")["minecraft:entity"]
    for grp_name, grp in bp_entity.get("component_groups", {}).items():
        ds = grp.get("minecraft:damage_sensor")
        if ds:
            for trig in ds.get("triggers", []):
                cause = trig.get("cause")
                if cause is not None:
                    assert cause in valid_causes, f"{grp_name}: invalid Bedrock damage_sensor cause '{cause}'"
    for phase in ("normal", "enraged"):
        atk = bp_entity["component_groups"][f"infected:phase_{phase}"]["minecraft:behavior.delayed_attack"]
        assert round(atk["hit_delay_pct"] * atk["attack_duration"] * 20) == 12
        assert round(atk["attack_duration"] * 20) == 32

    for group, clip_alias in (("emerging", "spawn"), ("roar_active", "roar"), ("dying", "death")):
        timer_val = bp_entity["component_groups"][f"infected:{group}"]["minecraft:timer"]["time"]
        anim_len = anims[entity_desc["animations"][clip_alias]]["animation_length"]
        assert timer_val == anim_len, f"{group} timer {timer_val} != {clip_alias} length {anim_len}"

    validate_skeleton()
    validate_golem()
    validate_enderman()
    validate_battles()
    validate_marrow()
    validate_hitstop()
    return json_count


def validate_golem():
    """The golem's shipped art must equal a fresh export, and its script must be able to play all of it."""
    import math
    import numpy as np
    import export_golem as X

    name, prefix = X.NAME, X.PREFIX
    source = ROOT / "models/Mutant Iron Golem"
    client = read_json(RP_DIR / f"entity/{name}.entity.json")["minecraft:client_entity"]["description"]
    server = read_json(BP_DIR / f"entities/{name}.json")["minecraft:entity"]
    props = server["description"]["properties"]
    ctl = read_json(RP_DIR / f"animation_controllers/{name}.animation_controllers.json")["animation_controllers"]
    shipped = read_json(RP_DIR / f"animations/{name}.animation.json")["animations"]
    module = (BP_DIR / "scripts/golem_clips.js").read_text(encoding="utf-8")
    const = lambda k: json.loads(re.search(rf"export const {k} = (.*?);\n(?://|export|$)", module, re.S)[1])
    listed = const("POSES")
    ticks, table = const("ticks"), const("CUES")

    if source.exists():
        model, geo, clips, names, poses, cues = X.build()
        assert (RP_DIR / f"textures/entity/{name}.png").read_bytes() == (source / f"textures/{name}.png").read_bytes()
        assert read_json(RP_DIR / f"models/entity/{name}.geo.json") == json.loads(json.dumps(geo))
        assert shipped == json.loads(json.dumps(clips)), "Golem clips differ from the model: run export_golem.py"
        bones = {b["name"]: b for b in geo["minecraft:geometry"][0]["bones"]}
        assert len(bones) == 74 and sum(len(b.get("cubes", [])) for b in bones.values()) == 721 and len(names) == 148 and len(model["animations"]) == 144

        # Every source key survives the axis conversion, including multi-turn rotations and root height.
        for a in model["animations"]:
            clip = shipped[a["name"].replace(X.SOURCE_PREFIX, prefix)]
            assert abs(clip["animation_length"] - a["length"]) < 1e-4
            rate = X.RATE.get(a["name"].removeprefix(X.SOURCE_PREFIX))
            assert not rate or clip["anim_time_update"].endswith(f"* {rate}"), a["name"]
            assert (clip.get("loop") is True) == (a["loop"] == "loop") and not (a["loop"] == "hold" and clip.get("loop") != "hold_on_last_frame")
            for an in a["animators"].values():
                for k in an["keyframes"]:
                    keys = clip["bones"][an["name"]][k["channel"]]
                    got = keys[str(X.num(k["time"]))] if isinstance(keys, dict) else keys
                    sign = {"rotation": (-1, -1, 1), "position": (-1, 1, 1), "scale": (1, 1, 1)}[k["channel"]]
                    want = [float(k["data_points"][0][c]) * s for c, s in zip("xyz", sign)]
                    assert all(abs(g - w) < 1e-3 for g, w in zip(got, want)), (a["name"], an["name"], k["time"])

        assert sorted(listed) == sorted(poses)
        assert module == X.clip_module(clips, names, listed, cues), "golem_clips.js is stale: run export_golem.py"
        for clip, times in cues.items():
            assert table[clip] == [X.tick(t, clip) for t in times] and all(0 <= t < ticks[clip] for t in table[clip])
    else:
        geo = read_json(RP_DIR / f"models/entity/{name}.geo.json")
        clips = shipped
        bones = {b["name"]: b for b in geo["minecraft:geometry"][0]["bones"]}
        names = [k.removeprefix(prefix) for k in shipped if k.startswith(prefix) and k not in (prefix + X.LIVE, prefix + X.AIM)]
        assert len(bones) == 74 and sum(len(b.get("cubes", [])) for b in bones.values()) == 721

    # Controllers: complete state machines in index order; together they play all source and generated clips.
    root = "controller.animation." + X.SPACE + name
    assert client["scripts"]["animate"] == ["actions"] + [l + "_layer" for l in X.LAYERS] + [X.AIM]
    played = set()
    for prop, states, key in [("pose", listed, root)] + [(l, s, f"{root}.{l}") for l, s in X.LAYERS.items()]:
        assert list(ctl[key]["states"]) == states and ctl[key]["initial_state"] == states[0]
        assert props["infected:" + prop]["range"] == [0, len(states) - 1] and props["infected:" + prop]["client_sync"]
        for st_name, st in ctl[key]["states"].items():
            assert st.get("animations") != [], (key, st_name)
            for alias in st.get("animations", []):
                assert client["animations"][alias] in shipped
                played.add(alias)
            assert st["transitions"] == [{b: f"q.property('infected:{prop}') == {j}"} for j, b in enumerate(states) if b != st_name]
    assert played == set(names) | {X.LIVE}, set(names) ^ played
    assert props["infected:aim_pitch"]["type"] == "float" and "infected:upper" not in props
    assert not ctl[root]["states"]["saw_spin"].get("blend_transition"), "blending saw_spin would unwind a full turn"
    assert listed[-10:-6] == ["saw_cyclone", "magnetic_execution", "furnace_death_ray", "rampage_kick"] and all(n.startswith("cannon_") for n in listed[-6:]) and not ctl[root]["states"]["saw_cyclone"].get("blend_transition")
    turns = shipped[prefix+"saw_cyclone"]["bones"]["Root"]["rotation"]
    assert list(turns.values())[-1][1] == 720
    assert server["components"]["minecraft:health"]["max"] == server["components"]["minecraft:health"]["value"] == 1800
    assert len(props) <= 32, "Bedrock allows 32 properties per entity"

    # Overlays never key a channel the visible body or a higher layer is already using.
    silent = const("CONFLICTS")
    for body in listed:
        for layer in ("furnace", "barrel", "shot", "exhaust", "arms", "hand", "saw", "engine"):
            for clip in X.LAYERS[layer][1:]:
                if X.channels(clips, body) & X.channels(clips, clip):
                    assert clip in silent.get(body, []), (body, clip)
    order = list(X.LAYERS)
    for i, a in enumerate(order):
        for b in order[i + 1:]:
            for x in X.LAYERS[a][1:]:
                for y in X.LAYERS[b][1:]:
                    if X.channels(clips, x) & X.channels(clips, y):
                        assert y in silent.get(x, []), (x, y)

    # The saw motor swaps clips at these offsets, so links must sit exactly on link positions.
    rig = X.Rig(geo, {k: v for k, v in clips.items() if k not in (prefix + X.LIVE, prefix + X.AIM)})
    centers = lambda off: [rig.point(f"Link_{i:02}", np.array(bones[f"Link_{i:02}"]["pivot"]) * (-1, 1, 1), off) for i in range(24)]
    rest = centers(rig.offsets([]))
    for clip, t, shift in (("saw_idle", .4, 3), ("saw_start", 1.6, 0), ("saw_active", .8, 0), ("saw_stop", 1.6, 0)):
        moved = centers(rig.offsets([(clip, t)]))
        assert max(np.linalg.norm(moved[i] - rest[(i + shift) % 24]) for i in range(24)) < .01, clip
    # Root height correction keeps the wreck on the floor.
    assert "position" in shipped[prefix + "death_hold"]["bones"]["Root"]

    death = [ticks[c] for c in listed if c.startswith("death_") and c != "death_hold"]
    assert sum(death) == 107 and server["component_groups"]["infected:dying"]["minecraft:timer"]["time"] >= 5.35 + .25
    event = server["events"]["infected:start_dying"]["set_property"]
    assert event["infected:pose"] == listed.index("death_start") and all(event["infected:" + l] == 0 for l in X.LAYERS)
    assert props["infected:pose"]["default"] == listed.index("spawn")
    assert (BP_DIR / f"loot_tables/entities/{name}.json").exists() and (BP_DIR / f"spawn_rules/{name}.json").exists()

    script = (BP_DIR / "scripts/golem.js").read_text(encoding="utf-8")
    bank = read_json(RP_DIR / "sounds/sound_definitions.json")["sound_definitions"]
    for event_name in set(re.findall(r'cry\(s,"(\w+)"', script)):
        assert bank["infected.mutant." + event_name]["sounds"], event_name
    particles = {read_json(p)["particle_effect"]["description"]["identifier"] for p in (RP_DIR / "particles").glob("*.json")}
    for effect in set(re.findall(r'"(?:infected:)?((?:golem_(?:%s)|slam_dirt_)\w*)"' % "ray|arc|steam|smoke|sparks|embers|muzzle|flash|shock|mark|tracer|laser", script)):
        assert "infected:" + effect in particles or "infected.mutant." + effect in bank, effect
    for part in (name + "_shell", name + "_round"):
        c = read_json(RP_DIR / f"entity/{part}.entity.json")["minecraft:client_entity"]["description"]
        assert c["identifier"] == read_json(BP_DIR / f"entities/{part}.json")["minecraft:entity"]["description"]["identifier"]
        assert (RP_DIR / f"textures/entity/{part}.png").exists() and (RP_DIR / f"models/entity/{part}.geo.json").exists()
    lang = (RP_DIR / "texts/en_US.lang").read_text(encoding="utf-8")
    assert f"item.spawn_egg.entity.infected:{name}.name=" in lang and f"entity.infected:{name}.name=" in lang


def validate_enderman():
    """Shipped art must equal a fresh export, and every source key must survive it."""
    import numpy as np
    import export_enderman as X

    name = X.NAME
    poses = X.shipped_poses()
    if X.SOURCE.exists():
        model, geo, clips, names = X.build()
        same = lambda path, data: read_json(path) == json.loads(json.dumps(data))
        assert sorted(poses) == sorted(names) and len(names) == 123
        assert same(RP_DIR / f"models/entity/{name}.geo.json", geo), "run export_enderman.py"
        assert same(RP_DIR / f"animations/{name}.animation.json", {"format_version": "1.8.0", "animations": clips}), "run export_enderman.py"
        assert same(RP_DIR / f"animation_controllers/{name}.animation_controllers.json",
                    {"format_version": "1.10.0", "animation_controllers": X.controllers(poses)})
        entity, body = X.client(poses)
        assert same(RP_DIR / f"entity/{name}.entity.json", entity) and same(RP_DIR / f"render_controllers/{name}.render_controllers.json", body)
        assert (BP_DIR / "scripts/enderman_clips.js").read_text(encoding="utf-8") == X.clip_module(geo, clips, poses)
        flying, spin = X.block_client()
        assert same(RP_DIR / f"models/entity/{name}_block.geo.json", X.block_art(geo)) and same(RP_DIR / f"render_controllers/{name}_block.render_controllers.json", X.block_controllers())
        assert same(RP_DIR / f"entity/{name}_block.entity.json", flying) and same(RP_DIR / f"animations/{name}_block.animation.json", spin)
        for owner in (name, name + "_block"):
            assert read_json(BP_DIR / f"entities/{owner}.json")["minecraft:entity"]["description"]["properties"]["infected:block_look"]["range"] == [0, len(X.LOOKS) - 1]
        assert X.texture(model)[1] > 100
        for look, image in X.skins(model).items():
            with X.Image.open(RP_DIR / f"textures/entity/{name}{'' if look == 'default' else '_' + look}.png") as shipped:
                assert np.array_equal(np.array(shipped), np.array(image)), look

        bones = {b["name"] for b in geo["minecraft:geometry"][0]["bones"]}
        assert len(bones) == 88 and sum(len(b.get("cubes", [])) for b in geo["minecraft:geometry"][0]["bones"]) == 321
        for a in model["animations"]:
            clip = clips.get(a["name"].replace(X.SOURCE_PREFIX, X.PREFIX))
            if not clip:
                continue
            assert set(clip["bones"]) <= bones
            for an in a["animators"].values():
                by_kind = {}
                for k in an["keyframes"]:
                    by_kind.setdefault(k["channel"], []).append(k)
                for kind, keys in by_kind.items():
                    out = clip["bones"][an["name"]][kind]
                    sign = np.array({"rotation": (-1, -1, 1), "position": (-1, 1, 1), "scale": (1, 1, 1)}[kind])
                    point = lambda p: np.array([float(p[c]) for c in "xyz"]) * sign
                    single = [k for k in keys if len(k["data_points"]) == 1]
                    split = [k for k in keys if len(k["data_points"]) > 1]
                    want = np.array([point(k["data_points"][0]) for k in single])
                    flat = [(float(t), x) for t, v in out.items() for x in ((v["pre"], v["post"]) if isinstance(v, dict) else (v,))] if isinstance(out, dict) else [(0, out)]
                    ts, vs = np.array([f[0] for f in flat]), np.array([f[1] for f in flat], float)
                    got = np.array([np.interp([X.num(k["time"]) for k in single], ts, axis) for axis in vs.T]).T
                    assert np.abs(got - want).max() < X.TOLERANCE[kind] + .02, (a["name"], an["name"], kind)
                    for k in split:
                        pair = out[str(X.num(k["time"]))]
                        for side, p in zip(("pre", "post"), k["data_points"]):
                            assert np.abs(np.array(pair[side]) - point(p)).max() < 1e-3, (a["name"], an["name"], k["time"])
    else:
        clips = read_json(RP_DIR / f"animations/{name}.animation.json")["animations"]
        geo = read_json(RP_DIR / f"models/entity/{name}.geo.json")
        bones = {b["name"] for b in geo["minecraft:geometry"][0]["bones"]}
        assert len(bones) == 88 and sum(len(b.get("cubes", [])) for b in geo["minecraft:geometry"][0]["bones"]) == 321

    server = read_json(BP_DIR / f"entities/{name}.json")["minecraft:entity"]
    props = server["description"]["properties"]
    assert props["infected:pose"]["range"] == [0, len(poses) - 1] and props["infected:pose"]["default"] == poses.index("spawn")
    assert (BP_DIR / server["components"]["minecraft:loot"]["table"]).exists()
    assert server["events"]["infected:start_dying"]["set_property"]["infected:pose"] == poses.index("death")
    assert abs(server["component_groups"]["infected:dying"]["minecraft:timer"]["time"] - clips[X.PREFIX + "death"]["animation_length"] - .1) < .01
    script = (BP_DIR / "scripts/enderman.js").read_text(encoding="utf-8")
    bank = read_json(RP_DIR / "sounds/sound_definitions.json")["sound_definitions"]
    calls = re.findall(r'(?:cry\(s|voice\(s|noise\([\w.]+),("[\w.]+")?', script)
    assert calls.count("") == 4, "Enderman sound names must be literals"  # the 4 are the helpers themselves
    sounds = {c.strip('"') for c in calls} - {""}
    assert sounds & {n for n in sounds if "." in n} <= {"dig.stone"}, sounds
    assert all(bank["infected.mutant." + n]["sounds"] for n in sounds if "." not in n)
    unused = {n.removeprefix("infected.mutant.") for n in bank if n.startswith("infected.mutant.ender_")} - sounds
    assert not unused, f"Unused Enderman sounds: {unused}"
    health = server["components"]["minecraft:health"]
    assert health["value"] == health["max"] == int(re.search(r"\[ENDERMAN\]: (\d+)", (BP_DIR / "scripts/battle_tools.js").read_text(encoding="utf-8")).group(1))
    particles = {read_json(p)["particle_effect"]["description"]["identifier"] for p in (RP_DIR / "particles").glob("*.json")}
    echo = read_json(BP_DIR / "entities/ender_echo.json")["minecraft:entity"]
    client_echo = read_json(RP_DIR / "entity/ender_echo.entity.json")["minecraft:client_entity"]["description"]
    assert echo["description"]["identifier"] == client_echo["identifier"] == "infected:ender_echo"
    assert echo["components"]["minecraft:timer"]["time"] < 1
    assert client_echo["animations"]["feint"] in read_json(RP_DIR / "animations/mutant_enderman.animation.json")["animations"]
    assert set(re.findall(r'"(infected:(?:slam|ender)_\w+)"', script)) - {"infected:ender_minion", "infected:ender_echo"} <= particles
    assert "minecraft:timer" in read_json(BP_DIR / "entities/ender_minion.json")["minecraft:entity"]["components"]
    lang = (RP_DIR / "texts/en_US.lang").read_text(encoding="utf-8")
    assert f"item.spawn_egg.entity.infected:{name}.name=" in lang and f"entity.infected:{name}.name=" in lang


def validate_skeleton():
    for name, count, cubes, texture in (
        ("mutant_skeleton_archer", 73, 574, "archer_crossbow.png"),
        ("mutant_skeleton_arrow", 5, 30, "mutant_skeleton_arrow.png"),
        ("mutant_skeleton_harpoon", 1, 40, "mutant_skeleton_harpoon.png"),
        ("mutant_skeleton_chain", 65, 64 * 8, "mutant_skeleton_chain.png"),
    ):
        source = ROOT / "models" / name.replace("_", " ").title()
        client = read_json(RP_DIR / f"entity/{name}.entity.json")["minecraft:client_entity"]["description"]
        server = read_json(BP_DIR / f"entities/{name}.json")["minecraft:entity"]
        assert server["description"]["identifier"] == client["identifier"] == "infected:" + name
        geo = read_json(RP_DIR / f"models/entity/{name}.geo.json")["minecraft:geometry"][0]
        assert geo["description"]["identifier"] == client["geometry"]["default"]
        bones = {b["name"] for b in geo["bones"]}
        assert len(bones) == count and sum(len(b.get("cubes", [])) for b in geo["bones"]) == cubes
        if source.exists():
            assert (RP_DIR / (client["textures"]["default"] + ".png")).read_bytes() == (source / "textures" / texture).read_bytes()
        path = RP_DIR / f"animations/{name}.animation.json"
        clips = read_json(path)["animations"]
        lower = {}
        if name.endswith("archer"):
            lower_path = RP_DIR / "animations/mutant_skeleton_archer_lower.animation.json"
            lower = read_json(lower_path)["animations"]
            if source.exists():
                import hitstop  # the exported gait loops, paced for hit-stop
                expected = read_json(source / "exports/moving_lower.animation.json")["animations"]
                assert lower == {k: hitstop.pace(clip) for k, clip in expected.items()}
        controllers = {client["animations"].get(k) for k in ("actions", "upper", "voice")}
        assert set(clips) | set(lower) == set(client["animations"].values()) - controllers
        for clip in lower.values():
            assert set(clip["bones"]) <= bones, set(clip["bones"]) - bones
        for clip in clips.values():
            assert set(clip["bones"]) <= bones, set(clip["bones"]) - bones
        if not name.endswith("archer"):
            if name.endswith("chain"):
                links = server["description"]["properties"]["infected:links"]
                assert links["type"] == "int" and links["client_sync"] and links["range"] == [0, 64]
                vis = read_json(RP_DIR / f"render_controllers/{name}.render_controllers.json")["render_controllers"][client["render_controllers"][0]]["part_visibility"]
                assert vis == [{f"link_{i}": f"q.property('infected:links') > {i}"} for i in range(64)]
            for axis in ("yaw", "pitch"):
                prop = server["description"]["properties"]["infected:" + axis]
                assert prop["type"] == "float" and prop["client_sync"]
            continue
        # Shipped clips must match the source export exactly; the source may be ahead
        # (new clips still being authored) until the next export_skeleton.py run.
        import hitstop  # shipped clips are the source export, paced for hit-stop
        upstream = {k: hitstop.pace(clip) for k, clip in read_json(source / "exports" / path.name)["animations"].items()}
        assert len(clips) >= 59 and all(upstream.get(k) == v for k, v in clips.items())
        controller = read_json(RP_DIR / f"animation_controllers/{name}.animation_controllers.json")
        states = controller["animation_controllers"][client["animations"]["actions"]]["states"]
        upper_states = controller["animation_controllers"][client["animations"]["upper"]]["states"]
        # An empty animations list makes Bedrock discard the whole controller file (no animation at all).
        for cname, ctl in controller["animation_controllers"].items():
            for sname, st in ctl["states"].items():
                assert st.get("animations", None) != [], f"{cname}.{sname} has an empty animations list"
        assert client["scripts"]["animate"] == ["actions", "upper", "voice"]
        voice = controller["animation_controllers"][client["animations"]["voice"]]["states"]
        assert voice["cackle"]["animations"] == ["jaw_movement"]
        assert set(clips[client["animations"]["jaw_movement"]]["bones"]) == {"Mandible"}
        assert server["description"]["properties"]["infected:voice"]["range"] == [0, 1]
        table_src = (BP_DIR / "scripts/archer_clips.js").read_text()
        ticks = json.loads(table_src.split("export const ticks = ", 1)[1].split(";", 1)[0])
        upper = json.loads(table_src.split("export const UPPER = ", 1)[1].split(";", 1)[0])
        assert list(upper_states) == upper and upper[0] == "none"
        assert server["description"]["properties"]["infected:upper"]["range"] == [0, len(upper) - 1]
        for i, u in enumerate(upper):
            assert upper_states[u].get("animations") == ([u] if i else None)
            assert upper_states[u]["transitions"] == [{v: f"q.property('infected:upper') == {j}"} for j, v in enumerate(upper) if v != u]
            if i:
                bones_keyed = {b.lower() for b in clips[client["animations"][u]]["bones"]}
                assert not bones_keyed & {"root", "pelvis"}, (u, bones_keyed & {"root", "pelvis"})
        assert list(states) == list(ticks)
        assert server["description"]["properties"]["infected:pose"]["range"] == [0,len(ticks)-1]
        for clip, duration in {"deadeye_aim":40,"deadeye_fire":13,"deadeye_escape":22,"deadeye_point":18,"marrow_snap":19,
                               "scatter_burst":12,"scatter_form":14}.items():
            assert ticks[clip] == duration, clip
        effects = {read_json(p)["particle_effect"]["description"]["identifier"] for p in (RP_DIR / "particles").glob("*.json")}
        assert "infected:marrow_burst" in effects
        assert server["description"]["properties"]["infected:pose"]["default"] == list(ticks).index("spawn")
        assert server["events"]["infected:start_dying"]["set_property"]["infected:pose"] == list(ticks).index("death")
        for action, state in states.items():
            assert ticks[action] == round(20 * clips[client["animations"][action]]["animation_length"])
            first = state["animations"][0]
            if isinstance(first, dict):  # gait: full loop vs masked loop under the upper layer
                assert state["animations"][:2] == [{action: "q.property('infected:upper') == 0"},
                                                   {action + "_lower": "q.property('infected:upper') > 0"}]
                assert action + "_lower" in client["animations"]
            else:
                assert first == action
            assert state["transitions"] == [{a: f"q.property('infected:pose') == {i}"} for i, a in enumerate(ticks) if a != action]


def validate_hitstop():
    """Every boss clip stands still while infected:hitstop is set, and every boss client entity sets v.flow."""
    import hitstop
    for name in ("mutant_zombie", "mutant_iron_golem", "mutant_enderman", "mutant_skeleton_archer"):
        bp = read_json(BP_DIR / f"entities/{name}.json")["minecraft:entity"]["description"]["properties"]
        assert bp.get("infected:hitstop") == {"type": "bool", "default": False, "client_sync": True}, name
        client = read_json(RP_DIR / f"entity/{name}.entity.json")["minecraft:client_entity"]["description"]
        assert client["scripts"]["initialize"][0] == hitstop.INIT and client["scripts"]["pre_animation"][0] == hitstop.PRE, name
        for path in [RP_DIR / f"animations/{name}{part}.animation.json" for part in ("", "_lower", "_posture") if (RP_DIR / f"animations/{name}{part}.animation.json").exists()]:
            loose = [k for k, clip in read_json(path)["animations"].items() if not hitstop.paced(clip)]
            assert not loose, (path.name, loose[:5])


def validate_battles():
    """Team-battle spikes hurt nobody on their own, and every Zombie rage move uses art that exists."""
    spike = read_json(BP_DIR / "entities/arena_spike.json")["minecraft:entity"]
    client = read_json(RP_DIR / "entity/arena_spike.entity.json")["minecraft:client_entity"]["description"]
    original = read_json(RP_DIR / "entity/crystal_projectile.entity.json")["minecraft:client_entity"]["description"]
    assert spike["description"]["identifier"] == client["identifier"] == "infected:arena_spike"
    assert all(client[k] == original[k] for k in ("textures", "geometry", "animations", "render_controllers"))
    assert spike["components"]["minecraft:projectile"]["on_hit"]["impact_damage"]["damage"] == 0, "arena spikes are scripted"
    rage = (BP_DIR / "scripts/berserker.js").read_text(encoding="utf-8")
    clips = read_json(RP_DIR / "animations/mutant_zombie.animation.json")["animations"]
    used = re.findall(r'commit\("[^"]+",\d+,"(\w+)"\)', rage)
    poses = {name: (int(move), int(ticks)) for name, move, ticks in
             re.findall(r"(\w+):\[(\d+),(\d+)\]", re.search(r"RAGE_CLIPS=\{(.*?)\}", (BP_DIR / "scripts/runtime.js").read_text(encoding="utf-8"))[1])}
    assert len(used) == rage.count("return commit(") and set(used) | {"victory", "rise", "boss_grab", "boss_climb"} == set(poses), used
    # Beats of the boss grapple and the false death stay inside their clips, and the reload timer outlasts the scene.
    grip = (BP_DIR / "scripts/boss_grapple.js").read_text(encoding="utf-8")
    feign = (BP_DIR / "scripts/false_death.js").read_text(encoding="utf-8")
    beat = lambda src, name: int(re.search(rf"\b{name}:(\d+)", src)[1])
    assert beat(grip, "end") == poses["boss_grab"][1] and beat(grip, "hurl") < poses["boss_grab"][1] and beat(grip, "off") < poses["boss_climb"][1]
    assert beat(feign, "grab") < poses["rise"][1] and beat(feign, "twitch") >= round(clips["animation.mutant_zombie.death"]["animation_length"] * 20)
    events = read_json(BP_DIR / "entities/mutant_zombie.json")["minecraft:entity"]
    assert events["component_groups"]["infected:feigning"]["minecraft:timer"]["time"] * 20 > beat(feign, "twitch") + beat(feign, "grab") + 20
    # Full-body clips must come from the controller: playAnimation() adds them to whatever pose is already playing.
    assert not [p.name for p in (BP_DIR / "scripts").glob("*.js") if ".playAnimation" in p.read_text(encoding="utf-8")]
    states = read_json(RP_DIR / "animation_controllers/mutant_zombie.animation_controllers.json")["animation_controllers"]["controller.animation.mutant_zombie.move"]["states"]
    move_range = read_json(BP_DIR / "entities/mutant_zombie.json")["minecraft:entity"]["description"]["properties"]["infected:rage_move"]["range"]
    assert sorted(move for move, _ in poses.values()) == list(range(1, move_range[1] + 1))
    for name, (move, ticks) in poses.items():
        assert round(clips["animation.mutant_zombie." + name]["animation_length"] * 20) == ticks, name
        assert states[name]["animations"] == [name]
        for state in ("default", "walk", "run", "attacking_cleave", "attacking_uppercut"):
            assert {name: f"q.property('infected:rage_move') == {move}"} in states[state]["transitions"], (state, name)
    if (ROOT / "models/Mutant Zombie/Mutant Zombie.bbmodel").exists():
        import export_zombie
        assert not export_zombie.differences(), "run export_zombie.py"
    particles = {read_json(p)["particle_effect"]["description"]["identifier"] for p in (RP_DIR / "particles").glob("*.json")}
    infect = (BP_DIR / "scripts/infection.js").read_text(encoding="utf-8")
    assert set(re.findall(r'spawnParticle\("(infected:\w+)"', rage + grip + feign + infect)) <= particles


def validate_marrow():
    """Bolts stuck in our bosses and shards around everybody else match the models, and the script agrees with the art."""
    import marrow_bolts as M
    assert not M.differences(), "run marrow_bolts.py"
    script = (BP_DIR / "scripts/archer.js").read_text(encoding="utf-8")
    assert re.search(r"MARROW = \{ stacks:(\d+)", script)[1] == str(M.COUNT)
    for name in M.AIM:
        client = read_json(RP_DIR / f"entity/{name}.entity.json")["minecraft:client_entity"]["description"]
        art = read_json(RP_DIR / f"models/entity/{name}_marrow.geo.json")["minecraft:geometry"][0]
        body = read_json(RP_DIR / f"models/entity/{name}.geo.json")["minecraft:geometry"][0]
        assert client["geometry"]["marrow"] == art["description"]["identifier"]
        assert [b["name"] for b in art["bones"]] == [b["name"] for b in body["bones"]] + [f"marrow_{i}" for i in range(M.COUNT)]
        assert not any("cubes" in b for b in art["bones"][:-M.COUNT])
    ring = read_json(BP_DIR / f"entities/{M.RING}.json")["minecraft:entity"]["description"]["properties"]
    assert set(re.findall(r'ring\.setProperty\("(infected:\w+)"', script)) == set(ring)


def check_js_and_tests(bp_root: pathlib.Path, label: str) -> None:
    def run(args: list[str], src: str | None = None) -> str:
        done = subprocess.run(["node", *args], input=src, capture_output=True, text=True, encoding="utf-8")
        if done.returncode:
            raise RuntimeError(f"[{label}] {args}: {done.stdout}{done.stderr}")
        return done.stdout

    def test(test_file: pathlib.Path) -> str:
        if bp_root == BP_DIR:
            return run([str(test_file)])
        src = test_file.read_text(encoding="utf-8").replace(
            'path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/',
            "path.join(" + json.dumps(str(bp_root)) + ', "',
        )
        try:
            return run(["-"], src)  # through stdin: long tests do not fit on a command line
        except RuntimeError as error:
            raise RuntimeError(f"{test_file.name}: {error}") from None

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(lambda js: run(["--check", str(js)]), sorted((bp_root / "scripts").glob("*.js"))))
        for out in pool.map(test, sorted(SCRIPTS_DIR.glob("test_*.cjs"))):
            print(out, end="")
    print(f"[{label}] JS syntax & all unit tests PASS")


def sync_dev_packs() -> pathlib.Path | None:
    appdata = os.environ.get("APPDATA")
    if not appdata:
        return None
    mojang = pathlib.Path(appdata) / "Minecraft Bedrock/Users/Shared/games/com.mojang"
    if not mojang.exists():
        print(f"Skipping com.mojang sync (not found: {mojang})")
        return None

    dev_bp = None
    for src_dir, kind in ((BP_DIR, "behavior"), (RP_DIR, "resource")):
        dev_dir = mojang / f"development_{kind}_packs" / src_dir.name
        dev_dir.mkdir(parents=True, exist_ok=True)
        expected_rel = {f.relative_to(src_dir) for f in src_dir.rglob("*") if f.is_file()}
        updated = 0
        removed = 0
        for existing in list(dev_dir.rglob("*")):
            if existing.is_file() and existing.relative_to(dev_dir) not in expected_rel:
                existing.unlink()
                removed += 1
        for rel in sorted(expected_rel):
            src = src_dir / rel
            dst = dev_dir / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            data = src.read_bytes()
            if not dst.exists() or dst.read_bytes() != data:
                dst.write_bytes(data)
                updated += 1
        assert all((dev_dir / rel).read_bytes() == (src_dir / rel).read_bytes() for rel in expected_rel)
        print(f"Synced {kind} dev pack ({updated} updated, {removed} removed, 100% byte-identical)")
        if kind == "behavior":
            dev_bp = dev_dir
    return dev_bp


def build_mcaddon() -> tuple[int, int]:
    files = {
        f.relative_to(ADDON_DIR).as_posix(): f
        for d in (BP_DIR, RP_DIR)
        for f in sorted(d.rglob("*"))
        if f.is_file()
    }
    with zipfile.ZipFile(MCADDON_PATH, "w", zipfile.ZIP_DEFLATED) as zf:
        for arcname, f in files.items():
            zf.write(f, arcname)
    with zipfile.ZipFile(MCADDON_PATH, "r") as zf:
        assert zf.testzip() is None, "Corrupt .mcaddon zip!"
        assert set(zf.namelist()) == set(files), "Archive entry mismatch!"
        for arcname, f in files.items():
            assert zf.read(arcname) == f.read_bytes(), f"Archive byte mismatch: {arcname}"
    return len(files), MCADDON_PATH.stat().st_size


def main() -> int:
    sync_mirrored_scripts()
    json_count = validate_packs()
    print(f"Validated {json_count} JSON files + all RP/BP cross-references")
    check_js_and_tests(BP_DIR, "addon/")
    dev_bp = sync_dev_packs()
    if dev_bp is not None:
        check_js_and_tests(dev_bp, "com.mojang/")
    file_count, size_bytes = build_mcaddon()
    print(f"Packaged {MCADDON_PATH} ({file_count} files, {size_bytes} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
