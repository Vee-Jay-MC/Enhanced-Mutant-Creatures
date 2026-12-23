"""Export the Mutant Iron Golem art and the pose tables its script fights with.

Reads models/Mutant Iron Golem (never writes there) and regenerates only the golem's own
resource-pack files, scripts/golem_clips.js and the pose indices in its server entity.
Every muzzle, hand and strike offset comes from forward kinematics on the exported clips.
"""
import json
import math
import re
import shutil
import sys

import numpy as np
from PIL import Image

from export_addon import ADDON_DIR, BP_NAME, RP_NAME, WORKSPACE, convert_channel_vec, export_geometry, num, write_file
import hitstop
import marrow_bolts

NAME = "mutant_iron_golem"
SOURCE_PREFIX = f"animation.{NAME}."
# Resource identifiers are shared by every active pack, and other add-ons ship a "mutant_iron_golem" too.
SPACE = "infected_"
PREFIX = f"animation.{SPACE}{NAME}."
SOURCE = WORKSPACE / "models/Mutant Iron Golem"
rp, bp = ADDON_DIR / RP_NAME, ADDON_DIR / BP_NAME

# Overlay controllers, highest priority first. State 0 plays nothing unless noted.
# A list of clips in one state plays them together (they share no channels).
LAYERS = {
    "hurt": ["none"] + ["hurt_" + k for k in "light front back left right furnace cannon saw".split()],
    "turret": ["none", "turret_scan", "turret_activate", "turret_lock", "turret_track", "turret_live",
               "turret_reload", "turret_overheat", "turret_deactivate"],
    "shot": ["none", "turret_fire", "turret_kick", "turret_burst"],
    "barrel": ["none", "cannon_recoil", "cannon_reload"],
    "saw": ["none", "saw_start", "saw_active", "saw_stop", "saw_idle"],
    "furnace": ["none", "furnace_open", "furnace_close", "furnace_pulse"],
    "exhaust": ["none", "exhaust_idle", "exhaust_pressure"],
    "engine": ["none", "engine_idle", "engine_combat"],
    "arms": ["none", "pistons", "shoulder_suspension"],
    "hand": ["none", "hand_open", "hand_close"],
}
# States that are not simply the clip of the same name.
STATE_CLIPS = {"turret_kick": ["turret_recoil", "ammo_feed"], "turret_live": ["turret_live"]}
LIVE = "turret_live"  # generated: the turret's yaw and pitch follow entity properties
AIM = "cannon_live"  # generated: both shoulders pitch the two-handed cannon hold onto the target, always on
# Blend used when leaving a state. Multi-turn or already matched clips must cut.
BLEND = {"saw_cyclone": 0, "saw_spin": 0, "crusher_descend": .05, "fall": .05, "rampage_loop": .06, "crusher_airborne": .06,
         "turn_left": .05, "turn_right": .05, "turn_180": .05, "idle": .15, "walk": .12, "run": .12}
LAYER_BLEND = {"turret": .12, "furnace": .12, "hand": .1, "exhaust": .1, "engine": .1}
# Gaits follow real ground speed: blocks travelled per cycle / seconds per cycle.
STRIDE = {"walk": 1.75 / 1.6, "run": 2.5 / .9, "combat_walk": 1.5 / 1.3, "walk_backward": 1.25 / 1.6,
          "strafe_left": .875 / 1.3, "strafe_right": .875 / 1.3, "rampage_loop": 2.5 / .7, "overdrive_run": 3.75 / .75}
# Playback rate of attack, recovery and reaction clips. Ticks, cues and palm tracks follow it.
# Loops, gaits, flight, weak windows, spawn and shutdown keep the authored speed.
RATE = {c: r for r, names in {
    1.4: "punch_heavy uppercut",  # the heavy ones need room to wind up
    1.55: "punch_left backhand cannon_bash shoulder_bash stomp_left stomp_right melee_recover",
    1.5: "saw_slash_vertical",
    1.65: "saw_slash_horizontal saw_slash_reverse saw_thrust saw_spin saw_recover saw_grind_start saw_grind_end",
    1.8: "saw_rev cannon_raise cannon_fire cannon_burst cannon_reload_body cannon_lower cannon_charge_start cannon_charged_fire "
         "barrage_deploy barrage_aim barrage_finish barrage_recover rampage_windup rampage_impact rampage_recover "
         "grab_reach grab_miss grab_recover overload_start overload_recover",
    1.25: "crusher_crouch crusher_impact crusher_recover",
    1.6: "ground_slam grab_lift grab_crush grab_throw grab_slam aggro turn_left turn_right turn_180 run_start run_stop stagger_light "
          "stagger_heavy knockback attack_interrupt enrage_start enrage_powerup enrage_end critical_transition "
          "critical_malfunction emergency_vent",
}.items() for c in names.split()}
RATE["saw_cyclone"] = 1.5
# Turret shots inside barrage_fire_loop are listed only in ANIMATIONS.md.
BARRAGE_TURRET = (.48, .68, 1.28, 1.48)


