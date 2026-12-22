"""Validate the embedded motion library and compare orthographic views with the reference board."""
import preview as P
import numpy as np
from PIL import Image
import copy,base64

assert (P.D/'textures'/P.M['textures'][0]['name']).read_bytes()==base64.b64decode(P.M['textures'][0]['source'].split(',')[1])
ids=[]
def collect(nodes):
 for n in nodes:
  if isinstance(n,str):ids.append(n)
  else:ids.append(n['uuid']);collect(n['children'])
collect(P.M['outliner'])
assert sorted(ids)==sorted(list(P.G)+list(P.E))
for e in P.E.values():
 assert all(a<b for a,b in zip(e['from'],e['to']))
 for f in e['faces'].values():
  u,v,x,y=f['uv']
  assert 0<=u<x<=512 and 0<=v<y<=512 and f['texture']==0
clips={a['name'].split('.')[-1]:a for a in P.M['animations']}
from melee import IMPACTS
from supports import supports
from combat import HITS,SHOTS
assert len(clips)==len(P.M['animations'])==144
assert set(IMPACTS) | {'melee_recover'} == set(list(clips)[45:55])
for name,t in HITS.items():assert 0<t<clips[name]['length']
for name,shots in SHOTS.items():assert all(0<=t<clips[name]['length'] for t in shots)
SEQUENCES=[
 'combat_idle saw_rev saw_slash_horizontal saw_slash_reverse saw_slash_vertical saw_thrust saw_spin saw_grind_start saw_grind_loop saw_grind_end saw_recover combat_idle',
 'combat_idle cannon_raise cannon_aim cannon_fire cannon_burst cannon_reload_body cannon_lower combat_idle',
 'cannon_raise cannon_charge_start',
 'cannon_charge_start cannon_charge_loop cannon_charged_fire cannon_overheat combat_idle',
 'turret_activate turret_lock turret_reload turret_overheat turret_deactivate',
 'combat_idle stagger_light stagger_heavy stun_start stun_loop stun_end knockback attack_interrupt combat_idle',
 'combat_idle rampage_windup rampage_start rampage_loop rampage_impact rampage_recover combat_idle',
 'rampage_loop rampage_wall_crash rampage_recover',
 'combat_idle crusher_crouch crusher_launch crusher_airborne crusher_descend crusher_impact crusher_recover combat_idle',
 'combat_idle grab_reach grab_close grab_lift grab_hold grab_crush grab_hold grab_throw grab_recover combat_idle',
 'grab_hold grab_slam grab_recover','grab_reach grab_miss grab_recover',
 'combat_idle overload_start overload_charge overload_release overload_vent overload_recover combat_idle',
 'combat_idle barrage_deploy barrage_aim barrage_fire_loop barrage_finish barrage_recover combat_idle',
 'combat_idle enrage_start enrage_powerup enrage_end overdrive_idle critical_transition critical_idle critical_malfunction emergency_vent critical_idle',
 'combat_idle death_start death_malfunction death_kneel death_shutdown death_collapse death_settle death_hold'
]
def read_tracks(clip):
 tracks={}
 for key,a in clip['animators'].items():
  assert P.G[key]['name']==a['name']
  for k in a['keyframes']:
   p=k['data_points'][0]
   tracks.setdefault((key,k['channel']),[]).append([k['time']]+[float(p[c]) for c in 'xyz'])
 for key,values in tracks.items():
  v=np.array(values)
  assert v[0,0]==0 and v[-1,0]==clip['length'] and np.all(np.diff(v[:,0])>0)
  assert np.isfinite(v).all()
  if clip['loop']=='loop':
   delta=v[-1,1:]-v[0,1:]
   if key[1]=='rotation':delta=(delta+180)%360-180
   assert np.allclose(delta,0),key
  tracks[key]=v.T
 return tracks

def offsets(tracks,t):
 result={}
 for (key,ch),v in tracks.items():
  result.setdefault(key,{})[ch]=np.array([np.interp(t,v[0],axis) for axis in v[1:]])
 return result

def pose(name,time):
 P.quads.clear()
 P.walk(P.M['outliner'],np.eye(3),np.zeros(3),offsets(read_tracks(clips[name]),time))

