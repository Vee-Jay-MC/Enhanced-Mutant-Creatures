"""Shared rig maths, timing and poses for every archer animation script.

Conventions: -Z is forward, +X is the archer's right, degrees throughout.
Pose keys: 'Bone' rotation, '@Bone' position, '*Bone' scale, and '#L'/'#R' a planted
foot (dx, dy, dz, heel lift, turn, toe curl) in world space relative to the rest ankle.
Planted feet are solved at every sample, so they stay put however the pelvis moves.
Give Thigh/Shin/Foot explicitly (see `limbs`) to take a leg off the ground.
"""
from pathlib import Path
from math import *
import json,uuid,copy,os,sys
import numpy as np
from scipy.optimize import least_squares
from scipy.interpolate import PchipInterpolator
from scipy.spatial.transform import Rotation
D=Path(__file__).resolve().parents[1]
os.chdir(D)
file=D/(D.name+'.bbmodel')
out=D/'exports/mutant_skeleton_archer.animation.json'
model=json.loads(file.read_bytes())
G={g['name']:g for g in model['groups']}
O={n:np.array(g['origin'],float) for n,g in G.items()}
REST={n:np.array(g['rotation'],float) for n,g in G.items()}
prefix='animation.mutant_skeleton_archer.'
SAVE=sys.argv[-1]=='save'
def uid(s):return str(uuid.uuid5(uuid.NAMESPACE_URL,prefix+s))
def value(n):return n if isinstance(n,str) else round(float(n),5)+0.
def default(k):return (0,)*6 if k[0]=='#' else (1,1,1) if k[0]=='*' else (0,0,0)
def V(x):return x if isinstance(x,(list,tuple,np.ndarray)) else (x,0,0)
def A(p,k):return np.array(V(p.get(k,default(k))),float)
def mix(a,b,f):return {k:tuple(A(a,k)*(1-f)+A(b,k)*f) for k in a.keys()|b.keys()}
def plus(p,*deltas):
 p=dict(p)
 for d in deltas:
  for k,v in d.items():p[k]=tuple(A(p,k)+np.array(V(v)))
 return p
def times(p,f):return {k:tuple(np.array(V(v))*f) for k,v in p.items()}
def shift(bone,x=0,y=0,z=0):return {'@'+bone:(x,y,z)}
def size(bone,a,b=None,c=None):return {'*'+bone:(a,a if b is None else b,a if c is None else c)}

# --- forward kinematics
parents={}
def visit(nodes,par=None):
 for n in nodes:
  if isinstance(n,dict):
   b=next(g['name'] for g in G.values() if g['uuid']==n['uuid'])
   parents[b]=par;visit(n['children'],b)
visit(model['outliner'])
def mat(v):
 (a,b,c),(x,y,z)=np.cos(np.radians(v)),np.sin(np.radians(v))
 return np.array([[b*c,x*y*c-a*z,a*y*c+x*z],[b*z,x*y*z+a*c,a*y*z-x*c],[-y,x*b,a*b]])
def euler(m):return Rotation.from_matrix(m).as_euler('xyz',degrees=True)
def fk(p,b):
 if not b:return np.eye(3),np.zeros(3)
 a,v=fk(p,parents[b])
 r=mat(REST[b]+V(p.get(b,0)));o=O[b]
 return a@r,v+a@(o+V(p.get('@'+b,0))-r@o)
def point(p,b,offset=(0,0,0)):
 a,v=fk(p,b)
 return a@(O[b]+offset)+v
def place(p,b,target):
 r,v=fk(p,parents[b])
 p['@'+b]=r.T@(target-v)-O[b]
 return p
def palm(p):return point(p,'Hand_L',(-.4,-3,-1))
def muzzle(p):return point(solve(p),'Crossbow',(0,5.47-19.13333,-5.2))
def barrel(p):return fk(p,'Crossbow')[0]@[0,-1,0]