def load_model():
    return json.loads((SOURCE / "Mutant Iron Golem.bbmodel").read_text(encoding="utf8"))


def source_cues():
    """Contact and shot times straight from the model's own scripts."""
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(SOURCE / "scripts"))
    from combat import HITS, SHOTS
    from melee import IMPACTS
    return {**{k: (v,) for k, v in {**IMPACTS, **HITS}.items()}, **SHOTS}


def export_clips(model):
    clips = {}
    for a in model["animations"]:
        short = a["name"].removeprefix(SOURCE_PREFIX)
        bones, away = {}, False
        for an in a["animators"].values():
            chans = {}
            for k in sorted(an["keyframes"], key=lambda k: k["time"]):
                v = [float(k["data_points"][0][c]) for c in "xyz"]
                chans.setdefault(k["channel"], {})[str(num(k["time"]))] = convert_channel_vec(k["channel"], v)
            for ch, keys in chans.items():
                keys = {t: [num(x) for x in v] for t, v in keys.items()}
                last = np.array(list(keys.values())[-1], float) - (ch == "scale")
                if ch == "rotation":
                    last = (last + 180) % 360 - 180
                away |= bool(np.abs(last).max() > .001)
                bones.setdefault(an["name"], {})[ch] = next(iter(keys.values())) if len(keys) == 1 else keys
        out = {"animation_length": num(a["length"]), "bones": bones}
        # Bedrock drops a finished one-shot to the bind pose. Clips that end anywhere else
        # hold their last frame so the next pose can take over without a flash.
        if a["loop"] == "loop":
            out["loop"] = True
        elif a["loop"] == "hold" or away:
            out["loop"] = "hold_on_last_frame"
        if short in STRIDE:
            out["anim_time_update"] = f"q.anim_time + q.delta_time * math.clamp(q.ground_speed / {STRIDE[short]:.4f}, 0.5, 2.6)"
        if short in RATE:
            assert short not in STRIDE and a["loop"] != "loop", short
            out["anim_time_update"] = f"q.anim_time + q.delta_time * {RATE[short]}"
        clips[PREFIX + short] = hitstop.pace(out)
    return clips


class Rig:
    """Forward kinematics on the *exported* geometry and clips, in model axes."""

    def __init__(self, geo, clips):
        self.clips = clips
        self.bones = {b["name"]: b for b in geo["minecraft:geometry"][0]["bones"]}

    @staticmethod
    def matrix(r):
        (a, b, c), (x, y, z) = np.cos(np.radians(r)), np.sin(np.radians(r))
        return np.array([[b*c, x*y*c-a*z, a*y*c+x*z], [b*z, x*y*z+a*c, a*y*z-x*c], [-y, x*b, a*b]])

    def offsets(self, layers):
        rot, pos, scale = {}, {}, {}
        for name, t in layers:
            for bone, chans in self.clips[PREFIX + name]["bones"].items():
                for ch, keys in chans.items():
                    if isinstance(keys, dict):
                        ts = np.array([float(k) for k in keys])
                        v = np.array([np.interp(t, ts, axis) for axis in np.array(list(keys.values()), float).T])
                    else:
                        v = np.array(keys, float)
                    if ch == "scale":
                        scale[bone] = scale.get(bone, 1) * v
                    else:
                        d = rot if ch == "rotation" else pos
                        d[bone] = d.get(bone, 0) + v
        return rot, pos, scale

    def frame(self, bone, layers):
        """World matrix and origin of a bone: point p in rest space maps to A@p+v."""
        off = layers if isinstance(layers, tuple) else self.offsets(layers)
        b = self.bones[bone]
        A, v = self.frame(b["parent"], off) if "parent" in b else (np.eye(3), np.zeros(3))
        rot, pos, scale = off
        r = np.array(b.get("rotation", (0, 0, 0)), float) + rot.get(bone, 0)
        m = self.matrix(r * (-1, -1, 1)) * scale.get(bone, 1)
        o = np.array(b["pivot"], float) * (-1, 1, 1)
        return A @ m, v + A @ (o - m @ o + np.array(pos.get(bone, (0, 0, 0))) * (-1, 1, 1))

    def point(self, bone, at, layers):
        A, v = self.frame(bone, layers)
        return A @ np.array(at, float) + v


