"""Art for the Skeleton's Marrow Marks: bolts stuck in our own bosses, and bone shards circling everybody else.

Bolts: each boss gets a second geometry, its own skeleton without cubes plus eight bolts, so they follow every clip
(the same trick as the Enderman's held blocks). infected:marrow says how many show. Their places are found by
shooting at the model: a bolt belongs to the bone it hits, with its head under the surface.
Shards: infected:marrow_ring, one entity that stands on its victim and does all the circling on the client.

usage: python scripts/marrow_bolts.py      (after a boss model changes; build_addon.py checks that it was run)
"""
import copy
import json
import math
import pathlib

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent
BP, RP = ROOT / "addon/Enhanced Mutant Creatures BP", ROOT / "addon/Enhanced Mutant Creatures RP"
ARROW, RING, COUNT = "mutant_skeleton_arrow", "marrow_ring", 8
RENDER = "controller.render.infected.marrow_bolts"
SCALE, DEEP = .85, 7.5  # bolt size next to one in flight; how far below the surface the tip ends up (pixels)
# In the order they appear: point aimed at, side the bolt comes from (x: + left, y: + above, z: - front), bones it may hit.
AIM = {
    "mutant_zombie": [
        ((-5, 40, -5), (-.35, .2, -1), "chest"), ((8, 46, 2), (.5, .35, 1), "chest"),
        ((14, 50, -3), (1, .7, -.35), "left_shoulder"), ((-6, 17, -3), (-.45, .1, -1), "right_thigh right_shin"),
        ((6, 35, -4), (.4, -.05, -1), "chest hips rib_1"), ((-14, 50, -3), (-1, .6, .3), "right_shoulder"),
        ((-6, 40, 2), (-.3, .2, 1), "chest"), ((6, 18, -3), (.7, .15, -.8), "left_thigh left_shin")],
    "mutant_iron_golem": [
        ((-7, 50, 0), (-.3, .1, -1), "Chest"), ((9, 57, 5), (.35, .3, 1), "Chest Boiler"),
        ((7, 62, 0), (.35, .3, -1), "Chest"), ((-8, 28, 0), (-.5, .1, -1), "Thigh_R"),
        ((0, 40, 0), (.25, -.05, -1), "Pelvis Spine Chest"), ((-9, 52, 5), (-.5, .15, 1), "Chest"),
        ((-10, 62, 0), (-.45, .4, -1), "Chest"), ((8, 28, 0), (.7, .15, -.8), "Thigh_L")],
    "mutant_enderman": [
        ((-2.5, 60, 0), (-.35, .15, -1), "Chest"), ((2.5, 61, 0), (.3, .25, 1), "Chest"),
        ((8, 62, 3), (.8, .4, -.7), "ArmUpperL PauldronUpperL"), ((-4.5, 36, 0), (-.5, .1, -1), "ThighR TassetR"),
        ((2, 52, 0), (.4, -.05, -1), "Spine Chest"), ((-8, 62, 3), (-.8, .4, .7), "ArmUpperR PauldronUpperR"),
        ((-2, 56, 0), (-.4, .1, 1), "Chest Spine"), ((4.5, 34, 0), (.6, .15, -.8), "ThighL TassetL")],
    "mutant_skeleton_archer": [
        ((-3, 41, 0), (-.35, .15, -1), "Chest"), ((4, 42, 3), (.5, .25, 1), "Chest Rib_L1 Rib_L2 Rib_L3"),
        ((13, 48, -1), (.9, .5, -.5), "Pauldron_L Armor_L"), ((-6, 19, -2), (-.4, .1, -1), "Thigh_R"),
        ((2, 36, 0), (.4, -.05, -1), "Chest Rib_L3 Rib_L4 Lumbar"), ((-13, 48, -1), (-.9, .5, .5), "Pauldron_R Armor_R"),
        ((0, 30, 0), (.3, .1, 1), "Spine Lumbar Pelvis"), ((6, 18, -2), (.7, .15, -.8), "Thigh_L")],
}


