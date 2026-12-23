"""Export the four-armed Mutant Enderman's art and the pose tables its script fights with.

Reads models/Mutant Enderman Four Arms (never writes there) and regenerates only this boss's
resource-pack files, scripts/enderman_clips.js and the pose range in its server entity.
Fist and foot contact points come from forward kinematics on the exported clips.
"""
import json
import re

import numpy as np
from PIL import Image

from export_addon import ADDON_DIR, BP_NAME, RP_NAME, WORKSPACE, convert_channel_vec, export_geometry, num, write_file
from export_golem import Rig as GolemRig, dump, game
import hitstop
import marrow_bolts

NAME = "mutant_enderman"
SOURCE = WORKSPACE / "models/Mutant Enderman Four Arms"
SOURCE_PREFIX = "animation.mutant_enderman_four_arms."
# Resource identifiers are shared by every active pack. Other add-ons also ship a
# "mutant_enderman" model, so everything the client looks up by name is namespaced.
ART = "infected_mutant_enderman"
PREFIX = f"animation.{ART}."
rp, bp = ADDON_DIR / RP_NAME, ADDON_DIR / BP_NAME

# Gaits follow real ground speed: blocks travelled per cycle / seconds per cycle (RIG.md).
STRIDE = {"walk": 1.75 / 1.6, "run": 3 / .8, "combat_walk": 1.5 / 1.2, "walk_backward": 1.375 / 1.6,
          "strafe_left": .875 / 1.4, "strafe_right": .875 / 1.4}
BLEND = {"idle": .15, "walk": .12, "run": .12, "spawn": 0, "turn_left": .05, "turn_right": .05, "turn_180": .05,
         # The barrage clips share one seam frame.
         "quad_barrage_start": .05, "quad_barrage_loop": .05,
         # So do the grab clips; the victim follows the hand, so it must not lag behind.
         "grab_reach": .05, "grab_lift": .05, "grab_hold": .05, "grab_crush": .05, "grab_punch": .05,
         "block_pickup": .05, "block_hold": .05, "block_pickup_quad": .05, "block_hold_quad": .05, "block_shield": .05,
         "ender_charge_start": .05, "ender_charge_loop": .05, "void_beam_start": .05, "void_beam_loop": .05,
         "void_vortex_start": .05, "void_vortex_loop": .05,
         "guard_start": .05, "guard_loop": .05, "guard_hit": .05, "guard_break": .05, "stun_start": .05, "stun_loop": .05,
         # These end invisible; blending would drag a half-visible body into the next clip.
         "teleport_out": 0, "teleport_dodge": 0}
# Keys closer than this to the line between their neighbours are dropped (degrees, units, factor).
TOLERANCE = {"rotation": .04, "position": .01, "scale": .002}
PLATES = ("Cuirass", "Plackart", "Abdominal", "Pauldron", "Bracer", "Greave", "Helm", "Debris whorl", "Hand guard", "Side plate", "Tasset", "Pectoral")
GLOWING = {"Eye", "Maw", "Radiant palate", "Mouth rear", "Mouth lining"}