def game(p):
    """Model units (-Z forward) to the script's [right, up, forward]."""
    return [round(float(p[0]), 2), round(float(p[1]), 2), round(float(-p[2]), 2)]


# Rest-space points on the model.
MUZZLE = ("CannonBarrel", (22.9, 2.5, 8.15))
PALM = ("Hand_L", (-23.6, 11.5, 5.8))
BLADE = ("SawBlade", (-32.7, 4, 8.1))
FURNACE = ("Chest", (0, 55.2, -11))
STRIKES = {
    "punch_left": PALM, "punch_heavy": PALM, "backhand": PALM, "uppercut": PALM, "ground_slam": PALM,
    "cannon_bash": MUZZLE, "shoulder_bash": ("Pauldron_R", (24.9, 66.9, 8.1)),
    "stomp_left": ("Foot_L", (-8.4, 0, -2)), "stomp_right": ("Foot_R", (8.4, 0, -2)),
    "saw_slash_horizontal": BLADE, "saw_slash_reverse": BLADE, "saw_slash_vertical": BLADE, "saw_thrust": BLADE,
    "rampage_impact": ("Pauldron_R", (24.9, 66.9, 8.1)), "crusher_impact": PALM, "grab_close": PALM, "grab_crush": PALM,
}
CANNON = ["cannon_fire", "cannon_burst", "cannon_charged_fire", "barrage_fire_loop"]
GRIP = ["grab_close", "grab_lift", "grab_hold", "grab_crush", "grab_throw", "grab_slam"]


def tick(t, clip=None):
    """Game tick at which a clip reaches time t, given its playback rate."""
    return math.floor(t*20/RATE.get(clip, 1) + .5)


def tables(rig, cues):
    def at(spec, clip, t):
        return game(rig.point(*spec, [(clip, t)]))
    def shoulders():
        # Both shoulder pivots lie on one axis across the chest. gain: barrel elevation per degree of turn.
        a, b = (np.array(game(rig.frame("Chest", [("cannon_aim", 0)])[0] @ np.array([x, 65.0084, 8.1458]) +
                              rig.frame("Chest", [("cannon_aim", 0)])[1])) for x in (16.5, -16.5))
        axis = (b - a) / np.linalg.norm(b - a)
        barrel = game(-rig.frame("CannonBarrel", [("cannon_aim", 0)])[0][:, 1])
        return {"p": [round(float(x), 3) for x in a], "a": [round(float(x), 5) for x in axis],
                "gain": round(float(np.linalg.norm(np.cross(axis, barrel))), 4)}
    def turret(clip, t=0):
        layers = [(clip, t)]
        A, v = rig.frame("TurretBase", layers)
        F = np.diag([1, 1, -1])
        return {"m": [[round(float(x), 4) for x in row] for row in F @ A @ F],
                "p": game(A @ np.array([10.3, 79.8244, 13.6424]) + v)}
    last = {k: rig.clips[PREFIX + k]["animation_length"] for k in GRIP}
    return {
        "strike": {k: [at(s, k, t) for t in cues[k]] for k, s in STRIKES.items()},
        "muzzle": {k: [at(MUZZLE, k, t) for t in cues[k]] for k in CANNON},
        "shoulders": shoulders(),
        "misfire": at(MUZZLE, "critical_malfunction", .3),
        "charge": at(MUZZLE, "cannon_charge_loop", 0),
        "palm": {k: [at(PALM, k, min(i*RATE.get(k, 1)/20, last[k])) for i in range(tick(last[k], k)+1)] for k in GRIP},
        # Three samples per tick keep curved trails on the actual moving weapon.
        "trail": {k: [at(spec, k, i*RATE[k]/60) for i in range(3*tick(rig.clips[PREFIX+k]["animation_length"], k)+1)]
                  for k, spec in {**{k: v for k, v in STRIKES.items() if k in RATE and v in (PALM, BLADE, MUZZLE)},
                                  "saw_spin": BLADE, "saw_cyclone": BLADE}.items()},
        "boot": [at(("Foot_R", (8.4, 0, -2)), "rampage_kick", i/60) for i in range(round(rig.clips[PREFIX + "rampage_kick"]["animation_length"]*60)+1)],
        "ray": [at(FURNACE, "furnace_death_ray", i/20) for i in range(41)],
        "magnet": [at(PALM, "magnetic_execution", i/20) for i in range(28)],
        "execution": at(MUZZLE, "magnetic_execution", 1.35),
        "spin": at(BLADE, "saw_spin", .55),
        "grind": at(BLADE, "saw_grind_loop", 0),
        "furnace": at(FURNACE, "combat_idle", 0),
        "exhaust": [at((f"Exhaust_{i}", (-7.45 - 4.7*(i-1), 77.8, 17.2)), "combat_idle", 0) for i in (1, 2)],
        # Turret base frame per stance, so live aim cancels the body's own lean.
        "turret": {k: turret(k) for k in ("combat_idle", "cannon_aim", "barrage_fire_loop")},
    }