# --- Bedrock bone space ---------------------------------------------------------------------------------------------
def spin(rot):
    """Rotation matrix of a bone or cube, in the space of the geometry file."""
    x, y, z = (math.radians(a) for a in rot or (0, 0, 0))
    x, z = -x, -z
    cx, sx, cy, sy, cz, sz = math.cos(x), math.sin(x), math.cos(y), math.sin(y), math.cos(z), math.sin(z)
    return (np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]]) @ np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
            @ np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]]))


def unspin(m):
    y = math.asin(max(-1, min(1, -m[2, 0])))
    return [round(math.degrees(a), 4) for a in (-math.atan2(m[2, 1], m[2, 2]), y, -math.atan2(m[1, 0], m[0, 0]))]


def about(pivot, rot):
    m, p = np.eye(4), np.array(pivot or (0, 0, 0), float)
    m[:3, :3] = spin(rot)
    m[:3, 3] = p - m[:3, :3] @ p
    return m


def worlds(bones):
    """Bone name -> matrix that takes its cubes to the bind pose."""
    by, out = {b["name"]: b for b in bones}, {}

    def of(name):
        if name not in out:
            b = by[name]
            out[name] = (of(b["parent"]) if b.get("parent") else np.eye(4)) @ about(b.get("pivot"), b.get("rotation"))
        return out[name]
    for name in by:
        of(name)
    return out


def shoot(bones, origin, way):
    """First cube along a ray: (distance, bone name). The crossbow only hangs in front of the leg in the bind pose."""
    world, best, held = worlds(bones), (math.inf, None), {"Crossbow"}
    for b in bones:
        if b.get("parent") in held:
            held.add(b["name"])
        if b["name"] in held:
            continue
        for c in b.get("cubes", []):
            inv = np.linalg.inv(world[b["name"]] @ about(c.get("pivot"), c.get("rotation")))
            o, d = inv[:3, :3] @ origin + inv[:3, 3], inv[:3, :3] @ way
            lo = np.array(c["origin"], float)
            with np.errstate(divide="ignore", invalid="ignore"):
                a, z = (lo - o) / d, (lo + np.array(c["size"], float) - o) / d
            near, far = np.nanmax(np.minimum(a, z)), np.nanmin(np.maximum(a, z))
            if 0 < near <= far and near < best[0]:
                best = (near, b["name"])
    return best


# --- Bolts ----------------------------------------------------------------------------------------------------------
def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def arrow():
    """Cubes of the flying bolt, tip down at the origin."""
    cubes = [copy.deepcopy(c) for b in read(RP / f"models/entity/{ARROW}.geo.json")["minecraft:geometry"][0]["bones"] for c in b.get("cubes", [])]
    tip = min(c["origin"][1] for c in cubes)
    for c in cubes:
        for key in ("origin", "pivot"):
            if key in c:
                c[key] = [v * SCALE for v in (c[key][0], c[key][1] - tip, c[key][2])]
        c["size"] = [v * SCALE for v in c["size"]]
    return cubes


def bolt_geometry(name):
    body = read(RP / f"models/entity/{name}.geo.json")["minecraft:geometry"][0]
    size = read(RP / f"models/entity/{ARROW}.geo.json")["minecraft:geometry"][0]["description"]
    bones = [{k: b[k] for k in ("name", "parent", "pivot", "rotation") if k in b} for b in body["bones"]]
    world = worlds(body["bones"])
    for i, (target, side, allowed) in enumerate(AIM[name]):
        out = np.array(side, float) / np.linalg.norm(side)
        start = np.array(target, float) + out * 60
        far, host = shoot(body["bones"], start, -out)
        assert host in allowed.split(), f"{name} bolt {i} hits {host}, not {allowed}"
        tip = start - out * (far + DEEP)
        across = np.cross(out, (0, 0, 1) if abs(out[2]) < .9 else (0, 1, 0))
        across /= np.linalg.norm(across)
        pose = np.eye(4)
        pose[:3, :3], pose[:3, 3] = np.array([across, out, np.cross(across, out)]).T, tip
        local = np.linalg.inv(world[host]) @ pose
        at = local[:3, 3]
        cubes = arrow()
        for c in cubes:
            for key in ("origin", "pivot"):
                if key in c:
                    c[key] = [round(v + p, 4) for v, p in zip(c[key], at)]
            c["size"] = [round(v, 4) for v in c["size"]]
        bones.append({"name": f"marrow_{i}", "parent": host, "pivot": [round(v, 4) for v in at], "rotation": unspin(local[:3, :3]), "cubes": cubes})
    return {"description": {**body["description"], "identifier": f"geometry.infected.{name}_marrow",
                            "texture_width": size["texture_width"], "texture_height": size["texture_height"]}, "bones": bones}


