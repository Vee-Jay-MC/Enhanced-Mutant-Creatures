"""Builds the Bedrock add-on (behavior + resource pack and .mcaddon) from Mutant Zombie.bbmodel.
Geometry follows Blockbench's Bedrock codec; keyframe values are already in Bedrock space."""
from pathlib import Path
import json,uuid,shutil,zipfile,re
from PIL import Image
HERE=Path(__file__).resolve().parents[1]
ROOT=HERE.parents[1]/'addon'
NS,ID='infected','mutant_zombie'
FULL=f'{NS}:{ID}'
m=json.loads((HERE/'Mutant Zombie.bbmodel').read_text())

def bone(n):return re.sub(r'\W+','_',n.strip().lower())
def num(v):
    v=round(float(v),4);return int(v) if v==int(v) else v
def val(s):
    try:return num(s)
    except ValueError:return s
def write(path,data):
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(data,indent=1) if not isinstance(data,str) else data,encoding='utf-8')

# ---------- geometry ----------
E={e['uuid']:e for e in m['elements']};GR={g['uuid']:g for g in m['groups']}
bones=[]
def cube(e):
    f,t=e['from'],e['to'];size=[num(b-a) for a,b in zip(f,t)]
    c=dict(origin=[num(-t[0]),num(f[1]),num(f[2])],size=size)
    if e.get('inflate'):c['inflate']=e['inflate']
    if any(e.get('rotation',[0,0,0])):
        o,r=e['origin'],e['rotation']
        c['pivot']=[num(-o[0]),num(o[1]),num(o[2])];c['rotation']=[num(-r[0]),num(-r[1]),num(r[2])]
    uv={}
    for k,fc in e['faces'].items():
        if fc.get('texture') is None:continue
        u=fc['uv'];o=[u[0],u[1]];s=[u[2]-u[0],u[3]-u[1]]
        if k in('up','down'):o=[o[0]+s[0],o[1]+s[1]];s=[-s[0],-s[1]]
        uv[k]=dict(uv=[num(x) for x in o],uv_size=[num(x) for x in s])
        if fc.get('rotation'):uv[k]['uv_rotation']=fc['rotation']
    c['uv']=uv;return c
def walk(node,parent):
    g=GR[node['uuid']];o=g['origin']
    b=dict(name=bone(g['name']),pivot=[num(-o[0]),num(o[1]),num(o[2])])
    if parent:b['parent']=parent
    if any(g.get('rotation',[0,0,0])):r=g['rotation'];b['rotation']=[num(-r[0]),num(-r[1]),num(r[2])]
    cubes=[cube(E[c]) for c in node['children'] if isinstance(c,str)]
    if cubes:b['cubes']=cubes
    bones.append(b)
    for c in node['children']:
        if isinstance(c,dict):walk(c,b['name'])
for n in m['outliner']:walk(n,None)
assert sum(len(b.get('cubes',[])) for b in bones)==len(m['elements'])
assert len({b['name'] for b in bones})==len(bones)
geo={"format_version":"1.16.0","minecraft:geometry":[{"description":{
    "identifier":f"geometry.{ID}","texture_width":m['resolution']['width'],"texture_height":m['resolution']['height'],
    "visible_bounds_width":9,"visible_bounds_height":8,"visible_bounds_offset":[0,2.5,0]},"bones":bones}]}

# ---------- animations ----------
SOUNDS={'attack':{'0.5':'slam'},'roar':{'0.6':'roar'},'death':{'0.0':'death'},'spawn':{'0.0':'emerge','1.0':'emerge'}}
anims={}
for a in m['animations']:
    out={}
    if a['loop']=='loop':out['loop']=True
    elif a['loop']=='hold':out['loop']='hold_on_last_frame'
    if a['length']:out['animation_length']=num(a['length'])
    bs={}
    for an in a['animators'].values():
        chans={}
        for k in sorted(an['keyframes'],key=lambda k:k['time']):
            chans.setdefault(k['channel'],{})[str(num(k['time']))]=[val(k['data_points'][0][x]) for x in 'xyz']
        for ch,ks in chans.items():
            bs.setdefault(bone(an['name']),{})[ch]=next(iter(ks.values())) if len(ks)==1 else ks
    out['bones']=bs
    if a['name'] in SOUNDS:out['sound_effects']={t:{'effect':e} for t,e in SOUNDS[a['name']].items()}
    anims[f'animation.{ID}.{a["name"]}']=out