def channels(clips, name):
    return {(b, c) for clip in STATE_CLIPS.get(name, [name])
            for b, ch in clips[PREFIX + clip]["bones"].items() for c in ch}


def conflicts(clips, poses):
    """clip -> overlay states it silences because they key the same bone and channel."""
    order = list(LAYERS)
    body = channels(clips, "combat_idle") | {("SawMount", "rotation")}
    table = {}
    for name in [*poses, *(s for l in order for s in LAYERS[l][1:])]:
        rank = next((i for i, l in enumerate(order) if name in LAYERS[l]), -1)
        mine = channels(clips, name)
        out = []
        for i, l in enumerate(order):
            if i <= rank:
                continue
            for other in LAYERS[l][1:]:
                shared = mine & channels(clips, other)
                if l == "hurt":  # authored as additive deltas over a body pose
                    shared -= body
                if (name, l) == ("critical_idle", "turret") or (name, other) == ("barrage_fire_loop", LIVE):
                    shared.clear()  # these only add a small twitch or kick on top of the aim
                if shared:
                    out.append(other)
        if out:
            table[name] = out
    return table


def controllers(poses):
    root = "controller.animation." + SPACE + NAME
    def machine(prop, names, blend):
        states = {}
        for i, a in enumerate(names):
            st = {} if a == "none" else {"animations": STATE_CLIPS.get(a, [a])}
            st["transitions"] = [{b: f"q.property('infected:{prop}') == {j}"} for j, b in enumerate(names) if j != i]
            if blend(a):
                st["blend_transition"] = blend(a)
            states[a] = st
        return {"initial_state": names[0], "states": states}
    out = {root: machine("pose", poses, lambda a: BLEND.get(a, 0 if a.startswith("death_") else .08))}
    for layer, names in LAYERS.items():
        out[f"{root}.{layer}"] = machine(layer, names, lambda a: LAYER_BLEND.get(layer, 0))
    return out


