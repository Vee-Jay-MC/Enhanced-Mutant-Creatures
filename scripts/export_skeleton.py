"""Import only skeleton art and generate matching playback tables."""
import json
import shutil
from export_addon import WORKSPACE, ADDON_DIR, RP_NAME, BP_NAME, export_geometry, write_file
import hitstop
import marrow_bolts

rp, bp = ADDON_DIR / RP_NAME, ADDON_DIR / BP_NAME
archer, arrow = "mutant_skeleton_archer", "mutant_skeleton_arrow"
harpoon, chain = "mutant_skeleton_harpoon", "mutant_skeleton_chain"
UPPER = ["none","aim_upper","shoot_upper","reload_upper","rapid_shot_upper"]
GAITS = ("walk","run","walk_backward","strafe_left","strafe_right")
CHAIN_LINKS = 64  # 0.5-block tiles: up to 32 blocks of visible line
FLIGHT = ["q.property('infected:pitch')", "q.property('infected:yaw') - q.body_y_rotation", 0]

def export_prebuilt(name):
    """Harpoon and chain ship ready Bedrock geometry from Entity Maker; copy it as is
    (the chain is tiled into per-link bones so the line length is a Molang property)."""
    title = name.replace("_", " ").title()
    source = WORKSPACE / "models" / title
    geo = json.loads((source / "exports" / f"{name}.geo.json").read_text(encoding="utf8"))
    render = {"geometry":"Geometry.default","materials":[{"*":"Material.default"}],"textures":["Texture.default"]}
    if name == chain:
        g = geo["minecraft:geometry"][0]
        cubes = g["bones"][0]["cubes"]
        bones = [{"name":"root","pivot":[0,0,0]}]
        for i in range(CHAIN_LINKS):
            shifted = []
            for c in cubes:
                c = json.loads(json.dumps(c))
                c["origin"][2] -= 8*i
                if "pivot" in c: c["pivot"][2] -= 8*i
                shifted.append(c)
            bones.append({"name":f"link_{i}","parent":"root","pivot":[0,0,-8*i],"cubes":shifted})
        g["bones"] = bones
        g["description"].update(visible_bounds_width=68, visible_bounds_height=68)
        render["part_visibility"] = [{f"link_{i}":f"q.property('infected:links') > {i}"} for i in range(CHAIN_LINKS)]
    write_file(rp / f"models/entity/{name}.geo.json", geo)
    shutil.copyfile(source / "textures" / f"{name}.png", rp / f"textures/entity/{name}.png")
    controller = f"controller.render.{name}"
    write_file(rp / f"render_controllers/{name}.render_controllers.json",
               {"format_version":"1.8.0","render_controllers":{controller:render}})
    write_file(rp / f"animations/{name}.animation.json",{"format_version":"1.8.0","animations":{
        f"animation.{name}.flight":{"loop":True,"bones":{"root":{"rotation":FLIGHT}}}}})
    write_file(rp / f"entity/{name}.entity.json",{"format_version":"1.10.0","minecraft:client_entity":{"description":{
        "identifier":"infected:"+name,"materials":{"default":"entity_alphatest"},
        "textures":{"default":"textures/entity/"+name},"geometry":{"default":"geometry."+name},
        "render_controllers":[controller],"animations":{"flight":f"animation.{name}.flight"},
        "scripts":{"animate":["flight"]}}}})