# Contact windows in seconds and the limbs that connect. A list holds one window per blow.
ALL = ["UpperL", "UpperR", "LowerL", "LowerR"]
CUES = {
    "punch_upper_left": (.70, .70, ["UpperL"]), "punch_upper_right": (.70, .70, ["UpperR"]),
    "jab_lower_left": (.30, .30, ["LowerL"]), "jab_lower_right": (.30, .30, ["LowerR"]),
    "double_punch": (.83, .83, ["UpperL", "UpperR"]),
    "backhand_left": (.73, .83, ["UpperL"]), "backhand_right": (.73, .83, ["UpperR"]),
    "uppercut_left": (.77, .87, ["UpperL", "LowerL"]), "uppercut_right": (.77, .87, ["UpperR", "LowerR"]),
    "claw_swipe_left": (.70, .80, ["UpperL", "LowerL"]), "claw_swipe_right": (.70, .80, ["UpperR", "LowerR"]),
    "hammer_fist": (1.0, 1.0, ["UpperL", "UpperR"]),
    "stomp_left": (.80, .80, ["FootL"]), "stomp_right": (.80, .80, ["FootR"]),
    "kick": (.67, .67, ["FootR"]),
    "quad_barrage_start": (1.0, 1.0, ["LowerL"]),
    "quad_barrage_loop": [(.1, .1, ["UpperR"]), (.3, .3, ["UpperL"]), (.5, .5, ["LowerR"]), (.7, .7, ["LowerL"])],
    "quad_barrage_finish": [(.1, .1, ["UpperR"]), (.8, .8, ALL)],
    "cross_slash": (.9, 1.0, ALL),
    "four_arm_slam": (1.13, 1.13, ALL),
    "spinning_lariat": [(.73, 1.18, ALL), (1.23, 1.7, ALL)],  # one window per turn
    "rising_combo": [(.3, .3, ["LowerR"]), (.8, .8, ["LowerL"]), (1.47, 1.57, ["UpperL", "UpperR"])],
    "crusher_clap": (.93, .93, ALL),
    "ground_pummel": [(.8, .8, ["UpperR"]), (1.3, 1.3, ["UpperL"]), (1.8, 1.8, ["UpperR", "LowerR"]), (2.3, 2.3, ["UpperL", "LowerL"])],
    "combo_finisher": (1.03, 1.03, ["UpperR", "LowerR"]),
    "teleport_strike": (.37, .37, ["UpperR"]),
    "teleport_uppercut": (.43, .53, ["UpperR", "LowerR"]),
    "teleport_slam": (.6, .6, ["UpperL", "UpperR"]),
    "teleport_chain": [(.33, .33, ["UpperR"]), (1.0, 1.0, ["UpperL"]), (1.7, 1.7, ALL)],
    "teleport_fakeout": (.67, .77, ALL),
}
# Clips with a victim in the upper right hand, and the seconds at which something happens to them.
GRIPS = {"grab_lift": [.1], "grab_hold": [], "grab_crush": [.4, .95], "grab_punch": [.43, .97], "grab_slam": [.5, 1.15],
         "grab_throw": [.62], "grab_throw_up": [.58], "grab_release": [.36], "grab_escape": [.1]}
# Blocks in the four hands. infected:blocks is a bit per hand in this order.
HANDS = ["UpperR", "UpperL", "LowerR", "LowerL"]
# clip -> (seconds, hands) for every moment blocks are torn out, let go or crushed; block_shield: guard up, thrust.
TOSSES = {"block_pickup": [(.74, HANDS[:1])], "block_pickup_quad": [(.88, HANDS)], "block_throw": [(.47, HANDS[:1])],
          "block_crush": [(.63, HANDS[:1])], "block_throw_barrage": [(.4 + .5 * i, [h]) for i, h in enumerate(HANDS)],
          "block_throw_all": [(.67, HANDS)], "block_shield": [(.2, HANDS), (1.27, HANDS)], "block_release": [(.13, HANDS)]}
# look, side texture, top texture (vanilla's own), block ids it stands for (first match wins), may be dug up
LOOKS = [("grass", "grass_side_carried", "grass_carried", "^grass(_block)?$|mycelium|podzol", 1), ("dirt", "dirt", "dirt", "dirt|mud$|moss_block|farmland|grass_path", 1),
         ("red_sand", "red_sand", "red_sand", "^red_sand$", 1), ("soul_sand", "soul_sand", "soul_sand", "^soul_s", 1), ("sand", "sand", "sand", "^sand$", 1),
         ("gravel", "gravel", "gravel", "^gravel$", 1), ("snow", "snow", "snow", "^snow$", 1), ("netherrack", "netherrack", "netherrack", "netherrack|nylium", 1),
         ("end_stone", "end_stone", "end_stone", "^end_stone$", 1), ("deepslate", "deepslate/deepslate", "deepslate/deepslate_top", "^deepslate$|^tuff$", 1),
         ("blackstone", "blackstone", "blackstone", "^blackstone$|^basalt$", 1), ("stone", "stone", "stone", "^(stone|granite|diorite|andesite|calcite|dripstone_block)$", 1),
         ("sandstone", "sandstone_normal", "sandstone_top", "sandstone|end_brick", 0), ("log", "log_oak", "log_oak_top", "log$|wood$|stem$", 0),
         ("planks", "planks_oak", "planks_oak", "planks|^wooden_", 0), ("bricks", "stonebrick", "stonebrick", "brick|polished|chiseled", 0),
         ("clay", "hardened_clay", "hardened_clay", "clay|terracotta|concrete", 0), ("cobblestone", "cobblestone", "cobblestone", ".", 0)]
