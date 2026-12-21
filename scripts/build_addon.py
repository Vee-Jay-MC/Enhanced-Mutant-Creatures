"""Unified build, verification, dev-pack sync, and .mcaddon packager for Infected Mutants.

Source of truth: addon/Infected Mutants BP and addon/Infected Mutants RP.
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

ROOT = pathlib.Path(__file__).resolve().parent.parent
ADDON_DIR = ROOT / "addon"
BP_DIR = ADDON_DIR / "Infected Mutants BP"
RP_DIR = ADDON_DIR / "Infected Mutants RP"
SCRIPTS_DIR = ROOT / "scripts"
MCADDON_PATH = ADDON_DIR / "Infected Mutants.mcaddon"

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

    return json_count


def check_js_and_tests(bp_root: pathlib.Path, label: str) -> None:
    for js in sorted((bp_root / "scripts").glob("*.js")):
        subprocess.run(["node", "--check", str(js)], check=True)
    for test_file in sorted(SCRIPTS_DIR.glob("test_*.cjs")):
        if bp_root == BP_DIR:
            subprocess.run(["node", str(test_file)], check=True)
        else:
            src = test_file.read_text(encoding="utf-8").replace(
                'path.join(__dirname, "../addon/Infected Mutants BP/',
                "path.join(" + json.dumps(str(bp_root)) + ', "',
            )
            subprocess.run(["node", "-e", src], check=True)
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
