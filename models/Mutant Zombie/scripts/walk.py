from pathlib import Path
import json,uuid,math,sys
from math import atan2,hypot,acos,degrees
p=Path(__file__).resolve().parents[1]/'Mutant Zombie.bbmodel'
m=json.loads(p.read_text())
E=m['elements']
G={g['name']:g for g in m['groups']}
nodes={}
def index(n):
 nodes[n['uuid']]=n['children']
 for c in n['children']:
  if isinstance(c,dict):index(c)
index(m['outliner'][0])
def uid():return str(uuid.uuid4())
def group(name,parent,origin,items):
 if name in G:return
 ids={E[i]['uuid'] if isinstance(i,int) else G[i]['uuid'] for i in items}
 siblings=nodes[G[parent]['uuid']]
 kids=[c for c in siblings if (c if isinstance(c,str) else c['uuid']) in ids]
 assert len(kids)==len(ids)
 for c in kids:siblings.remove(c)
 u=uid()
 G[name]=dict(name=name,origin=origin,uuid=u,rotation=[0,0,0])
 m['groups'].append(G[name])
 nodes[u]=kids
 siblings.append(dict(uuid=u,children=kids))
group('Leg balance','Hips',[0,24,0],['Right thigh','Left thigh'])
sides=[('Right ',1,0),('Left ',-1,56)]
for side,s,off in sides:
 G[side+'shin']['origin']=[s*9.8,14,-5.5]
 group(side+'ankle',side+'shin',[s*10,4,-1],[153+off,154+off])
 group(side+'foot',side+'ankle',[s*10,4,-1],[153+off,154+off])
 group(side+'spines',side+'shoulder',[s*22,49,-5],range(158+off,170+off))
 group(side+'crown','Chest',[s*9,55,-10],range(134 if s>0 else 98,146 if s>0 else 110))
group('Central crystal','Chest',E[146]['origin'],range(146,150))
anim=dict(name='walk',loop='loop',override=False,length=1.2,snapping=20,uuid=str(uuid.uuid5(uuid.NAMESPACE_DNS,'mutant-zombie.walk')),animators={})
m['animations']=[a for a in m.get('animations',[]) if a['name']!='walk']+[anim]
def key(name,f,v,ch='rotation'):
 u=G[name]['uuid']
 ks=anim['animators'].setdefault(u,dict(name=name,type='bone',keyframes=[]))['keyframes']
 ks.append(dict(channel=ch,time=f/20,uuid=uid(),interpolation='linear',data_points=[dict(zip('xyz',[str(round(float(x),6)) for x in v]))]))
def curve(f,seq):return seq[f%len(seq)]
def mirror(f,seq):return curve(f,seq)*(1 if f%24<12 else -1)
def rot(name,f,x=0,y=0,z=0):key(name,f,[x,y,z])
def pos(name,f,x=0,y=0,z=0):key(name,f,[x,y,z],'position')
def swing(f):return mirror(f,[-.99,-1,-.96,-.84,-.64,-.36,-.04,.31,.58,.77,.88,.95])
def pitch(f):return curve(f,[-9,-10,-10.8,-11,-10.6,-9.5,-8,-6.9,-6,-6.3,-7,-8])
def drop(f):return curve(f,[0,-.57,-.99,-1.2,-1.13,-.89,-.53,-.11,.28,.23,.15,.08])
for f in range(25):
 t=f%24
 roll=mirror(t,[1,-.8,-2.5,-3.8,-4,-3.8,-3.5,-3,-2.5,-2,-1.6,-1.3])
 sway=mirror(t,[-.32,.07,.52,.94,1.2,1.34,1.4,1.34,1.22,1.08,.88,.65])
 y=drop(t)
 pos('Hips',f,sway,y,0)
 rot('Hips',f,z=roll)
 rot('Leg balance',f,z=-roll)
 pos('Leg balance',f,-sway*math.cos(math.radians(roll)),sway*math.sin(math.radians(roll)),0)
 rot('Chest',f,pitch(t),6*swing(t),-1.48*roll)
 rot('Head',f,6+1.25*(pitch(t-2)+8)-.65*(pitch(t)+8),-3*swing(t-2),.22*roll)
 pos('Head',f,0,.85*(drop(t-2)-y)+.44*drop(t-2),0)
 for side,s,off in sides:
  q=(t+(12 if s<0 else 0))%24
  stride=curve(q,[-6,-6,-6,-5.6,-4.5,-3.3,-2,-.65,.7,2,3.4,4.8,6,6,6,5.9,5.5,4.9,4,2.5,.7,-1.5,-3.6,-5.35])
  lift=curve(q,[0]*15+[.35,1.1,2.1,2.95,3.45,3.65,3.25,2.35,1.32])
  # Solve the two rigid links in the sagittal plane, then cancel shin pitch at the ankle.
  a,b=hypot(9,5.5),hypot(10,4.5)
  dy,dz=19+y-lift,1-stride
  d=hypot(dy,dz)
  assert abs(a-b)<d<a+b
  angle=atan2(dz,dy)
  thigh=degrees(angle+acos((d*d+a*a-b*b)/(2*d*a))-atan2(5.5,9))
  shin=degrees(angle-acos((d*d+b*b-a*a)/(2*d*b))+atan2(4.5,10))
  rot(side+'thigh',f,thigh)
  rot(side+'shin',f,shin-thigh)
  rot(side+'ankle',f,-shin)
  rot(side+'foot',f,0,-s*7)
  rot(side+'shoulder',f,5+17*swing(q),-s*3,s*(5+2*abs(swing(q))))
  rot(side+'elbow',f,1+17*swing(q-2)-15*swing(q),0,s*1.4)
  pos(side+'wrist',f,-.28*s,1.36,.58)
  # Seat the knee inside the torn trouser cuff without moving the planted ankle.
  seat=1.48-.14*lift
  pos(side+'shin',f,0,seat,.24)
  r=math.radians(thigh-shin)
  pos(side+'ankle',f,0,-seat*math.cos(r)+.24*math.sin(r),-seat*math.sin(r)-.24*math.cos(r))
  rot(side+'wrist',f,3*swing(q-3)-2*swing(q-2))
 # Recoil peaks two frames after contact, then settles in two smaller beats.
 recoil=curve(t,[0,.95,2.75,2.25,.6,-1.15,-.86,-.24,.4,.28,.12,0])
 rot('Spinal growth',f,-recoil,1.25*(swing(t-2)-swing(t)),.25*recoil)
 rot('Central crystal',f,.92*recoil,0,.26*recoil)
 for side,s,off in sides:
  rot(side+'crown',f,.83*recoil,.26*s*recoil,s*.53*recoil)
  rot(side+'spines',f,.7*recoil,0,s*.7*recoil)
for a in anim['animators'].values():
 for ch in set(k['channel'] for k in a['keyframes']):
  keys=[k for k in a['keyframes'] if k['channel']==ch]
  assert len(keys)==25 and keys[0]['data_points']==keys[-1]['data_points']
p.write_text(json.dumps(m,separators=(',',':')))
print(len(anim['animators']),len(E))