# Spell moments: clip -> (seconds, where the energy is). A hand, "core" between all four, or "mouth".
CASTS = {"ender_charge_start": [(.62, "core")], "ender_charge_loop": [(0, "core")], "ender_blast": [(.37, "core")],
         "ender_barrage": [(.3 + .2 * i, HANDS[i % 4]) for i in range(8)],
         "void_beam_start": [(1.07, "mouth")], "void_beam_loop": [(0, "mouth")], "void_beam_end": [(.17, "mouth")],
         "gravity_pull": [(.47, "core"), (1.37, "core")], "gravity_push": [(.57, "core")],
         "void_vortex_start": [(.83, "core")], "void_vortex_end": [(.43, "core")], "summon_minions": [(1.1, "core")],
         "ender_scream": [(.7, "mouth"), (1.2, "mouth"), (1.7, "mouth")], "void_explosion": [(1.5, "core")]}
# Damage reactions: seconds at which something lands: knees or hands on the ground, the counter, the roar.
BEATS = {"knockback": [.33], "stagger_heavy": [.67], "stun_start": [.93], "stun_end": [.87], "guard_counter": [.3], "guard_break": [.97], "water_hurt": [.13, .37, .6],
         "enrage": [1.0], "awaken": [2.3, 3.03],
         # hit, flicker, hit, flicker, knees, flicker, light breaks out, gone
         "death": [.13, .9, 1.17, 1.88, 2.37, 3.34, 3.7, 5.1]}
# Moments inside a clip when the body is invisible and the entity may be moved.
WARPS = {"teleport_chain": [.7, 1.35]}


def load_model():
    return json.loads((SOURCE / "Mutant Enderman Four Arms.bbmodel").read_text(encoding="utf8"))


def thin(times, values, tol):
    """Indices to keep so linear playback stays within tol of every original key."""
    keep, stack = {0, len(times) - 1}, [(0, len(times) - 1)]
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        k = ((times[a+1:b] - times[a]) / (times[b] - times[a]))[:, None]
        off = np.abs(values[a] + (values[b] - values[a]) * k - values[a+1:b]).max(1)
        if off.max() > tol:
            m = a + 1 + int(off.argmax())
            keep.add(m)
            stack += [(a, m), (m, b)]
    return sorted(keep)


def channel(kind, keys):
    """One Bedrock channel. Split keys (two data points) become pre/post pairs."""
    vec = lambda p: [num(x) for x in convert_channel_vec(kind, [float(p[c]) for c in "xyz"])]
    keys = sorted(keys, key=lambda k: k["time"])
    assert all(k.get("interpolation", "linear") == "linear" for k in keys)
    out, run = {}, []

    def flush():
        t = np.array([x[0] for x in run])
        v = np.array([x[1] for x in run], float)
        for i in thin(t, v, TOLERANCE[kind]) if len(run) > 1 else [0]:
            out.setdefault(str(num(run[i][0])), []).append(run[i][1])
    for k in keys:
        run.append((k["time"], vec(k["data_points"][0])))
        if len(k["data_points"]) > 1:
            flush()
            run = [(k["time"], vec(k["data_points"][1]))]
    flush()
    values = [v for pair in out.values() for v in pair]
    if all(v == values[0] for v in values):
        return values[0]
    return {t: v[0] if len(v) == 1 else {"pre": v[0], "post": v[-1]} for t, v in out.items()}


def export_clips(model):
    clips = {}
    for a in model["animations"]:
        short = a["name"].removeprefix(SOURCE_PREFIX)
        if short == "rig_test":
            continue
        bones = {}
        for an in a["animators"].values():
            kinds = {}
            for k in an["keyframes"]:
                kinds.setdefault(k["channel"], []).append(k)
            if kinds:
                bones[an["name"]] = {kind: channel(kind, keys) for kind, keys in kinds.items()}
        clip = {"animation_length": num(a["length"]), "loop": True if a["loop"] == "loop" else "hold_on_last_frame", "bones": bones}
        if short in STRIDE:
            clip["anim_time_update"] = f"q.anim_time + q.delta_time * math.clamp(q.ground_speed / {STRIDE[short]:.4f}, 0.5, 2.2)"
        clips[PREFIX + short] = hitstop.pace(clip)
    return clips


def sample(keys, t):
    """Value of an exported channel at time t."""
    if not isinstance(keys, dict):
        return np.array(keys, float)
    ts, vs = [], []
    for k, v in keys.items():
        for x in (v["pre"], v["post"]) if isinstance(v, dict) else (v,):
            ts.append(float(k))
            vs.append(x)
    return np.array([np.interp(t, ts, axis) for axis in np.array(vs, float).T])