# ---------- animation controllers ----------
P=lambda n:f"q.property('{NS}:{n}')"
DYING,CHASE,EMERGE=P('dying'),P('chasing'),P('emerging')
MOVING='q.modified_move_speed > 0.1'
ATK='q.is_delayed_attacking'          # the slam owns the whole body while it plays
ctl={"format_version":"1.10.0","animation_controllers":{
 f"controller.animation.{ID}.move":{"initial_state":"default","states":{
  "default":{"animations":["idle"],"blend_transition":0.25,"transitions":[
     {"emerge":EMERGE},{"dying":DYING},{"attacking":ATK},{"run":f"{MOVING} && {CHASE}"},{"walk":MOVING}]},
  "walk":{"animations":["walk"],"blend_transition":0.25,"transitions":[
     {"dying":DYING},{"attacking":ATK},{"run":CHASE},{"default":f"!({MOVING})"}]},
  "run":{"animations":["run"],"blend_transition":0.25,"transitions":[
     {"dying":DYING},{"attacking":ATK},{"walk":f"!{CHASE}"},{"default":f"!({MOVING})"}]},
  "emerge":{"animations":["spawn"],"blend_transition":0.3,"transitions":[
     {"dying":DYING},{"default":f"!{EMERGE} && q.all_animations_finished"}]},
  "attacking":{"animations":[],"blend_transition":0.1,"transitions":[{"dying":DYING},{"default":f"!{ATK}"}]},
  "dying":{"animations":["death"],"blend_transition":0.15}}},
 f"controller.animation.{ID}.attack":{"initial_state":"default","states":{
  "default":{"transitions":[{"attacking":f"{ATK} && !{DYING}"}]},
  "attacking":{"animations":["attack"],"blend_transition":0.1,"transitions":[{"default":"q.all_animations_finished"}]}}},
 f"controller.animation.{ID}.hurt":{"initial_state":"default","states":{
  "default":{"transitions":[{"flinch":f"q.hurt_time > 0 && !{DYING}"}]},
  "flinch":{"animations":["hurt"],"transitions":[{"default":"q.all_animations_finished && q.hurt_time == 0"}]}}},
 f"controller.animation.{ID}.roar":{"initial_state":"default","states":{
  "default":{"transitions":[{"roaring":f"{CHASE} && !v.roared && !{DYING}"}]},
  "roaring":{"animations":["roar"],"on_entry":["v.roared = 1;"],"blend_transition":0.2,
             "transitions":[{"default":"q.all_animations_finished"}]}}}}}

# ---------- resource pack ----------
RP,BP=ROOT/'Infected Mutants RP',ROOT/'Infected Mutants BP'
for d in (RP,BP):shutil.rmtree(d,ignore_errors=True)
U=lambda s:str(uuid.uuid5(uuid.NAMESPACE_DNS,f'infected-mutants.{s}'))
VER=[1,0,0];ENGINE=[1,21,40]
def manifest(kind,other):
    return {"format_version":2,"header":{"name":f"Infected Mutants {kind}","description":"Adds the Mutant Zombie.",
        "uuid":U(kind),"version":VER,"min_engine_version":ENGINE},
        "modules":[{"type":"resources" if kind=='RP' else "data","uuid":U(kind+'.module'),"version":VER}],
        "dependencies":[{"uuid":U(other),"version":VER}]}
