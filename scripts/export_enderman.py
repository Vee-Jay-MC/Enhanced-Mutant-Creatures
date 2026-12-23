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
         # These end invisible; blending would drag a half-visible body into the next clip.
         "teleport_out": 0, "teleport_dodge": 0}
# Keys closer than this to the line between their neighbours are dropped (degrees, units, factor).
TOLERANCE = {"rotation": .04, "position": .01, "scale": .002}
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
    assert all(k["interpolation"] == "linear" for k in keys)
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
        clips[PREFIX + short] = clip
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


def controllers(poses):
    states = {}
    for i, a in enumerate(poses):
        states[a] = {"animations": [a], "transitions": [{b: f"q.property('infected:pose') == {j}"} for j, b in enumerate(poses) if j != i]}
        if BLEND.get(a, .1):
            states[a]["blend_transition"] = BLEND.get(a, .1)
    return {"controller.animation." + ART: {"initial_state": poses[0], "states": states}}


def client(poses):
    render = "controller.render." + ART
    entity = {"format_version": "1.10.0", "minecraft:client_entity": {"description": {
        "identifier": "infected:" + NAME, "materials": {"default": "entity_emissive_alpha"},
        "textures": {"default": "textures/entity/" + NAME}, "geometry": {"default": "geometry." + ART},
        "render_controllers": [render],
        "animations": {**{p: PREFIX + p for p in poses}, "actions": "controller.animation." + ART},
        "scripts": {"animate": ["actions"]},
        "spawn_egg": {"base_color": "#17131C", "overlay_color": "#D65CFF"}}}}
    body = {"format_version": "1.8.0", "render_controllers": {render: {
        "geometry": "Geometry.default", "materials": [{"*": "Material.default"}], "textures": ["Texture.default"]}}}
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
    image, glow = texture(model)
    image.save(rp / f"textures/entity/{NAME}.png")
    dump(rp / f"animations/{NAME}.animation.json", {"format_version": "1.8.0", "animations": clips})
    dump(rp / f"animation_controllers/{NAME}.animation_controllers.json",
         {"format_version": "1.10.0", "animation_controllers": controllers(poses)})
    entity, body = client(poses)
    write_file(rp / f"entity/{NAME}.entity.json", entity)
    write_file(rp / f"render_controllers/{NAME}.render_controllers.json", body)
    (bp / "scripts/enderman_clips.js").write_text(clip_module(geo, clips, poses), encoding="utf8")
    server = bp / f"entities/{NAME}.json"
    if server.exists():
        data = json.loads(server.read_text(encoding="utf8"))
        data["minecraft:entity"]["description"]["properties"]["infected:pose"].update(range=[0, len(poses) - 1], default=poses.index("spawn"))
        write_file(server, data)
    print(f"Enderman: {len(poses)} poses, {glow} glowing pixels")


if __name__ == "__main__":
    main()