# --- planted legs: exact two-bone solve in the pelvis frame
def leg(p,side):
 t,k,f,b=(n+side for n in ('Thigh_','Shin_','Foot_','Ball_'))
 dx,dy,dz,heel,turn,toe=A(p,'#'+side)
 a=O[k]-O[t];c=O[f]-O[k]
 yaw=mat([0,turn,0]);pitch=mat([-heel,0,0])
 # Heel lift pivots about the ball so the toes stay on the ground.
 ankle=O[b]+yaw@pitch@(O[f]-O[b])+[dx,dy,dz]
 ankle+=O[f]-O[b]-yaw@(O[f]-O[b])
 P=mat(V(p.get('Pelvis',0)))
 goal=P.T@(ankle-O['Pelvis']-A(p,'@Pelvis'))+O['Pelvis']-O[t]
 # |a+Rx(bend)c| = |goal|
 m=a[1]*c[1]+a[2]*c[2];n=a[2]*c[1]-a[1]*c[2]
 need=(goal@goal-a@a-c@c)/2-a[0]*c[0]
 q=need/hypot(m,n)
 miss=0
 if q>1:miss=np.linalg.norm(goal)-np.linalg.norm(a+mat([degrees(atan2(n,m)),0,0])@c);q=1
 bend=min((((x+180)%360-180) for x in (degrees(atan2(n,m)+acos(max(-1,q))),degrees(atan2(n,m)-acos(max(-1,q))))))
 v=a+mat([bend,0,0])@c
 q=goal[2]/hypot(v[1],v[2])
 q=max(-1,min(1,q));phi=atan2(v[2],v[1])
 x=min((((degrees(s)+180)%360-180) for s in (asin(q)-phi,pi-asin(q)-phi)),key=abs)
 w=mat([x,0,0])@v
 z=degrees(atan2(goal[1],goal[0])-atan2(w[1],w[0]));z=(z+180)%360-180
 foot=(P@mat([x,0,z])@mat([bend,0,0])).T@yaw@pitch
 return {t:(x,0,z),k:(bend,0,0),f:tuple(euler(foot)),b:(heel,0,0),'Toes_'+side:(toe,0,0)},miss
LEG=('Thigh_','Shin_','Foot_','Ball_','Toes_')
def lifted(p,side):return 'Thigh_'+side in p
def solve(p):
 q={k:v for k,v in p.items() if k[0]!='#'}
 for s in 'LR':
  if not lifted(p,s):q|=leg(p,s)[0]
 return q

# --- timing
def back(a,c=1.9):return 1+(c+1)*(a-1)**3+c*(a-1)**2
EASE={'lin':lambda a:a,'io':lambda a:a*a*(3-2*a),'in':lambda a:a**2.4,'out':lambda a:1-(1-a)**2.8,'snap':back,'hard':lambda a:back(a,3)}
RIGID=('*','#','@Bolt','@Bowstring','@Arrow','Latch','Prod','Bolt','Arrow')
library={};strained=[]
# Gameplay reads these clip times. They always keep an exact key.
events={'shoot':[.1],'shoot_quick':[.25],'shoot_upper':[.1],'rapid_shot_upper':[.15,.4,.65],'multi_shot':[.54,.85,1.16],'charged_shot':[1.97],
 'arrow_rain':[1.14,1.48,1.82,2.16,2.5],'bolt_storm_loop':[0,.15],'harpoon_shot':[.65],'harpoon_yank':[.32,.55],'deadeye_fire':[.05],'deadeye_point':[.35],
 'melee_punch':[.31],'crossbow_bash':[.45],'kick':[.36],'leap_backward':[.24],'reload':[.88,1.31],'reload_fast':[.5,.75],'reload_upper':[.5,.75],'death_explode':[.58]}