class Rig(GolemRig):
    def offsets(self, layers):
        out = {"rotation": {}, "position": {}, "scale": {}}
        for name, t in layers:
            for bone, kinds in self.clips[PREFIX + name]["bones"].items():
                for kind, keys in kinds.items():
                    out[kind][bone] = sample(keys, t)
        return out["rotation"], out["position"], out["scale"]


def tick(t):
    return int(t * 20 + .5)


def windows(clip):
    return CUES[clip] if isinstance(CUES[clip], list) else [CUES[clip]]


def spot(rig, limb):
    if limb.startswith("Foot"):
        b = rig.bones[limb]["pivot"]
        return limb, (-b[0], 1, -4)
    b = rig.bones[f"Finger{limb[:-1]}{limb[-1]}2"]["pivot"]
    return "Hand" + limb, (-b[0], b[1], b[2])


def palms(geo, clips):
    """clip -> where the holding hand is on every tick."""
    rig, out = Rig(geo, clips), {}
    for clip in ("grab_reach", *GRIPS):
        end = clips[PREFIX + clip]["animation_length"]
        out[clip] = [game(rig.point(*spot(rig, "UpperR"), [(clip, min(n / 20, end))])) for n in range(tick(end) + 1)]
    return out


def casts(geo, clips):
    """clip -> [[tick, energy point], ...]."""
    rig = Rig(geo, clips)
    def at(where, c, t):
        if where == "mouth":
            return game(rig.point("Head", (0, 75, -16), [(c, t)]))
        hands = HANDS if where == "core" else [where]
        return game(np.mean([rig.point(*spot(rig, h), [(c, t)]) for h in hands], axis=0))
    return {c: [[tick(t), at(w, c, t)] for t, w in rows] for c, rows in CASTS.items()}


def tosses(geo, clips):
    """clip -> [[tick, [hand, block centre], ...], ...]."""
    rig = Rig(geo, clips)
    def at(h, c, t):
        x, y, z = held_at(rig.bones, h)
        p = rig.point("Hand" + h, (-x, y, z), [(c, t)])  # rig.point wants x mirrored, like spot()
        assert np.linalg.norm(np.array(p) - rig.point(*spot(rig, h), [(c, t)])) < 16, (c, h, "block is not in the hand")
        return game(p)
    return {c: [[tick(t), *([HANDS.index(h), at(h, c, t)] for h in hands)] for t, hands in rows] for c, rows in TOSSES.items()}


def held_at(bones, hand):
    """Centre of the block a hand holds, in model space."""
    x, y, z = bones["Hand" + hand]["pivot"]
    return x + (-.85 if hand.endswith("R") else .85), y - 14.2, z + 7


def contacts(geo, clips):
    """clip -> [[tick, [right, up, forward], ...], ...] over the contact window."""
    rig = Rig(geo, clips)
    table = {}
    for clip in CUES:
        rows = []
        for a, b, limbs in windows(clip):
            for n in range(tick(a), tick(b) + 1):
                t = min(max(n / 20, a), b)
                rows.append([n, *(game(rig.point(*spot(rig, l), [(clip, t)])) for l in limbs)])
        table[clip] = rows
    return table


def texture(model):
    """Source texture with the eyes and throat marked emissive (nearly transparent = full bright)."""
    px = np.array(Image.open(SOURCE / "textures/mutant_enderman_four_arms.png").convert("RGBA"))
    mask = np.zeros(px.shape[:2], bool)
    other = mask.copy()
    for e in model["elements"]:
        for f in e["faces"].values():
            if f.get("texture") is None:
                continue
            u = f["uv"]
            x, y = sorted((u[0], u[2])), sorted((u[1], u[3]))
            area = (slice(int(np.floor(y[0])), int(np.ceil(y[1]))), slice(int(np.floor(x[0])), int(np.ceil(x[1]))))
            (mask if e["name"] in GLOWING else other)[area] = True
    r, g, b = (px[..., i].astype(int) for i in range(3))
    glow = mask & ~other & (b > 120) & (r > 100) & (b - g > 25)
    px[glow, 3] = 6
    return Image.fromarray(px), int(glow.sum())