def bolt_render():
    return {"format_version": "1.10.0", "render_controllers": {RENDER: {
        "geometry": "Geometry.marrow", "materials": [{"*": "Material.marrow"}], "textures": ["Texture.marrow"],
        "part_visibility": [{f"marrow_{i}": f"q.property('infected:marrow') > {i}"} for i in range(COUNT)]}}}


def dress(name, desc):
    """Give a boss's client entity description its bolts. Returns the description."""
    if name in AIM:
        desc["materials"]["marrow"] = "entity_alphatest"
        desc["textures"]["marrow"] = "textures/entity/" + ARROW
        desc["geometry"]["marrow"] = f"geometry.infected.{name}_marrow"
        desc["render_controllers"] = [r for r in desc["render_controllers"] if not (isinstance(r, dict) and RENDER in r)]
        desc["render_controllers"].append({RENDER: "q.property('infected:marrow') > 0"})
    return desc


PROPERTY = {"type": "int", "range": [0, COUNT], "default": 0, "client_sync": True}

# --- Shards ---------------------------------------------------------------------------------------------------------
SLOTS = (0, 4, 2, 6, 1, 5, 3, 7)  # which eighth of the circle each new shard takes


def ring_files():
    """Path -> content of everything the circling shards need."""
    bone = lambda w, h, at: {f: {"uv": [136 + at, 285], "uv_size": [max(2, round(w * 4)), max(2, round(h * 2))]} for f in ("north", "south", "east", "west", "up", "down")}
    bones = [{"name": "root", "pivot": [0, 0, 0]}, {"name": "ring", "parent": "root", "pivot": [0, 0, 0]}]
    # A splinter of long bone, point toward the victim (+z; the arm holds it out at -z).
    parts = [((-.7, -.7, 5), (1.4, 1.4, 3), 0), ((-1.2, -1.2, .5), (2.4, 2.4, 4.5), 6), ((-1.6, -1.5, -5), (3.2, 3, 5.5), 14),
             ((-2.4, -1.9, -7.5), (2.6, 3.4, 3), 24), ((.1, -1.5, -7), (2.3, 3, 2.5), 30)]
    spots = {}
    for i, slot in enumerate(SLOTS):
        bones.append({"name": f"arm_{i}", "parent": "ring", "pivot": [0, 0, 0], "rotation": [0, slot * 45, 0]})
        bones.append({"name": f"shard_{i}", "parent": f"arm_{i}", "pivot": [0, 0, 0],
                      "cubes": [{"origin": list(o), "size": list(s), "uv": bone(s[2], s[1], u)} for o, s, u in parts]})
        spots[f"shard_{i}"] = {
            "position": [0, f"q.property('infected:height') * 16 + math.sin(q.life_time * 160 + {i * 77}) * 5 * (1 - v.pull)",
                         "-16 * q.property('infected:radius') * (1 - 0.95 * v.pull)"],
            "rotation": [0, 0, f"q.life_time * 220 + {i * 50}"],
            "scale": "math.clamp(q.property('infected:radius') * 0.42, 0.85, 2.2)"}
    prop = lambda kind, top: {"type": kind, "range": [0, top] if kind == "int" else [0.0, float(top)], "default": 0 if kind == "int" else 0.0, "client_sync": True}
    clip, render = f"animation.{RING}.circle", f"controller.render.infected.{RING}"
    return {
        RP / f"models/entity/{RING}.geo.json": {"format_version": "1.16.0", "minecraft:geometry": [{"description": {
            "identifier": f"geometry.infected.{RING}", "texture_width": 256, "texture_height": 512,
            "visible_bounds_width": 26, "visible_bounds_height": 26, "visible_bounds_offset": [0, 6, 0]}, "bones": bones}]},
        RP / f"animations/{RING}.animation.json": {"format_version": "1.8.0", "animations": {clip: {
            "loop": True, "bones": {"ring": {"rotation": [0, "q.life_time * 130", 0]}, **spots}}}},
        RP / f"render_controllers/{RING}.render_controllers.json": {"format_version": "1.10.0", "render_controllers": {render: {
            "geometry": "Geometry.default", "materials": [{"*": "Material.default"}], "textures": ["Texture.default"],
            "part_visibility": [{f"shard_{i}": f"q.property('infected:marks') > {i}"} for i in range(COUNT)]}}},
        RP / f"entity/{RING}.entity.json": {"format_version": "1.10.0", "minecraft:client_entity": {"description": {
            "identifier": f"infected:{RING}", "materials": {"default": "entity_alphatest"}, "textures": {"default": "textures/entity/" + ARROW},
            "geometry": {"default": f"geometry.infected.{RING}"}, "render_controllers": [render], "animations": {"circle": clip},
            "scripts": {"initialize": ["v.pull = 0;"],
                        "pre_animation": ["v.pull = q.property('infected:slam') ? math.min(1, v.pull + q.delta_time * 5) : math.max(0, v.pull - q.delta_time * 5);"],
                        "animate": ["circle"]}}}},
        BP / f"entities/{RING}.json": {"format_version": "1.21.40", "minecraft:entity": {
            "description": {"identifier": f"infected:{RING}", "is_spawnable": False, "is_summonable": True, "is_experimental": False, "properties": {
                "infected:marks": prop("int", COUNT), "infected:radius": prop("float", 12), "infected:height": prop("float", 12),
                "infected:slam": {"type": "bool", "default": False, "client_sync": True}}},
            "components": {  # never saved with the world; the timer only matters if the script dies
                "minecraft:type_family": {"family": ["inanimate", RING]}, "minecraft:transient": {},
                "minecraft:physics": {"has_gravity": False, "has_collision": False}, "minecraft:collision_box": {"width": 0, "height": 0},
                "minecraft:pushable": {"is_pushable": False, "is_pushable_by_piston": False},
                "minecraft:timer": {"time": 60, "looping": False, "time_down_event": {"event": "infected:expire"}}},
            "component_groups": {"infected:dead": {"minecraft:instant_despawn": {}}},
            "events": {"infected:expire": {"add": {"component_groups": ["infected:dead"]}}}}},
    }