def clip(name,seconds,mode,frames,step=True):
 """Frames are (time, pose[, ease]). The ease shapes the approach to that key.
 Without one the channel flows through its keys on a monotone curve (no stop, no ringing)."""
 assert name not in library
 frames=[(f[0],f[1],f[2] if len(f)>2 else None) for f in frames]
 T=np.array([f[0] for f in frames],float);P=[f[1] for f in frames];S=[solve(p) for p in P]
 assert T[0]==0 and T[-1]==seconds and (np.diff(T)>0).all(),(name,T)
 legs={n+s for n in LEG for s in 'LR'}
 keys=sorted(set().union(*P,*S))
 data={k:np.array([A((S if k in legs else P)[i],k) for i in range(len(T))]) for k in keys}
 smooth={k:PchipInterpolator(T,v) for k,v in data.items()} if len(T)>2 else {}
 grid=sorted(set(T.round(4))|set(events.get(name,[]))|{round(i/40,4) for i in range(1,int(seconds*40-1e-6)+1)})
 # Two-frame snaps move the hips several units: sample them densely so planted feet hold.
 fast=[round(a+(b-a)*j/4,4) for a,b in zip(T,T[1:]) if b-a<=.08 for j in (1,2,3)]
 grid=[t for i,t in enumerate(grid) if t in T.round(4) or t in events.get(name,[]) or min(abs(T-t))>.006]
 grid=sorted({t for t in grid if t in T.round(4) or t in events.get(name,[]) or min((abs(t-u) for u in fast),default=1)>.004}|set(fast))
 rows={k:[] for k in keys}
 for t in grid:
  i=min(int(np.searchsorted(T.round(4),t,'right'))-1,len(T)-2)
  a=min(1,(t-T[i])/(T[i+1]-T[i]));e=frames[i+1][2]
  now={}
  for k in keys:
   u,v=data[k][i],data[k][i+1]
   if a<=0 or a>=1:now[k]=v if a>=1 else u;continue
   if (u==v).all():now[k]=u
   elif e:
    f=EASE[e](a)
    if k.startswith(RIGID):f=min(1,max(0,f))
    now[k]=u+(v-u)*f
   elif k[0]=='*' or not smooth:now[k]=u+(v-u)*a
   else:now[k]=smooth[k](t)
  for s in 'LR':
   if lifted(P[i],s) or lifted(P[i+1],s):continue
   h='#'+s;u,v=A(P[i],h),A(P[i+1],h)
   gap=hypot(v[0]-u[0],v[2]-u[2])
   if step and gap>.6 and u[1]==v[1]==0 and 0<a<1:
    # Feet that relocate take a real step. Slow changes lead with one foot.
    w=a
    if T[i+1]-T[i]>.3:w=min(1,max(0,(a if s=='L' else a-.42)/.58))
    w=w*w*(3-2*w)
    now[h]=u+(v-u)*w;now[h][1]+=min(3.2,.5+.32*gap)*sin(pi*w)
   sol,miss=leg(now,s)
   if miss>.06:strained.append((name,t,s,round(miss,2)))
   for k,x in sol.items():now[k]=np.array(x)
  for k in keys:rows[k].append(now[k])
 keep=set(np.round(events.get(name,[]),4))
 tracks={}
 for k in keys:
  if k[0]=='#':continue
  pts=[(t,tuple(map(value,v))) for t,v in zip(grid,rows[k])]
  if mode=='loop':
   if k in legs:assert np.allclose(pts[0][1],pts[-1][1],atol=.001),(name,k,pts[0],pts[-1])
   else:assert np.allclose(pts[0][1],pts[-1][1],atol=1e-4),(name,k,pts[0],pts[-1])
   pts[-1]=(seconds,pts[0][1])
  tol=.0005 if k[0]=='*' else .02 if k[0]=='@' else .16
  def simplify(a,b):
   if b<=a+1:return [pts[a]]
   t0,v0=pts[a];t1,v1=pts[b];v0=np.array(v0);d=np.subtract(v1,v0)
   dist,j=max((max(abs(v0+d*((pts[i][0]-t0)/(t1-t0))-pts[i][1])),i) for i in range(a+1,b))
   return [pts[a]] if dist<=tol else simplify(a,j)+simplify(j,b)
  cuts=[0]+[i for i,(t,_) in enumerate(pts) if t in keep and 0<i<len(pts)-1]+[len(pts)-1]
  pts=sum((simplify(a,b) for a,b in zip(cuts,cuts[1:])),[])+[pts[-1]]
  if all(np.allclose(v,default(k),atol=1e-5) for t,v in pts):continue
  if all(v==pts[0][1] for t,v in pts):pts=pts[:1]
  tracks[k]=pts
 library[name]=(seconds,mode,tracks)
def act(name,seconds,*frames,mode='once'):clip(name,seconds,mode,list(frames))
def wave(name,seconds,fun,n=None):
 """Loop sampled from a function of phase (0 to 2 pi)."""
 n=n or max(12,round(seconds*30))
 poses=[(round(seconds*i/n,4),fun(2*pi*i/n),'lin') for i in range(n)]
 clip(name,seconds,'loop',poses+[(seconds,poses[0][1],'lin')],step=False)

