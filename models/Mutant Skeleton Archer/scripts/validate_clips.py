"""Check all 66 clips after the full pipeline: pack parity, clip contract, seams, rail aim, knees and floor.
Run from anywhere: python scripts/validate_clips.py"""
from kit import *
from floor import floor
from concurrent.futures import ProcessPoolExecutor
SPEC={'walk': (1.2, 'loop'),
 'run': (0.8, 'loop'),
 'walk_backward': (1.35, 'loop'),
 'strafe_right': (1, 'loop'),
 'turn_right': (0.9, 'loop'),
 'strafe_left': (1, 'loop'),
 'turn_left': (0.9, 'loop'),
 'idle': (4, 'loop'),
 'combat_idle': (2.5, 'loop'),
 'aim_hold': (1, 'loop'),
 'look_at_target': (1, 'loop'),
 'aggro': (1.2, 'hold'),
 'aim': (0.7, 'hold'),
 'shoot': (0.4, 'hold'),
 'reload': (1.8, 'hold'),
 'multi_shot': (1.5, 'hold'),
 'arrow_rain': (3, 'hold'),
 'charged_shot': (2.5, 'hold'),
 'crossbow_string': (0.65, 'once'),
 'melee_punch': (0.7, 'once'),
 'crossbow_bash': (0.9, 'once'),
 'kick': (0.8, 'once'),
 'hurt': (0.35, 'once'),
 'stagger': (1.5, 'hold'),
 'recover': (0.8, 'once'),
 'jump': (0.6, 'hold'),
 'fall': (0.85, 'loop'),
 'land': (0.58, 'once'),
 'leap_backward': (1.05, 'once'),
 'knockback': (0.75, 'once'),
 'swim': (1.55, 'loop'),
 'roar': (1.85, 'once'),
 'enrage': (2.25, 'once'),
 'victory': (2.6, 'once'),
 'idle_look_around': (4.8, 'once'),
 'idle_adjust_crossbow': (2.7, 'once'),
 'idle_bone_crack': (2.3, 'once'),
 'spawn': (3, 'once'),
 'death': (2.5, 'hold'),
 'death_explode': (2.05, 'hold'),
 'quiver_sway': (1.2, 'loop'),
 'armor_sway': (1.2, 'loop'),
 'rib_movement': (3.6, 'loop'),
 'jaw_movement': (1.4, 'loop'),
 'finger_movement': (3.2, 'loop'),
 'weapon_sway': (3, 'loop'),
 'bolt_storm_start': (0.9, 'hold'),
 'bolt_storm_loop': (0.3, 'loop'),
 'bolt_storm_end': (1, 'hold'),
 'harpoon_shot': (1, 'hold'),
 'harpoon_reel': (0.5, 'loop'),
 'harpoon_yank': (0.8, 'hold'),
 'harpoon_zip': (0.9, 'hold'),
 'aim_upper': (0.45, 'hold'),
 'shoot_upper': (0.3, 'hold'),
 'rapid_shot_upper': (0.9, 'hold'),
 'reload_upper': (1, 'hold'),
 'reload_fast': (1, 'hold'),
 'shoot_quick': (0.45, 'hold'),
 'deadeye_aim': (2, 'hold'),
 'deadeye_fire': (0.65, 'hold'),
 'deadeye_escape': (1.1, 'hold'),
 'deadeye_point': (0.9, 'hold'),
 'scatter_burst': (0.6, 'hold'),
 'scatter_form': (0.7, 'hold'),
 'marrow_snap': (0.95, 'hold')}
# Feet leave the ground, the body is buried or scattered, or the clip is a partial layer.
FREE='jump fall swim spawn knockback leap_backward deadeye_escape harpoon_zip death_explode look_at_target scatter_burst scatter_form'.split()
pack=json.loads(out.read_bytes())['animations']
clips={a['name'].split('.')[-1]:a for a in model['animations']}
def number(x):return 0. if 'query.' in str(x) else float(x)
def tracks(n):
 r={}
 for a in clips[n]['animators'].values():
  for ch,pre in [('rotation',''),('scale','*'),('position','@')]:
   k=[f for f in a['keyframes'] if f['channel']==ch]
   if k:r[pre+a['name']]=(np.array([f['time'] for f in k]),np.array([[number(f['data_points'][0][c]) for c in 'xyz'] for f in k]))
 return r
def at(tr,t):return {k:np.array([np.interp(t,T,v[:,i]) for i in range(3)]) for k,(T,v) in tr.items()}
def scan(n):
 """Lowest point of the mesh, and drift of each planted foot, sampled at 30 Hz plus event times."""
 tr=tracks(n);L=SPEC[n][0];low=(9,);knee=-999
 for t in sorted(set(np.linspace(0,L,max(8,round(L*30))+1).round(4))|set(events.get(n,[]))):
  p=at(tr,t);f=floor(p)
  low=min(low,(min(f.values()),min(f,key=f.get),float(t)))
  knee=max(knee,*(A(p,'Shin_'+s)[0] for s in 'LR'))
 return n,low,knee