def files():
    """Everything this script owns or adds to, as it should be on disk."""
    out = ring_files()
    out[RP / "render_controllers/marrow_bolts.render_controllers.json"] = bolt_render()
    for name in AIM:
        out[RP / f"models/entity/{name}_marrow.geo.json"] = {"format_version": "1.16.0", "minecraft:geometry": [bolt_geometry(name)]}
        client = read(RP / f"entity/{name}.entity.json")
        dress(name, client["minecraft:client_entity"]["description"])
        out[RP / f"entity/{name}.entity.json"] = client
        server = read(BP / f"entities/{name}.json")
        server["minecraft:entity"]["description"]["properties"]["infected:marrow"] = dict(PROPERTY)
        out[BP / f"entities/{name}.json"] = server
    return out


def differences():
    return [p.name for p, data in files().items() if not p.exists() or read(p) != json.loads(json.dumps(data))]


if __name__ == "__main__":
    for path, data in files().items():
        if path.exists() and read(path) == json.loads(json.dumps(data)):
            continue
        big = path.name.endswith("_marrow.geo.json")
        crlf = path.exists() and b"\r\n" in path.read_bytes()
        text = json.dumps(data, **({"separators": (",", ":")} if big else {"indent": 2})) + "\n"
        path.write_text(text, encoding="utf-8", newline="\r\n" if crlf else "\n")
        print("wrote", path.name)