# --- body parts
def grip(f):
 p={'Thumb_L':(4*f,10*f,-21*f),'ThumbTip_L':(0,0,30*f)}
 for i,d in enumerate(['Index','Middle','Outer']):
  p[d+'_L']=(0,(i-1)*f*3,(31+i*6)*f)
  p[d+'Mid_L']=(0,0,27*f);p[d+'Tip_L']=(0,0,20*f)
 return p
def face(jaw,p=0,y=0,z=0):return dict(Mandible=-jaw,Skull=(p,y,z),Neck=(p*.35,y*.25,0),Crest=-p*.18)
def right(a,e,s=0,y=0,w=0):
 return dict(UpperArm_R=(a,y,s),Forearm_R=e,Armor_R=(-a*.62,-y*.42,-s*.5),Hand_R=w,Skirt_R=(a*.09,0,-s*.16))
def left(a,e,s=0,y=0,w=0):
 return dict(UpperArm_L=(a,y,s),Forearm_L=e,Armor_L=(-a*.58,-y*.42,-s*.43),Hand_L=w,Skirt_L=(a*.09,0,-s*.15))
def torso(p,y=0,z=0):
 return dict(Spine=(p*.32,y*.15,z*.3),Lumbar=(p*.26,y*.28,z*.3),Chest=(p*.42,y*.57,z*.4))
def ribs(a):
 return {f'Rib_{s}{i}':(a*(5-i)*.32,sg*a*(i+1)*.36,sg*1.45*a) for s,sg in [('R',1),('L',-1)] for i in range(1,5)}
def limbs(**k):
 """Airborne legs, e.g. limbs(L=(thigh, shin, foot), R=(...))."""
 p={}
 for s,(t,b,f) in k.items():
  assert b<=0,'knees only bend backward'
  p|={'Thigh_'+s:V(t),'Shin_'+s:b,'Foot_'+s:f}
 return p
# Stances: left foot leads, right foot braces under the crossbow.
NEUTRAL={'#L':(0,)*6,'#R':(0,)*6}
SPLIT={'#L':(-1.8,0,-5.2,0,7,0),'#R':(2,0,5.2,10,-17,0)}
WIDE={'#L':(-3.6,0,-1.2,0,12,0),'#R':(3.6,0,1.2,0,-12,0)}
BRACED={'#L':(-2.6,0,-7,0,8,0),'#R':(2.6,0,6.6,8,-20,0)}
def low(h,x=0,z=0,rot=(0,0,0),feet=NEUTRAL):
 """Set the pelvis (drop, side, back and hip pitch/yaw/roll) over planted feet."""
 return shift('Pelvis',x,-h,z)|{'Pelvis':tuple(rot)}|feet
def body(h=0,x=0,z=0,rot=(0,0,0)):return shift('Pelvis',x,-h,z)|{'Pelvis':tuple(rot)}
def grounded(p):return {k:v for k,v in p.items() if not k.startswith(LEG)}

# --- crossbow
TIP=np.array([-9.73,5.93])
def string(release,strain=0):
 """1 = loosed, 0 = cocked. Limbs whip forward 12 degrees; strain draws them further back.
 The cord ends follow the limb tips."""
 a=12*release-strain;c,s=cos(radians(a)),sin(radians(a))
 dx,dy=TIP[0]*c-TIP[1]*s-TIP[0],TIP[0]*s+TIP[1]*c-TIP[1]
 span=25.33333-14.26667
 nock=-9.45*release+dy*(release if release>0 else 0)+strain*.22
 return shift('Bowstring',0,nock,.62*release)|size('Bowstring',1-dx/12.6,(span+nock-dy)/span,1)|dict(Latch=-18*release,Prod_L=(0,0,a),Prod_R=(0,0,-a))
def ammo(visible,travel=0):return size('Bolt',1 if visible else 0)|shift('Bolt',0,-travel,0)
def align(p,rise=0):
 """Level the rail straight ahead (or `rise` degrees up)."""
 want=np.array([0,sin(radians(rise)),-cos(radians(rise))])
 a,b=least_squares(lambda x:barrel(p|{'Crossbow':(x[0],0,x[1])})-want,[0,0]).x
 return p|dict(Crossbow=(a,0,b))