write(RP/'manifest.json',manifest('RP','BP'));write(BP/'manifest.json',manifest('BP','RP'))
icon=Image.open(HERE/'renders/portrait-refined.png').convert('RGBA');w,h=icon.size;s=min(w,h)
icon=icon.crop(((w-s)//2,(h-s)//2,(w-s)//2+s,(h-s)//2+s)).resize((256,256),Image.LANCZOS)
for d in (RP,BP):icon.save(d/'pack_icon.png')
write(RP/f'models/entity/{ID}.geo.json',geo)
write(RP/f'animations/{ID}.animation.json',{"format_version":"1.8.0","animations":anims})
write(RP/f'animation_controllers/{ID}.animation_controllers.json',ctl)
(RP/'textures/entity').mkdir(parents=True);shutil.copy(HERE/'textures/mutant.png',RP/f'textures/entity/{ID}.png')
short={n.split('.')[-1]:n for n in anims}
short.update({f'{c}_controller':f'controller.animation.{ID}.{c}' for c in ('move','attack','hurt','roar')})
write(RP/f'entity/{ID}.entity.json',{"format_version":"1.10.0","minecraft:client_entity":{"description":{
    "identifier":FULL,"materials":{"default":"entity_alphatest"},
    "textures":{"default":f"textures/entity/{ID}"},"geometry":{"default":f"geometry.{ID}"},
    "animations":short,
    "scripts":{"initialize":["v.roared = 0;"],
               "pre_animation":[f"v.roared = {CHASE} ? v.roared : 0;"],
               "animate":[{"look_at_target":f"!{DYING} && !{EMERGE}"},"move_controller","attack_controller","hurt_controller","roar_controller"]},
    "sound_effects":{"slam":"mob.irongolem.throw","roar":"mob.ravager.roar","death":"mob.zombie.death","emerge":"dig.gravel"},
    "render_controllers":["controller.render.default"],
    "spawn_egg":{"base_color":"#3d5a2e","overlay_color":"#7a2fbf"}}}})
write(RP/'sounds.json',{"entity_sounds":{"entities":{FULL:{"volume":1.2,"pitch":[0.55,0.7],"events":{
    "ambient":"mob.zombie.say","hurt":"mob.zombie.hurt","step":{"sound":"mob.zombie.step","volume":0.6,"pitch":0.6}}}}}})
write(RP/'texts/languages.json',["en_US"])
write(RP/'texts/en_US.lang',f"entity.{FULL}.name=Mutant Zombie\nitem.spawn_egg.entity.{FULL}.name=Mutant Zombie Spawn Egg\n")

# ---------- behavior pack ----------
NO=[{"cause":"all","deals_damage":"no"}]
write(BP/f'entities/{ID}.json',{"format_version":"1.21.40","minecraft:entity":{
 "description":{"identifier":FULL,"is_spawnable":True,"is_summonable":True,"properties":{
    f"{NS}:chasing":{"type":"bool","default":False,"client_sync":True},
    f"{NS}:dying":{"type":"bool","default":False,"client_sync":True},
    f"{NS}:emerging":{"type":"bool","default":False,"client_sync":True}}},
 "component_groups":{
  f"{NS}:emerging":{                       # plays the spawn animation, untouchable until it's out
    "minecraft:timer":{"time":2.5,"looping":False,"time_down_event":{"event":f"{NS}:emerged"}},
    "minecraft:damage_sensor":{"triggers":NO}},
  f"{NS}:alive":{
    # A killing blow starts the death animation instead of the vanilla tip-over.
    "minecraft:damage_sensor":{"triggers":[{"on_damage":{"filters":{"test":"has_damage","value":"fatal"},
        "event":f"{NS}:start_dying"},"deals_damage":"no"}]},
    "minecraft:behavior.hurt_by_target":{"priority":1},
    "minecraft:behavior.delayed_attack":{"priority":2,"attack_duration":1.0,"hit_delay_pct":0.5,
        "speed_multiplier":1.35,"track_target":True,"reach_multiplier":1.6},
    "minecraft:behavior.nearest_attackable_target":{"priority":3,"must_see":True,"reselect_targets":True,
        "within_radius":32,"entity_types":[{"filters":{"any_of":[
          {"test":"is_family","subject":"other","value":"player"},
          {"test":"is_family","subject":"other","value":"villager"},
          {"test":"is_family","subject":"other","value":"irongolem"}]},"max_dist":32}]},
    "minecraft:behavior.random_stroll":{"priority":6,"speed_multiplier":0.8},
    "minecraft:behavior.look_at_player":{"priority":7,"look_distance":12,"probability":0.02},
    "minecraft:behavior.random_look_around":{"priority":8},
    "minecraft:environment_sensor":{"triggers":[
        {"filters":{"test":"has_target","value":True},"event":f"{NS}:chase_on"},
        {"filters":{"test":"has_target","value":False},"event":f"{NS}:chase_off"}]}},
  f"{NS}:dying":{
    "minecraft:timer":{"time":2.0,"looping":False,"time_down_event":{"event":f"{NS}:die"}},
    "minecraft:damage_sensor":{"triggers":NO},
    "minecraft:movement":{"value":0}},
  f"{NS}:dead":{"minecraft:instant_despawn":{}}},
 "components":{
  "minecraft:type_family":{"family":["mutant_zombie","zombie","undead","monster","mob"]},
  "minecraft:health":{"value":150,"max":150},
  "minecraft:collision_box":{"width":2.4,"height":3.9},
  "minecraft:attack":{"damage":14},
  "minecraft:movement":{"value":0.24},
  "minecraft:movement.basic":{},
  "minecraft:navigation.walk":{"can_path_over_water":True,"avoid_damage_blocks":True,"can_walk":True},
  "minecraft:jump.static":{},
  "minecraft:physics":{},
  "minecraft:pushable":{"is_pushable":True,"is_pushable_by_piston":True},
  "minecraft:knockback_resistance":{"value":0.8},
  "minecraft:follow_range":{"value":32,"max":48},
  "minecraft:breathable":{"total_supply":15,"suffocate_time":0,"breathes_water":True},
  "minecraft:nameable":{},
  "minecraft:despawn":{"despawn_from_distance":{}},
  "minecraft:conditional_bandwidth_optimization":{},
  "minecraft:behavior.float":{"priority":0}},
 "events":{
  "minecraft:entity_spawned":{"add":{"component_groups":[f"{NS}:emerging"]},"set_property":{f"{NS}:emerging":True}},
  f"{NS}:emerged":{"remove":{"component_groups":[f"{NS}:emerging"]},"add":{"component_groups":[f"{NS}:alive"]},
                   "set_property":{f"{NS}:emerging":False}},
  f"{NS}:chase_on":{"set_property":{f"{NS}:chasing":True}},
  f"{NS}:chase_off":{"set_property":{f"{NS}:chasing":False}},
  f"{NS}:start_dying":{"remove":{"component_groups":[f"{NS}:alive",f"{NS}:emerging"]},
                       "add":{"component_groups":[f"{NS}:dying"]},
                       "set_property":{f"{NS}:dying":True,f"{NS}:chasing":False}},
  f"{NS}:die":{"queue_command":{"command":[f'loot spawn ~ ~0.5 ~ loot "entities/{ID}"']+['summon xp_orb ~ ~0.5 ~']*8},
               "add":{"component_groups":[f"{NS}:dead"]}}}}})
write(BP/f'loot_tables/entities/{ID}.json',{"pools":[
  {"rolls":1,"entries":[{"type":"item","name":"minecraft:rotten_flesh","weight":1,
     "functions":[{"function":"set_count","count":{"min":4,"max":9}}]}]},
  {"rolls":1,"entries":[{"type":"item","name":"minecraft:bone","weight":1,
     "functions":[{"function":"set_count","count":{"min":0,"max":3}}]}]},
  {"rolls":1,"entries":[{"type":"item","name":"minecraft:iron_ingot","weight":1},{"type":"empty","weight":3}]}]})
write(BP/f'spawn_rules/{ID}.json',{"format_version":"1.8.0","minecraft:spawn_rules":{
  "description":{"identifier":FULL,"population_control":"monster"},
  "conditions":[{"minecraft:spawns_on_surface":{},
    "minecraft:brightness_filter":{"min":0,"max":7,"adjust_for_weather":True},
    "minecraft:difficulty_filter":{"min":"easy","max":"hard"},
    "minecraft:weight":{"default":4},
    "minecraft:herd":{"min_size":1,"max_size":1},
    "minecraft:density_limit":{"surface":1},
    "minecraft:biome_filter":{"test":"has_biome_tag","value":"monster"}}]}})

# ---------- package ----------
out=ROOT/'Infected Mutants.mcaddon';out.unlink(missing_ok=True)
with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
    for d in (BP,RP):
        for f in d.rglob('*'):
            if f.is_file():z.write(f,f.relative_to(ROOT))
print('bones',len(bones),'anims',list(anims),'->',out,out.stat().st_size)