def verify():
 frames={}
 for name,clip in clips.items():
  tracks=read_tracks(clip)
  assert tracks
  frames[name]=[{k:v[1:,i] for k,v in tracks.items()} for i in (0,-1)]
  if name in ('saw_start','saw_stop','saw_idle','saw_active'):
   links=[(key,np.array(g['origin'])) for key,g in P.G.items() if g['name'].startswith('Link_')]
   for t in np.linspace(0,clip['length'],321):
    p=offsets(tracks,t)
    centers=np.array([origin+p[key]['position'] for key,origin in links])
    distances=np.linalg.norm(np.roll(centers,1,axis=0)-centers,axis=1)
    assert min(distances)>1.82 and max(distances)<2.06,(name,t,min(distances),max(distances))
 for chain in [*SEQUENCES,'spawn idle idle_scan idle idle_vent idle idle_inspect idle aggro combat_idle disengage idle',
               'idle walk_start walk walk_stop idle','idle run_start run run_stop idle',
               'hand_open hand_close hand_open','furnace_open furnace_close furnace_open',
               'saw_start saw_active saw_stop saw_idle',
               *(f'combat_idle {attack} melee_recover combat_idle' for attack in IMPACTS)]:
  names=chain.split()
  for a,b in zip(names,names[1:]):
   x,y=frames[a][1],frames[b][0]
   for k in x.keys()|y.keys():
    default=1 if k[1]=='scale' else 0
    delta=x.get(k,default)-y.get(k,default)
    if k[1]=='rotation':delta=(delta+180)%360-180
    assert np.allclose(delta,0,atol=.0001),(a,b,k,delta)
 print('144 clips: tracks, loop closure, chain spacing and transition poses OK')

def cannon_hold():
 # Barrel level and dead ahead, the supporting palm against the housing, right knee down.
 import brace
 from sheet import sample
 heights=supports(P.M['groups'],P.M['elements'],P.M['outliner'])
 for name,t in [('cannon_aim',0),('cannon_fire',.1),('cannon_burst',.1),('cannon_charge_loop',0),('cannon_charged_fire',.1)]:
  axis,muzzle,under,hand,_=brace.measure(sample(clips[name],t))
  assert -axis[2]>.985,(name,axis)
  assert 9<np.linalg.norm((hand-under)[:2])<13,(name,hand,under)
  lows=heights({P.G[k]['name'] if c=='rotation' else '@'+P.G[k]['name']:v for k,ch in sample(clips[name],t).items() for c,v in ch.items() if c!='scale'})
  assert lows['Shin_R']<2.5 and lows['Foot_L']<.6,(name,lows['Shin_R'])
  if name.endswith('fire'):
   kicked=max(brace.measure(sample(clips[name],k))[0][1] for k in np.linspace(t,t+.2,9))
   assert kicked>.25,(name,'no recoil')
 # Arms and gun stay out of the body, and the left arm out of the gun.
 for name in clips:
  if name.startswith(('cannon_','barrage_')) and name not in ('cannon_bash','cannon_recoil','cannon_reload'):
   for t in np.linspace(0,clips[name]['length'],13):
    deep={b:d for b,d in brace.where(sample(clips[name],t)).items() if max(d)>1.5}
    assert not deep,(name,round(float(t),2),'arm clips',deep)
 print('Two-handed cannon hold and recoil OK')

def ground():
 heights=supports(P.M['groups'],P.M['elements'],P.M['outliner'])
 sunk={} # deepest point under the floor, under half a unit of slack
 contact={'ground_slam':('Finger','Hand'),'stomp_left':'Foot_L','stomp_right':'Foot_R'}
 prefixes={'rotation':'','position':'@','scale':'*'}
 for name,clip in clips.items():
  tracks={prefixes[c]+P.G[k]['name']:v for (k,c),v in read_tracks(clip).items()}
  if '@Pelvis' not in tracks:continue
  times=np.linspace(0,clip['length'],round(clip['length']*40)+1)
  values={key:np.array([np.interp(times,v[0],axis) for axis in v[1:]]).T for key,v in tracks.items()}
  for i,t in enumerate(times):
   lows=heights({k:a[i] for k,a in values.items()})
   if name=='saw_slash_vertical':  # the extended blade bites into the floor
    assert lows['SawBlade']>-11
    lows={k:v for k,v in lows.items() if not k.startswith('Saw')}
   part=min(lows,key=lows.get)
   if lows[part]<-.4 and lows[part]<sunk.get(name,(0,))[0]:sunk[name]=(round(lows[part],2),part,round(float(t),3))
   if name in contact and abs(t-IMPACTS[name])<1e-6:
    assert min(v for k,v in lows.items() if k.startswith(contact[name]))<=.2,(name,'missed ground')
 assert not sunk,sunk
 print('Body floor clearance and melee contacts OK')
if __name__=='__main__':
 verify()
 ground()
 cannon_hold()
 sheet=Image.new('RGB',(1500,1200),'#e4e4e4')
 for i,(index,yaw,pitch) in enumerate([(2,180,-2),(1,100,2),(3,0,0)]):
  ref=Image.open(P.D.parents[1]/'reference'/'mutant_iron_golem'/f'mig_0{index}.jpeg')
  sheet.paste(ref.resize((450,600),Image.Resampling.LANCZOS),(i*500+25,0))
  sheet.paste(Image.fromarray(P.render(yaw,pitch,5,W=100,Hh=120)),(i*500,600))
 sheet.save(P.D/'renders/comparison.png')
 frames=[]
 for name,time,yaw in [('furnace_close',.35,180),('cannon_recoil',.05,143),('saw_active',.31,78)]:
  pose(name,time)
  frames.append(P.render(yaw,6,5))
 Image.fromarray(np.hstack(frames)).save(P.D/'renders/mechanisms.png')