SEAMS=[('aim','aim_hold'),('aim_hold','shoot'),('aim','shoot'),('combat_idle','aim'),('combat_idle','shoot_quick'),('combat_idle','multi_shot'),('combat_idle','arrow_rain'),('combat_idle','charged_shot'),('combat_idle','melee_punch'),('combat_idle','crossbow_bash'),('combat_idle','kick'),('combat_idle','deadeye_point'),
 ('aggro','combat_idle'),('stagger','recover'),('recover','combat_idle'),('jump','fall'),('fall','land'),('kick','deadeye_escape'),('deadeye_escape','deadeye_aim'),('deadeye_aim','deadeye_fire'),
 ('combat_idle','bolt_storm_start'),('bolt_storm_start','bolt_storm_loop'),('bolt_storm_loop','bolt_storm_end'),('combat_idle','harpoon_shot'),('harpoon_shot','harpoon_reel'),('harpoon_reel','harpoon_yank'),('harpoon_reel','harpoon_zip'),
 ('aim_upper','shoot_upper'),('shoot_upper','reload_upper'),('rapid_shot_upper','reload_upper'),('reload','combat_idle'),('reload_fast','combat_idle'),('melee_punch','combat_idle'),('crossbow_bash','combat_idle'),('leap_backward','combat_idle'),('enrage','combat_idle')]
SEAMS+=[(a,b) for a in ('shoot','shoot_quick','multi_shot','arrow_rain','charged_shot','bolt_storm_end','harpoon_yank','harpoon_zip','deadeye_fire','deadeye_point') for b in ('reload','reload_fast')]
SEAMS+=[('scatter_burst','scatter_form'),('scatter_form','shoot_quick'),('combat_idle','marrow_snap'),('marrow_snap','combat_idle')]
if __name__=='__main__':
 bad=[]
 assert set(clips)==set(SPEC)=={k.split('.')[-1] for k in pack} and len(model['animations'])==66
 count=0
 for n,a in clips.items():
  b=pack[prefix+n]
  got=(b['animation_length'],{True:'loop','hold_on_last_frame':'hold'}.get(b.get('loop'),'once'))
  assert got==SPEC[n]==(a['length'],a['loop']),(n,got,SPEC[n])
  assert {g['name'] for g in a['animators'].values()}==set(b['bones'])
  for u,g in a['animators'].items():
   assert G[g['name']]['uuid']==u
   for ch,track in b['bones'][g['name']].items():
    frames=[f for f in g['keyframes'] if f['channel']==ch]
    assert len(frames)==(len(track) if isinstance(track,dict) else 1)
    for f in frames:
     count+=1;t=f['time'];assert 0<=t<=a['length']
     v=track[str(float(t))] if isinstance(track,dict) else track
     for i,ax in enumerate('xyz'):
      x=f['data_points'][0][ax]
      neg=(ch=='rotation' and i<2) or (ch=='position' and i==0)
      if isinstance(v[i],str):assert v[i]==(flip(x) if neg else x)
      else:assert isfinite(v[i]) and abs(float(x)*(-1 if neg else 1)-v[i])<1e-5
    if a['loop']=='loop':assert frames[0]['data_points']==frames[-1]['data_points'],(n,g['name'])
 print(len(pack),'clips',count,'keys match the pack')
 for l,r in SEAMS:
  p=at(tracks(l),SPEC[l][0]);q=at(tracks(r),0)
  for k in p.keys()|q.keys():
   gap=abs(A(p,k)-A(q,k)).max()
   if gap>.02:bad.append(('seam',l,r,k,round(gap,3)))
 for n in ('shoot','shoot_quick','shoot_upper','rapid_shot_upper','multi_shot','charged_shot','bolt_storm_loop','harpoon_shot','deadeye_fire','deadeye_point'):
  for t in events[n]:
   p=at(tracks(n),t);off=degrees(acos(min(1,-barrel(p)[2])))
   if off>.6:bad.append(('aim',n,t,round(off,2)))
   if n!='harpoon_shot' and n!='bolt_storm_loop' and A(p,'*Bolt')[0]>.01 and '*Bolt' in p:bad.append(('bolt still visible',n,t))
 # Upper layers must leave the masked gait's bones alone.
 for n in clips:
  if n.endswith('_upper'):assert not [b for b in pack[prefix+n]['bones'] if b.startswith(('Root','Pelvis','Thigh','Shin','Foot','Ball','Toes'))],n
 with ProcessPoolExecutor(6) as pool:rows=list(pool.map(scan,sorted((n for n in clips if n!='look_at_target' and not n.endswith('_upper')),key=lambda n:-SPEC[n][0])))
 for n,l,knee in rows:
  if n not in FREE and l[0]<-(1.1 if n=='land' else .4):bad.append(('floor',n,*l))
  if knee>12:  # +37 is a dead-straight leg; 0 is the soft rest bend
   bad.append(('knee',n,round(knee,1)))
  if n in FREE:print('  free',n,l)
 for b in bad:print('FAIL',*b)
 print('OK' if not bad else f'{len(bad)} problems');sys.exit(bool(bad))