def skins(model):
    """The look of each phase: as built, burning crystals, and void light in the seams of the armor."""
    base = np.array(texture(model)[0])
    areas = {True: np.zeros(base.shape[:2], bool), False: np.zeros(base.shape[:2], bool)}
    for e in model["elements"]:
        crystal = e["name"].startswith("Crystal")
        if not crystal and not e["name"].startswith(PLATES):
            continue
        for f in e["faces"].values():
            if f.get("texture") is None:
                continue
            u = f["uv"]
            x, y = sorted((u[0], u[2])), sorted((u[1], u[3]))
            areas[crystal][int(np.floor(y[0])):int(np.ceil(y[1])), int(np.floor(x[0])):int(np.ceil(x[1]))] = True
    solid = base[..., 3] == 255
    enraged = base.copy()
    burn = areas[True] & solid
    enraged[burn, :3] = np.clip(enraged[burn, :3] * 1.25 + (25, 5, 35), 0, 255)
    enraged[burn, 3] = 6
    void, shade = enraged.copy(), base[..., :3].mean(-1)
    plate = areas[False] & ~areas[True] & solid
    dark = plate & (shade <= np.percentile(shade[plate], 14))
    void[dark, :3] = np.array([150, 40, 225]) + np.outer(shade[dark] / max(1, shade[dark].max()), (60, 55, 30))
    void[dark, 3] = 6
    return {"default": Image.fromarray(base), "enraged": Image.fromarray(enraged), "void": Image.fromarray(void)}


def controllers(poses):
    states = {}
    for i, a in enumerate(poses):
        states[a] = {"animations": [a], "transitions": [{b: f"q.property('infected:pose') == {j}"} for j, b in enumerate(poses) if j != i]}
        if BLEND.get(a, .1):
            states[a]["blend_transition"] = BLEND.get(a, .1)
    return {"controller.animation." + ART: {"initial_state": poses[0], "states": states}}


def faces(centre, size, names):
    return {"origin": [round(c - size / 2, 4) for c in centre], "size": [size] * 3, "uv": {f: {"uv": [0, 0], "uv_size": [16, 16]} for f in names}}


PARTS = {"side": ["north", "south", "east", "west"], "cap": ["up", "down"]}


def block_art(geo):
    """Geometry of the held blocks (the boss's own skeleton, so they follow its hands) and of a flying one."""
    body = geo["minecraft:geometry"][0]
    bones = [{k: v for k, v in b.items() if k in ("name", "parent", "pivot", "rotation")} for b in body["bones"]]
    by_name = {b["name"]: b for b in bones}
    size = {"texture_width": 16, "texture_height": 16}
    out = []
    for part, names in PARTS.items():
        held = [{"name": "Block" + h, "parent": "Hand" + h, "pivot": list(by_name["Hand" + h]["pivot"]), "cubes": [faces(held_at(by_name, h), 12, names)]} for h in HANDS]
        out.append({"description": {**body["description"], **size, "identifier": f"geometry.{ART}_held_{part}"}, "bones": bones + held})
        out.append({"description": {"identifier": f"geometry.{ART}_block_{part}", **size, "visible_bounds_width": 3, "visible_bounds_height": 3, "visible_bounds_offset": [0, 0, 0]},
                    "bones": [{"name": "root", "pivot": [0, 0, 0], "cubes": [faces((0, 0, 0), 15, names)]}]})
    return {"format_version": geo["format_version"], "minecraft:geometry": out}


def block_controllers():
    out = {}
    for owner in ("held", "block"):
        for part in PARTS:
            c = {"arrays": {"textures": {"Array.look": [f"Texture.{look[0]}_{part}" for look in LOOKS]}}, "geometry": f"Geometry.{owner}_{part}",
                 "materials": [{"*": "Material.block"}], "textures": ["Array.look[q.property('infected:block_look')]"]}
            if owner == "held":
                c["part_visibility"] = [{"*": False}, *({"Block" + h: f"math.mod(math.floor(q.property('infected:blocks') / {2 ** i}), 2) == 1"} for i, h in enumerate(HANDS))]
            out[f"controller.render.{ART}_{owner}_{part}"] = c
    return {"format_version": "1.8.0", "render_controllers": out}


def block_looks(owner):
    """What a client entity needs to show blocks: textures, geometry, render controllers."""
    textures = {f"{look[0]}_{part}": "textures/blocks/" + look[1 + i] for look in LOOKS for i, part in enumerate(PARTS)}
    return textures, {f"{owner}_{p}": f"geometry.{ART}_{owner}_{p}" for p in PARTS}, [f"controller.render.{ART}_{owner}_{p}" for p in PARTS]