def hold(p,y,f,rise=0,elbow=48,bounds=(25,75)):
 """Two-handed grip. Draws the crossbow inward until the left hand reaches the stock
 at height `y` with a natural elbow, while the rail stays on line."""
 want=np.array([0,sin(radians(rise)),-cos(radians(rise))])
 ra,re=A(p,'UpperArm_R'),A(p,'Forearm_R')[0];w=A(p,'Hand_R')[0]
 init=np.array([*ra,re,0,0,52,-18,8,elbow,0,-1.5])
 scale=np.array([.02,.012,.02,.02,.004,.004,.012,.01,.014,.03,.02,.12])
 def pose(x):
  q=p|right(x[0],x[3],x[2],x[1],w)|left(x[6],x[9],x[8],x[7])|dict(Crossbow=(x[4],0,x[5]),Twist_L=(0,x[10],0))
  return q|shift('Shoulder_L',0,0,x[11])
 def err(x):
  q=pose(x);return np.r_[(palm(q)-point(q,'Crossbow',(-3,y,-3)))*1.5,(barrel(q)-want)*30,(x-init)*scale]
 lo=[-20,-25,-40,0,-75,-75,-15,-80,-40,bounds[0],-45,-3.2];hi=[115,65,35,95,75,75,120,60,50,bounds[1],45,0]
 r=least_squares(err,np.clip(init,np.array(lo)+.01,np.array(hi)-.01),bounds=(lo,hi))
 q=pose(r.x);gap=np.linalg.norm(palm(q)-point(q,'Crossbow',(-3,y,-3)))
 if gap>1.2 or VERBOSE:print('hold gap',gap.round(2),'elbow',r.x[9].round(1),'x',r.x.round(0))
 return q|grip(f)
VERBOSE='-v' in sys.argv
def recoil(p,k=1,hips=1):
 """Kick through the whole chain: hips, spine, shoulder, muzzle and a flared off hand."""
 j=k*hips
 return plus(p,body(1.1*j,0,2.7*j,(3*j,-4*j,1.2*j)),torso(9*k,-9*k,-2.5*k),right(11*k,8*k,3*k,0,5*k),left(-15*k,14*k,-17*k),
  dict(Shoulder_R=(4*k,0,2*k),Skull=(-7*k,5*k,2*k),Mandible=-13*k,QuiverMount=(-7*k,0,2*k)),shift('Shoulder_R',0,.35*k,2*k))
def release(base,t,k,hips=1,again=False,settle=.12):
 """Anticipate, loose exactly at t on the aligned pose, slam back in two frames, overshoot and settle."""
 r=lambda x:round(x,4)
 return [(r(t-.045),recoil(base,-.16*k,hips)),(r(t-.012),base|string(.3)|ammo(True,3)),(t,base|string(.85)|ammo(False),'lin'),
  (r(t+.04),recoil(base,k,hips)|string(1.1)|ammo(False),'out'),(r(t+.075),recoil(base,k*.8,hips)|string(.93)|ammo(False)),
  (r(t+settle),recoil(base,k*.3,hips)|string(1)|ammo(False))]

# --- shared poses
ready=low(4.3,0,.4,(-3,-9,0),SPLIT)|torso(-12,16,1)|face(8,9,-6)|right(22,12,10,4,2)|left(13,36,-17,-6)|grip(.35)
aim=align(low(4.8,0,.9,(0,-9,0),SPLIT)|torso(-8,22,0)|right(47,11,4,0,-3)|left(34,40,-17,-16,6)|face(4,4,-12)|grip(.57)|dict(Shoulder_R=(6,0,3),Shoulder_L=(3,0,-3),Twist_L=(0,14,0)))
empty=ready|string(1)|ammo(False)
# The free hand reaches over the shoulder; the third quiver arrow is drawn and handed off to the rail.
fetching=low(5,.6,1,(2,-14,-2),SPLIT)|torso(-7,-9,-8)|right(19,10,14,8,7)|left(134,99,-18,21,10)|face(8,6,21)|grip(.7)
load=low(5.8,.3,.2,(-4,-7,0),SPLIT)|torso(-15,8,-3)|right(21,22,1,24,-2)|left(48,43,7,-34,-14)|face(4,-14,0)|grip(.8)
def fetch(p,blend,draw,tilt):
 p=p|string(1)|ammo(False)|{'Arrow_3':tilt}
 return place(p,'Arrow_3',(point(p,'Arrow_3')+[0,draw,0])*(1-blend)+palm(p)*blend)
