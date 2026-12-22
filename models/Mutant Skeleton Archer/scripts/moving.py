"""Upper-body fire over masked gaits, plus the standing quick shot and fast reload."""
from kit import *
lower=('Root','Pelvis','Thigh','Shin','Foot','Ball','Toes')
level=body()  # gaits own the hips, so upper clips are aimed with the pelvis neutral
def upper(p):
 return {k:v for k,v in p.items() if k[0]!='#' and not k.lstrip('@*').startswith(lower+('Quiver','Arrow','Crest','Skirt','Armor'))}
def upperclip(n,d,frames):
 # Neutral pelvis/legs vanish on export because every key stays at its default.
 clip(n,d,'hold',[(f[0],upper(f[1]),*f[2:]) for f in frames])
flat=ready|level|torso(-12,9,1)
bare=flat|string(1)|ammo(False)
steady=align(aim|level|torso(-9,13)|right(49,10,2,-5,-3)|left(34,46,-20,-14,6)|face(5,5,-11)|dict(Shoulder_R=(5,0,2)))
hip=align(flat|torso(-14,13)|right(20,32,6,-6,12)|left(30,46,-12,-23)|face(10,10,-11)|dict(Shoulder_R=(2,0,2)))
upperclip('aim_upper',.45,[(0,ready),(.09,plus(ready,torso(8,-9))|right(6,34,16)|face(8,4,-6),'out'),(.27,plus(steady,torso(-2,3),dict(UpperArm_R=6)),'snap'),(.36,plus(steady,torso(1))),(.45,steady)])
upperclip('shoot_upper',.3,[(0,steady),*release(steady,.1,1.05,0,settle=.13),(.3,ready|string(1)|ammo(False))])
rapid=[(0,ready),(.07,plus(mix(ready,hip,.5),torso(4,-5))),(.125,hip)]
for i,t in enumerate([.15,.4,.65]):
 j=.72+.12*i;b=hip|ammo(False)
 if i:rapid.append((round(t-.03,4),recoil(b,-.08)))
 rapid+=[(t,b|string(.82)),(round(t+.035,4),recoil(b,j,0)|string(1.08),'out'),(round(t+.075,4),recoil(b,j*.75,0)|string(.95)),(round(t+.15,4),recoil(b,.08*j,0)|string(.36 if i<2 else 1))]
rapid.append((.9,ready|string(1)|ammo(False)))
upperclip('rapid_shot_upper',.9,rapid)
def reloading(ground):
 # The quiver hand-off is solved in the space the clip will play in.
 g=(lambda p:p) if ground else (lambda p:p|level)
 return [(0,empty),(.12,mix(ready,fetching,.48)|SPLIT|ammo(False)|string(1)),(.27,fetch(g(fetching),.08,2,(-12,0,14))),(.38,fetch(g(pulled),1,12,(-20,0,23))),(.48,fetch(g(handoff),1,0,(-40,0,34))),(.499,fetch(g(handoff),1,0,(-40,0,34))),(.5,seat(g(handoff),0)),(.62,seat(g(plus(load,torso(5))),.58)),(.75,seat(g(load),1),'in'),(.785,plus(load,torso(-6),body(1.4))|grip(.3)|dict(Latch=-5),'out'),(.86,plus(load,torso(5),body(-.6))|grip(.01)),(1,ready)]
upperclip('reload_upper',1,reloading(False))
clip('reload_fast',1,'hold',reloading(True))
quick=align(plus(aim,body(.8,0,.3),torso(-2)))
clip('shoot_quick',.45,'hold',[(0,ready),(.1,plus(ready,body(2,0,1.4,(3,-5,0)),torso(5,-8)),'out'),(.2,plus(quick,torso(-3,3),dict(UpperArm_R=5)),'snap'),*release(quick,.25,1.2,settle=.115)[1:],(.45,empty)])
for n,p in [('shoot_upper',upper(steady)),('rapid_shot_upper',upper(hip)),('shoot_quick',quick)]:
 print(n,'rail (right, up, forward)',(muzzle(p)*[1,1,-1]).round(3).tolist(),'barrel',barrel(solve(p)).round(4))
export=save(53)
# Masked gaits keep the legs and the full pelvis motion. Spine cancels the hip rotation and the
# shoulders cancel part of the bob, so an upper clip stays on target over moving hips.
masked={}
for gait in ('walk','run','walk_backward','strafe_left','strafe_right'):
 a=copy.deepcopy(export['animations'][prefix+gait])
 bones=a['bones']={k:v for k,v in a['bones'].items() if k.startswith(lower)}
 track=bones['Pelvis'];assert set(track)=={'position','rotation'}
 def at(ch,t):
  keys=track[ch]
  if not isinstance(keys,dict):return np.array(keys)
  return np.array([np.interp(t,list(map(float,keys)),[v[i] for v in keys.values()]) for i in range(3)])
 for side in ('R','L'):
  bones['Shoulder_'+side]={'position':{t:[round(-x*.35,5),round(-y*.55,5),0] for t,(x,y,z) in track['position'].items()}}
 flip=np.array([-1,-1,1])
 bones['Spine']={'rotation':{t:(euler(mat(at('rotation',float(t))*flip).T)*flip).round(5).tolist() for t in track['rotation']}}
 masked[prefix+gait+'_lower']=a
 y=[v[1] for v in track['position'].values()];L=a['animation_length']
 mean=np.mean([at('position',t)[1] for t in np.linspace(0,L,200)])
 print(gait,'pelvis',min(y),max(y),'mean',mean.round(3),'rail drop',(-.45*mean).round(3))
if SAVE:(D/'exports/moving_lower.animation.json').write_text(json.dumps(dict(format_version='1.8.0',animations=masked),indent=1))