def block_client():
    textures, geometry, renders = block_looks("block")
    spin = {"format_version": "1.8.0", "animations": {f"animation.{ART}_block.tumble": {"loop": True, "bones": {"root": {
        "rotation": ["q.life_time * 540", "q.life_time * 200", 0]}}}}}
    return {"format_version": "1.10.0", "minecraft:client_entity": {"description": {
        "identifier": f"infected:{NAME}_block", "materials": {"block": "entity"}, "textures": textures, "geometry": geometry,
        "render_controllers": renders, "animations": {"tumble": f"animation.{ART}_block.tumble"}, "scripts": {"animate": ["tumble"]}}}}, spin


def client(poses):
    render = "controller.render." + ART
    textures, geometry, renders = block_looks("held")
    entity = {"format_version": "1.10.0", "minecraft:client_entity": {"description": marrow_bolts.dress(NAME, {
        "identifier": "infected:" + NAME, "materials": {"default": "entity_emissive_alpha", "block": "entity"},
        "textures": {"default": "textures/entity/" + NAME, "enraged": f"textures/entity/{NAME}_enraged", "void": f"textures/entity/{NAME}_void", **textures}, "geometry": {"default": "geometry." + ART, **geometry},
        "render_controllers": [render, *renders],
        "animations": {**{p: PREFIX + p for p in poses}, "actions": "controller.animation." + ART},
        "scripts": hitstop.scripts({"animate": ["actions"]}),
        "spawn_egg": {"base_color": "#17131C", "overlay_color": "#D65CFF"}})}}
    body = {"format_version": "1.8.0", "render_controllers": {render: {
        "arrays": {"textures": {"Array.skin": ["Texture.default", "Texture.enraged", "Texture.void"]}},
        "geometry": "Geometry.default", "materials": [{"*": "Material.default"}],
        "textures": ["Array.skin[q.property('infected:enraged') + q.property('infected:critical')]"]}}}
    return entity, body


def build():
    """Everything derived from the model, without touching the disk."""
    model = load_model()
    geo = export_geometry(model, ART, str, (12, 16, 7))  # tall enough for teleport_slam
    clips = export_clips(model)
    return model, geo, clips, [k.removeprefix(PREFIX) for k in clips]


def clip_module(geo, clips, poses):
    data = [
        ("clip length in game ticks", "ticks", {p: tick(clips[PREFIX + p]["animation_length"]) for p in poses}),
        ("infected:pose indexes this list; append only", "POSES", poses),
        (None, "LOOPS", [p for p in poses if clips[PREFIX + p]["loop"] is True]),
        ("clip -> rows of [tick, contact point...]; points are [right, up, forward] in model units", "CONTACTS", contacts(geo, clips)),
        ("tick each blow of a clip begins; one hit per victim per blow", "BLOWS", {c: [tick(w[0]) for w in windows(c)] for c in CUES}),
        ("ticks inside a clip when the body is invisible and may be moved", "WARPS", {c: [tick(t) for t in ts] for c, ts in WARPS.items()}),
        ("ticks at which a held victim is squeezed, hit, thrown or freed", "GRIPS", {c: [tick(t) for t in ts] for c, ts in GRIPS.items()}),
        ("clip -> the holding palm on every tick, [right, up, forward] in model units", "PALM", palms(geo, clips)),
        ("clip -> rows of [tick, [hand, block centre]...]; hands are bits of infected:blocks", "TOSSES", tosses(geo, clips)),
        ("clip -> rows of [tick, energy point]", "CASTS", casts(geo, clips)),
        ("ticks at which something lands during a damage reaction", "BEATS", {c: [tick(t) for t in ts] for c, ts in BEATS.items()}),
        ("infected:block_look indexes this list: [name, block ids, may be dug up]", "LOOKS", [[look[0], look[3], look[4]] for look in LOOKS]),
    ]
    out = "// Generated by export_enderman.py\n"
    for note, name, value in data:
        text = json.dumps(value)
        if name == "CONTACTS":
            text = re.sub(r'\]\]\], "', ']]],\n"', text)
        out += (f"// {note}\n" if note else "") + f"export const {name} = {text};\n"
    return out