def seat(p,f):
 p=p|size('Arrow_3',0)|string(1-f)|ammo(True)|dict(Bolt=(0,0,-30*(1-f)))
 return place(p,'Bolt',point(p,'Bolt')*f+palm(p)*(1-f))
pulled=fetching|left(134,52,-20,8,0)|torso(-2,0,-4)|body(4.2,.6,1.4,(3,-16,-2))
handoff=load|left(80,36,-6,-25,0)
def crouch(feet=NEUTRAL,h=9):
 return low(h,0,1.6,(-9,0,0),feet)|torso(-31,5,3)|face(14,20,-7)|right(6,58,26)|left(-14,38,-26)|grip(.5)
hurt=low(2.8,.8,2.6,(8,-10,3))|torso(21,-22,9)|face(24,16,15,-14)|right(-20,14,26)|left(-24,40,-38)|dict(QuiverMount=(-6,0,5))
hurtS=hurt|SPLIT|body(5,.8,3.2,(8,-19,3))
stunned=low(7,.8,1.2,(-7,-12,5),SPLIT)|torso(-29,-10,9)|face(26,-15,9,17)|right(38,34,24)|left(20,9,-20)|dict(QuiverMount=(4,0,-4))
air=body(0,0,0,(4,0,0))|torso(4)|right(34,12,34)|left(4,34,-50)|limbs(L=(66,-108,4),R=(57,-98,-2))|face(9,-6)|dict(QuiverMount=-6)
fall=body(0,0,0,(-3,0,0))|torso(-7)|right(24,9,52)|left(12,14,-66)|limbs(L=(30,-34,-4),R=(12,-26,-10))|face(20,-15)|dict(QuiverMount=3)

# --- export
def flip(x):return x[1:] if x[0]=='-' else '-('+x+')'
def encode(ch,v):
 sign=[-1,-1,1] if ch=='rotation' else [-1,1,1] if ch=='position' else [1,1,1]
 return [(flip(x) if s<0 else x) if isinstance(x,str) else value(x*s) for x,s in zip(v,sign)]
def build():
 """Turn the library into Blockbench animations and a Bedrock pack."""
 animations=[];pack={}
 for n,(seconds,mode,tracks) in library.items():
  name=prefix+n
  data=dict(name=name,uuid=uid(n),loop=mode,length=seconds,snapping=100,animators={})
  entry={'animation_length':seconds,'bones':{}}
  if mode!='once':entry['loop']=True if mode=='loop' else 'hold_on_last_frame'
  for k,pts in tracks.items():
   bone=k.lstrip('@*');g=G[bone];ch={'@':'position','*':'scale'}.get(k[0],'rotation')
   animator=data['animators'].setdefault(g['uuid'],dict(name=bone,type='bone',keyframes=[]))
   chan={}
   for t,v in pts:
    t=float(t)
    animator['keyframes'].append(dict(uuid=uid(n+k+str(t)),channel=ch,time=t,interpolation='linear',data_points=[dict(zip('xyz',map(str,v)))]))
    chan[str(t)]=encode(ch,v)
   entry['bones'].setdefault(bone,{})[ch]=list(chan.values())[0] if len(chan)==1 else chan
  animations.append(data);pack[name]=entry
 print(len(animations),'clips',sum(len(a['keyframes']) for c in animations for a in c['animators'].values()),'keys')
 if strained:print('LEG OVERREACH',sorted({(n,s) for n,t,s,m in strained}),max(strained,key=lambda x:x[3]))
 return animations,pack
def save(expected,write=None):
 """Append this script's clips after the `expected` ones already in the project."""
 animations,pack=build()
 assert all(a['name'].startswith(prefix) for a in model['animations'])
 old=[a for a in model['animations'] if a['name'] not in pack] if expected else []
 assert len(old)==expected,len(old)
 export=json.loads(out.read_bytes()) if expected else dict(format_version='1.8.0',animations={})
 model['animations']=old+animations
 export['animations'].update(pack)
 if write is None:write=SAVE
 if write:
  out.write_text(json.dumps(export,indent=1,allow_nan=False))
  file.write_text(json.dumps(model,allow_nan=False))
 return export