def export(name, texture, bounds):
    title = name.replace("_", " ").title()
    source = WORKSPACE / "models" / title
    model = json.loads((source / (title + ".bbmodel")).read_text(encoding="utf8"))
    geo = export_geometry(model, name, str, bounds)
    write_file(rp / f"models/entity/{name}.geo.json", geo)
    shutil.copyfile(source / "textures" / texture, rp / f"textures/entity/{name}.png")
    render = f"controller.render.{name}"
    write_file(rp / f"render_controllers/{name}.render_controllers.json", {
        "format_version":"1.8.0","render_controllers":{render:{
            "geometry":"Geometry.default","materials":[{"*":"Material.default"}],"textures":["Texture.default"]}}})
    desc = {"identifier":"infected:"+name,"materials":{"default":"entity_alphatest"},
            "textures":{"default":"textures/entity/"+name},"geometry":{"default":"geometry."+name},
            "render_controllers":[render]}
    path = rp / f"animations/{name}.animation.json"
    if name == arrow:
        write_file(path,{"format_version":"1.8.0","animations":{"animation."+name+".flight":{
            "loop":True,"bones":{"root":{"rotation":["q.property('infected:pitch')",
            "q.property('infected:yaw') - q.body_y_rotation",0]}}}}})
        desc.update(animations={"flight":"animation."+name+".flight"},scripts={"animate":["flight"]})
    else:
        shutil.copyfile(source / "exports" / path.name, path)
        paced = json.loads(path.read_text())
        for c in paced["animations"].values(): hitstop.pace(c)
        write_file(path, paced)
        clips = paced["animations"]
        aliases = {k.split(".")[-1]:k for k in clips}
        # Moving fire: masked gait loops (separate file) under upper-body action layers.
        lower_path = rp / "animations/mutant_skeleton_archer_lower.animation.json"
        shutil.copyfile(source / "exports" / "moving_lower.animation.json", lower_path)
        moving = json.loads(lower_path.read_text())
        for c in moving["animations"].values(): hitstop.pace(c)
        write_file(lower_path, moving)
        lower = {k.split(".")[-1]:k for k in moving["animations"]}
        aliases.update(lower)
        actions = sorted(set(aliases) - set(UPPER) - set(lower) - set("look_at_target quiver_sway armor_sway rib_movement jaw_movement finger_movement crossbow_string weapon_sway death_explode".split()))
        # Append new poses to preserve indices stored in existing worlds.
        actions.sort(key=lambda a: 2 if a.startswith(("scatter_","marrow_")) else 1 if a.startswith("deadeye_") else 0)
        ticks = {a: round(clips[aliases[a]]["animation_length"]*20) for a in actions}
        upper_ticks = {a: round(clips[aliases[a]]["animation_length"]*20) for a in UPPER[1:]}
        write_file(bp / "scripts/archer_clips.js", "// Generated by export_skeleton.py\nexport const ticks = "+json.dumps(ticks,indent=2)+";\n"
                   "// infected:upper values index this list (0 = no upper layer)\nexport const UPPER = "+json.dumps(UPPER)+";\n"
                   "export const upperTicks = "+json.dumps(upper_ticks,indent=2)+";\n")
        controller = "controller.animation."+name
        states = {}
        for a in actions:
            layers = [a]
            if a in GAITS:  # full gait normally, masked gait while the upper layer fires
                layers = [{a:"q.property('infected:upper') == 0"},{a+"_lower":"q.property('infected:upper') > 0"}]
            if a in ("combat_idle","walk_backward","strafe_left","strafe_right"):
                layers.append({"look_at_target":"q.property('infected:upper') == 0 ? 0.45 : 0"})
            states[a] = {"animations":layers,"transitions":[{b:f"q.property('infected:pose') == {i}"} for i,b in enumerate(actions) if b!=a]}
            if a in ("deadeye_aim","walk","run","idle","walk_backward","strafe_left","strafe_right","combat_idle"):
                states[a]["blend_transition"] = 0.1
            else:
                states[a]["blend_transition"] = 0.08
        # Bedrock rejects an empty "animations" list and then drops every controller in the file.
        upper_states = {u: {"blend_transition":0.08, **({"animations":[u]} if i else {}),
            "transitions":[{v:f"q.property('infected:upper') == {j}"} for j,v in enumerate(UPPER) if v!=u]}
            for i,u in enumerate(UPPER)}
        write_file(rp / f"animation_controllers/{name}.animation_controllers.json", {
            "format_version":"1.10.0","animation_controllers":{controller:{"initial_state":"spawn","states":states},
                controller+".upper":{"initial_state":"none","states":upper_states},
                # Voice: jaw chatter while it cackles (jaw_movement keys only the Mandible).
                controller+".voice":{"initial_state":"quiet","states":{
                    "quiet":{"transitions":[{"cackle":"q.property('infected:voice') == 1"}]},
                    "cackle":{"animations":["jaw_movement"],"transitions":[{"quiet":"q.property('infected:voice') == 0"}]}}}}})
        desc.update(animations={**aliases,"actions":controller,"upper":controller+".upper","voice":controller+".voice"},
                    scripts=hitstop.scripts({"animate":["actions","upper","voice"]}),
                    spawn_egg={"base_color":"#D9CEAA","overlay_color":"#473550"})
        print(actions.index("spawn"),actions.index("death"),len(actions))
    write_file(rp / f"entity/{name}.entity.json",{"format_version":"1.10.0","minecraft:client_entity":{"description":marrow_bolts.dress(name,desc)}})


if __name__ == "__main__":
    export(archer,"archer_crossbow.png",(12,10,2))
    export(arrow,arrow+".png",(6,6,0))
    export_prebuilt(harpoon)
    export_prebuilt(chain)