def shipped_poses():
    path = bp / "scripts/enderman_clips.js"
    return json.loads(re.search(r"export const POSES = (.*);", path.read_text(encoding="utf8"))[1]) if path.exists() else []


def main():
    model, geo, clips, names = build()
    old = shipped_poses()  # existing worlds store these indices
    assert set(old) <= set(names), "a shipped pose disappeared"
    poses = old + [n for n in names if n not in old]
    dump(rp / f"models/entity/{NAME}.geo.json", geo)
    glow = texture(model)[1]
    for look, image in skins(model).items():
        image.save(rp / f"textures/entity/{NAME}{'' if look == 'default' else '_' + look}.png")
    dump(rp / f"animations/{NAME}.animation.json", {"format_version": "1.8.0", "animations": clips})
    dump(rp / f"animation_controllers/{NAME}.animation_controllers.json",
         {"format_version": "1.10.0", "animation_controllers": controllers(poses)})
    dump(rp / f"models/entity/{NAME}_block.geo.json", block_art(geo))
    write_file(rp / f"render_controllers/{NAME}_block.render_controllers.json", block_controllers())
    flying, spin = block_client()
    write_file(rp / f"entity/{NAME}_block.entity.json", flying)
    write_file(rp / f"animations/{NAME}_block.animation.json", spin)
    entity, body = client(poses)
    write_file(rp / f"entity/{NAME}.entity.json", entity)
    write_file(rp / f"render_controllers/{NAME}.render_controllers.json", body)
    (bp / "scripts/enderman_clips.js").write_text(clip_module(geo, clips, poses), encoding="utf8")
    server = bp / f"entities/{NAME}.json"
    if server.exists():
        data = json.loads(server.read_text(encoding="utf8"))
        data["minecraft:entity"]["description"]["properties"]["infected:pose"].update(range=[0, len(poses) - 1], default=poses.index("spawn"))
        data["minecraft:entity"]["description"]["properties"].update({
            "infected:blocks": {"type": "int", "range": [0, 15], "default": 0, "client_sync": True},
            "infected:block_look": {"type": "int", "range": [0, len(LOOKS) - 1], "default": 0, "client_sync": True}})
        flag = {"type": "bool", "default": False, "client_sync": True}
        data["minecraft:entity"]["description"]["properties"].update({"infected:enraged": flag, "infected:critical": flag, "infected:dying": flag})
        # A fatal hit starts the death scene instead; the timer ends it even if the script is not running.
        rooted = {"minecraft:damage_sensor": {"triggers": [{"cause": "all", "deals_damage": "no"}]}}
        timer = lambda t, event: {"minecraft:timer": {"time": t, "looping": False, "time_down_event": {"event": event}}}
        data["minecraft:entity"]["component_groups"] = {
            "infected:dying": {**rooted, **timer(round(clips[PREFIX + "death"]["animation_length"] + .1, 2), "infected:die")},
            "infected:cleanup": {**rooted, **timer(.15, "infected:despawn")}, "infected:dead": {"minecraft:instant_despawn": {}}}
        data["minecraft:entity"]["components"]["minecraft:damage_sensor"] = {"triggers": [
            {"on_damage": {"filters": {"test": "is_family", "subject": "other", "value": NAME}}, "deals_damage": "no"},
            {"cause": "fall", "deals_damage": "no"},
            {"on_damage": {"filters": {"test": "has_damage", "value": "fatal"}, "event": "infected:start_dying"}, "deals_damage": "no"}]}
        off = {"infected:enraged": False, "infected:critical": False}
        data["minecraft:entity"]["events"] = {
            "infected:reset_boss": {"set_property": {"infected:reset": True, **off}},
            "infected:enrage": {"set_property": {"infected:enraged": True}},
            "infected:enter_critical": {"set_property": {"infected:enraged": True, "infected:critical": True}},
            "infected:start_dying": {"add": {"component_groups": ["infected:dying"]}, "set_property": {"infected:dying": True, "infected:blocks": 0, "infected:pose": poses.index("death")}},
            "infected:die": {"remove": {"component_groups": ["infected:dying"]}, "add": {"component_groups": ["infected:cleanup"]},
                             "queue_command": {"command": [f"loot spawn ~ ~0.5 ~ loot \"entities/{NAME}\""]}},
            "infected:despawn": {"add": {"component_groups": ["infected:dead"]}}}
        write_file(server, data)
    print(f"Enderman: {len(poses)} poses, {glow} glowing pixels")


if __name__ == "__main__":
    main()