def dump(path, data):
    """Compact JSON: these files are generated and large."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, separators=(",", ":")) + "\n", encoding="utf-8")


def projectile(name, boxes, colors):
    """Small placeholder-free rounds built from flat plated boxes: (from, to, colour index)."""
    rng = np.random.default_rng(7)
    px = np.zeros((16, 32, 4), np.uint8)
    for i, c in enumerate(colors):
        shade = rng.integers(-14, 15, (16, 8, 1))
        px[:, i*8:i*8+8, :3] = np.clip(np.array(c) + shade, 0, 255)
        px[:, i*8:i*8+8, 3] = 255
    tex = rp / f"textures/entity/{name}.png"
    Image.fromarray(px).save(tex)
    cubes = []
    for a, b, i in boxes:
        size = [y - x for x, y in zip(a, b)]
        face = lambda w, h: {"uv": [i*8, 0], "uv_size": [min(8, w), min(16, h)]}
        cubes.append({"origin": a, "size": size, "uv": {
            "north": face(size[0], size[1]), "south": face(size[0], size[1]), "east": face(size[2], size[1]),
            "west": face(size[2], size[1]), "up": face(size[0], size[2]), "down": face(size[0], size[2])}})
    write_file(rp / f"models/entity/{name}.geo.json", {"format_version": "1.16.0", "minecraft:geometry": [{
        "description": {"identifier": "geometry." + SPACE + name, "texture_width": 32, "texture_height": 16,
                        "visible_bounds_width": 3, "visible_bounds_height": 3, "visible_bounds_offset": [0, 0, 0]},
        "bones": [{"name": "root", "pivot": [0, 0, 0], "cubes": cubes}]}]})
    flight = f"animation.{SPACE}{name}.flight"
    write_file(rp / f"animations/{name}.animation.json", {"format_version": "1.8.0", "animations": {flight: {
        "loop": True, "bones": {"root": {"rotation": [
            "q.property('infected:pitch')", "q.property('infected:yaw') - q.body_y_rotation", 0]}}}}})
    client(name, {"flight": flight}, ["flight"], "entity_alphatest")


def client(name, animations, animate, material, extra=None, scripts=None):
    render = "controller.render." + SPACE + name
    body = {"geometry": "Geometry.default", "materials": [{"*": "Material.default"}], "textures": ["Texture.default"]}
    if name == NAME:  # furnace heat washes over the plating as the phases advance
        hot = "q.property('infected:critical')"
        body["overlay_color"] = {
            "r": "1.0", "g": f"{hot} ? 0.12 : 0.38", "b": "0.0",
            "a": f"q.property('infected:dying') ? 0.0 : ({hot} ? 0.13 + 0.09 * math.sin(q.life_time * 540.0)"
                 " : (q.property('infected:enraged') ? 0.07 + 0.04 * math.sin(q.life_time * 270.0) : 0.0))"}
    write_file(rp / f"render_controllers/{name}.render_controllers.json",
               {"format_version": "1.8.0", "render_controllers": {render: body}})
    write_file(rp / f"entity/{name}.entity.json", {"format_version": "1.10.0", "minecraft:client_entity": {"description": marrow_bolts.dress(name, {
        "identifier": "infected:" + name, "materials": {"default": material},
        "textures": {"default": "textures/entity/" + name}, "geometry": {"default": "geometry." + SPACE + name},
        "render_controllers": [render], "animations": animations,
        "scripts": {**(scripts or {}), "animate": animate}, **(extra or {})})}})


def sync_server(poses):
    """Pose and layer ranges live in the hand-written server entity; keep the indices honest."""
    path = bp / f"entities/{NAME}.json"
    if not path.exists():
        return
    data = json.loads(path.read_text(encoding="utf8"))
    ent = data["minecraft:entity"]
    props = ent["description"]["properties"]
    props["infected:pose"].update(range=[0, len(poses)-1], default=poses.index("spawn"))
    props.pop("infected:upper", None)
    props["infected:aim_pitch"] = {"type": "float", "range": [-60.0, 60.0], "default": 0.0, "client_sync": True}
    for layer, names in LAYERS.items():
        props["infected:" + layer] = {"type": "int", "range": [0, len(names)-1], "default": 0, "client_sync": True}
    ent["events"]["infected:start_dying"]["set_property"].pop("infected:upper", None)
    ent["events"]["infected:start_dying"]["set_property"].update(
        {"infected:pose": poses.index("death_start"), **{"infected:" + l: 0 for l in LAYERS}})
    write_file(path, data)


def cyclone(clips):
    """Coil, accelerate through two turns, then brake into the planted saw stance."""
    import copy
    clip = copy.deepcopy(clips[PREFIX + "saw_spin"])
    clip["anim_time_update"] = "q.anim_time + q.delta_time * 1.5"
    root = clip["bones"]["Root"]
    for t, angles in root["rotation"].items():
        u = min(1, max(0, (float(t) - .32) / 1.26))
        angles[1] = num(angles[1] + 360 * u*u*(3-2*u))
    # Sweep low first, then rise through the second pass. Keep both end poses intact.
    for t, angles in clip["bones"]["Spine"]["rotation"].items():
        u = min(1, max(0, (float(t) - .25) / 1.35))
        angles[0] = num(angles[0] + 17 * math.sin(2*math.pi*u))
    return clip


def specials(rig):
    # Sample planted poses so both new sequences retain the original leg IK.
    def sequence(frames):
        bones = {}
        for time, source, sample, overrides in frames:
            values = rig.offsets([(source, sample)])
            for ch, offsets in zip(("rotation", "position", "scale"), values):
                for bone, v in offsets.items():
                    keys = bones.setdefault(bone, {}).setdefault(ch, {})
                    keys[str(time)] = [num(float(x)) for x in overrides.get((bone, ch), v)]
        return {"animation_length": time, "loop": "hold_on_last_frame", "bones": bones}

    def beam(t, yaw, pitch, spread, width):
        return (t, "overload_release", 0, {
            ("Spine", "rotation"): [pitch, yaw*.6, -yaw*.08],
            ("Chest", "rotation"): [0, yaw*.4, 0],
            ("Head", "rotation"): [-pitch*.5, 0, 0],
            **{("UpperArm_"+side, "rotation"): [-18, 0, sign*spread]
               for side, sign in (("L", -1), ("R", 1))},
            **{("Shutter_"+side, "scale"): [width, 1, 1] for side in "LR"}})
    ray = sequence([beam(0, 0, 8, 12, 1), beam(.3, -38, 16, 20, 2.53),
                    beam(.5, -42, -5, 65, .32), beam(.6, -36, 6, 52, .32),
                    beam(1.2, 0, 7, 57, .32), beam(1.9, 42, 6, 52, .32),
                    beam(2, 42, -4, 65, .32), beam(2.25, 0, 10, 12, 1)])
    def grip(t, sample, arm):
        return (t, "grab_crush", sample, {("UpperArm_L", "rotation"): [arm, 0, -10]})
    magnet = sequence([grip(0, 0, -24), grip(.25, 0, -72), grip(.65, .1, -102),
                       grip(.85, .46, -76), grip(.95, .55, -74),
                       (1.35, "cannon_charged_fire", 0, {}),
                       (1.45, "cannon_charged_fire", .2, {}),
                       (1.7, "cannon_charged_fire", .82, {})])
    # Chamber the right knee, snap the boot out heel first and recoil over the planted leg.
    def kick(t, thigh, shin, ankle, lean, twist, guard):
        return (t, "combat_idle", 0, {
            ("Thigh_R", "rotation"): [thigh, 0, -5],
            ("Shin_R", "rotation"): [shin, 0, 0],
            ("Foot_R", "rotation"): [ankle, 0, 0],
            ("Spine", "rotation"): [-lean, twist, -9],
            ("Head", "rotation"): [lean*.7, -twist, 0],
            ("UpperArm_L", "rotation"): [-guard, 0, -22],
            ("UpperArm_R", "rotation"): [guard*.6, 0, 24]})
    boot = sequence([kick(0, -32, 62, -25, 12, 8, 20),
                     kick(.18, -119, 127, -26, 10, 25, 51),
                     kick(.25, -122, 122, -32, 4, 22, 57),
                     kick(.35, -81, 4, -8, -28, -21, 78),
                     kick(.45, -89, 5, -5, -25, -18, 71),
                     kick(.60, -94, 98, -19, -9, 6, 43),
                     kick(.85, -9, 18, -9, 4, 3, 8)])
    return {"magnetic_execution": magnet, "furnace_death_ray": ray, "rampage_kick": boot}


def build():
    """Everything derived from the model, without touching the disk."""
    model, cues = load_model(), source_cues()
    cues["rampage_kick"] = (.35,)
    geo = export_geometry(model, SPACE + NAME, str, (13, 11, 3))
    clips = export_clips(model)
    assert len(clips) == 144
    clips[PREFIX + "saw_cyclone"] = cyclone(clips)
    for name, clip in specials(Rig(geo, clips)).items():
        clips[PREFIX + name] = clip
    names = [k.removeprefix(PREFIX) for k in clips]
    clips[PREFIX + LIVE] = {"loop": True, "bones": {"TurretYaw": {"rotation": [0, "v.golem_yaw", 0]},
                                                    "TurretPitch": {"rotation": ["v.golem_pitch", 0, 0]}}}
    clips[PREFIX + AIM] = {"loop": True, "bones": {"Shoulder_" + s: {"rotation": ["-v.golem_aim", 0, 0]} for s in "RL"}}
    for clip in clips.values():  # every clip, hand-built ones included, stands still during a hit-stop
        if not hitstop.paced(clip):
            hitstop.pace(clip)
    layered = {c for l in LAYERS.values() for s in l[1:] for c in STATE_CLIPS.get(s, [s])}
    poses = [n for n in names if n not in layered]
    return model, geo, clips, names, poses, cues


def clip_module(clips, names, poses, cues):
    ticks = {n: tick(clips[PREFIX + n]["animation_length"], n) for n in names}
    rig_clips = {k: v for k, v in clips.items() if k not in (PREFIX + LIVE, PREFIX + AIM)}
    geo = export_geometry(load_model(), SPACE + NAME, str)
    data = {
        "ticks": ticks,
        "RATES": RATE,
        "POSES": poses,
        "LOOPS": [n for n in names if clips[PREFIX + n].get("loop") is True],
        "LAYERS": LAYERS,
        "CUES": {**{k: [tick(t, k) for t in v] for k, v in cues.items()}, "barrage_turret": [tick(t) for t in BARRAGE_TURRET]},
        "CONFLICTS": conflicts(clips, poses),
        "POINTS": tables(Rig(geo, rig_clips), cues),
    }
    notes = {"ticks": "clip length in game ticks at its playback rate", "RATES": "playback rate, where it is not 1",
             "POSES": "infected:pose indexes this list; append only",
             "LAYERS": "infected:<layer> indexes these, highest priority first",
             "CUES": "contact and shot ticks from clip start",
             "CONFLICTS": "overlay states a clip silences: they key the same bone and channel",
             "POINTS": "[right, up, forward] in model units, solved from the exported poses"}
    out = "// Generated by export_golem.py\n"
    for k, v in data.items():
        text = json.dumps(v, separators=(",", ":")) if k in ("POINTS", "CONFLICTS") else json.dumps(v)
        text = re.sub(r'(\]|\}),"', r'\1,\n"', text) if k in ("POINTS", "CONFLICTS") else text
        out += (f"// {notes[k]}\n" if k in notes else "") + f"export const {k} = {text};\n"
    return out


def main():
    model, geo, clips, names, poses, cues = build()
    path = bp / "scripts/golem_clips.js"
    if path.exists():  # existing worlds store these indices
        old = json.loads(re.search(r"export const POSES = (.*);", path.read_text(encoding="utf8"))[1])
        poses = [p for p in old if p in poses] + [p for p in poses if p not in old]
        assert poses[:len(old)] == old, "a shipped pose disappeared"
    dump(rp / f"models/entity/{NAME}.geo.json", geo)
    shutil.copyfile(SOURCE / f"textures/{NAME}.png", rp / f"textures/entity/{NAME}.png")
    dump(rp / f"animations/{NAME}.animation.json", {"format_version": "1.8.0", "animations": clips})
    ctl = controllers(poses)
    dump(rp / f"animation_controllers/{NAME}.animation_controllers.json",
         {"format_version": "1.10.0", "animation_controllers": ctl})
    root = "controller.animation." + SPACE + NAME
    layers = {l + "_layer": f"{root}.{l}" for l in LAYERS}
    smooth = lambda v, p: f"v.{v} = v.{v} + (q.property('infected:{p}') - v.{v}) * math.min(1, q.delta_time * 14);"
    client(NAME, {**{k.removeprefix(PREFIX): k for k in clips}, "actions": root, **layers}, ["actions", *layers, AIM],
           "entity_alphatest", {"spawn_egg": {"base_color": "#CFC6B8", "overlay_color": "#D4461C"}},
           hitstop.scripts({"initialize": ["v.golem_yaw = 0;", "v.golem_pitch = 0;", "v.golem_aim = 0;"],
            "pre_animation": [smooth("golem_yaw", "turret_yaw"), smooth("golem_pitch", "turret_pitch"), smooth("golem_aim", "aim_pitch")]}))
    projectile(NAME + "_shell", [([-4, -4, -5], [4, 4, 6], 0), ([-4.5, -4.5, 2], [4.5, 4.5, 4], 1),
                                 ([-2.5, -2.5, -9], [2.5, 2.5, -5], 1), ([-2, -2, 6], [2, 2, 7.5], 2)],
               [(70, 68, 72), (150, 104, 52), (255, 142, 30), (0, 0, 0)])
    projectile(NAME + "_round", [([-1, -1, -4], [1, 1, 3], 0), ([-.6, -.6, -6], [.6, .6, -4], 1), ([-.8, -.8, 3], [.8, .8, 7], 2)],
               [(176, 128, 58), (226, 190, 110), (255, 190, 70), (0, 0, 0)])
    path.write_text(clip_module(clips, names, poses, cues), encoding="utf8")
    sync_server(poses)
    print(f"Golem: {len(names)} clips, {len(poses)} poses, {len(LAYERS)} overlay layers")


if __name__ == "__main__":
    main()
