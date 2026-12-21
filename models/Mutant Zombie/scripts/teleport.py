"""Adds only the 'teleport' animation (crouch, implode, vanish, re-emerge; teleport happens at 0.55 s while invisible).
Leaves everything else untouched.
Conventions as actions.py: -X tips upright bones forward, +X swings hanging limbs forward,
+Y turns the right shoulder forward, +Z*side flares a limb outward (right=+1, left=-1)."""
from pathlib import Path
import json,uuid,math,hashlib
from math import atan2,hypot,acos,degrees,pi
p=Path(__file__).resolve().parents[1]/'Mutant Zombie.bbmodel'
m=json.loads(p.read_text())
G={g['name']:g for g in m['groups']}
digest=lambda: hashlib.sha256(json.dumps([m['elements'],m['groups'],m['outliner'],m['textures'],
    [a for a in m['animations'] if a['name']!='teleport']],sort_keys=True).encode()).hexdigest()
before=digest()
FPS=20;N=24
EASE={'io':lambda u:.5-.5*math.cos(pi*u),'in':lambda u:u*u,'out':lambda u:1-(1-u)**2,'lin':lambda u:u}
def tl(keys,f):
    keys=[(k[0],k[1],k[2] if len(k)>2 else 'io') for k in keys]
    if f<=keys[0][0]:return keys[0][1]
    for (a,va,_),(b,vb,e) in zip(keys,keys[1:]):
        if a<=f<=b:return va+(vb-va)*EASE[e]((f-a)/(b-a))
    return keys[-1][1]
A,B=hypot(9,5.5),hypot(10,4.5)
def ik(y):
    dy,dz=19+y,1;d=hypot(dy,dz);ang=atan2(dz,dy)
    th=degrees(ang+acos((d*d+A*A-B*B)/(2*d*A))-atan2(5.5,9))
    sh=degrees(ang-acos((d*d+B*B-A*A)/(2*d*B))+atan2(4.5,10))
    return th,sh-th,-sh
a=dict(name='teleport',loop='once',override=False,length=N/FPS,snapping=FPS,
       uuid=str(uuid.uuid5(uuid.NAMESPACE_DNS,'mutant-zombie.teleport')),animators={})
m['animations']=[x for x in m['animations'] if x['name']!='teleport']+[a]
def key(bone,f,v,ch='rotation'):
    ks=a['animators'].setdefault(G[bone]['uuid'],dict(name=bone,type='bone',keyframes=[]))['keyframes']
    ks.append(dict(channel=ch,time=round(f/FPS,4),uuid=str(uuid.uuid4()),interpolation='linear',
                   data_points=[dict(zip('xyz',[str(round(float(c),4)) for c in v]))]))
# frames: 7 crouch (0.35), 10 gone (0.50), 10-12 hold invisible (0.55 teleport), 16 overshoot (0.80), 17 full size (0.85), 24 neutral
S=[(0,1),(7,1,'lin'),(10,.01,'in'),(12,.01,'lin'),(16,1.06,'out'),(17,1),(24,1,'lin')]
for f in range(N+1):
    s=tl(S,f)
    crouch=tl([(0,0),(7,-7,'out'),(10,-9,'in'),(12,-8,'lin'),(16,1),(19,-.6),(24,0)],f)
    sink=-20*(1-s)                                # collapse down into the rift, rise back out of it
    hyaw=tl([(0,0),(7,6),(10,70,'in'),(11,70,'lin'),(12,-45,'lin'),(16,4,'out'),(24,0)],f)
    key('Hips',f,[0,crouch+sink,0],'position');key('Hips',f,[0,hyaw,0]);key('Hips',f,[s,s,s],'scale')
    key('Leg balance',f,[0,-.3*hyaw,0])
    th,sh,an=ik(min(crouch,0))
    for side in ('Right ','Left '):
        key(side+'thigh',f,[th,0,0]);key(side+'shin',f,[sh,0,0]);key(side+'ankle',f,[an,0,0])
    cx=tl([(0,0),(7,-28,'out'),(10,-34,'in'),(12,-20,'lin'),(16,6,'out'),(19,-2),(24,0)],f)
    key('Chest',f,[cx,tl([(0,0),(7,0),(10,15,'in'),(12,-12,'lin'),(16,0,'out'),(24,0)],f),0])
    # head ducks with the hunch but keeps its eyes forward, then snaps forward on the ambush
    key('Head',f,[tl([(0,0),(7,17,'out'),(10,20),(12,12,'lin'),(14,-10,'out'),(17,3),(24,0)],f),0,0])
    for side,sd in (('Right ',1),('Left ',-1)):
        key(side+'shoulder',f,[tl([(0,0),(7,18,'out'),(10,22,'in'),(12,30,'lin'),(16,55,'out'),(19,40),(24,0)],f),0,
                               sd*tl([(0,0),(7,-50,'out'),(10,-56,'in'),(12,-10,'lin'),(16,55,'out'),(19,40),(24,0)],f)])
        key(side+'elbow',f,[tl([(0,0),(7,100,'out'),(10,108,'in'),(12,40,'lin'),(16,20,'out'),(24,0)],f),0,
                            sd*tl([(0,0),(7,38,'out'),(10,44,'in'),(12,0,'lin'),(24,0)],f)])
        key(side+'wrist',f,[tl([(0,0),(7,10),(10,12),(12,0,'lin'),(16,-12,'out'),(24,0)],f),0,0])
        for i in (1,2,3):key(f'{side}finger {i}',f,[tl([(0,0),(5,9),(10,9,'lin'),(12,0,'lin'),(15,-12,'out'),(19,-10),(23,0)],f),0,0])
        rec=tl([(0,0),(16,0),(17,7,'lin'),(19,-3),(21,1.5),(23,0)],f)
        key(side+'crown',f,[rec,0,sd*.6*rec]);key(side+'spines',f,[.8*rec,0,sd*.8*rec])
    key('Spinal growth',f,[-rec,0,0]);key('Central crystal',f,[rec,0,0])
for an in a['animators'].values():
    for ch in {k['channel'] for k in an['keyframes']}:
        ks=[k for k in an['keyframes'] if k['channel']==ch]
        assert len(ks)==N+1
        rest=1 if ch=='scale' else 0
        for k in (ks[0],ks[-1]):assert all(abs(float(v)-rest)<1e-6 for v in k['data_points'][0].values()),(an['name'],ch)
hs=[k for k in a['animators'][G['Hips']['uuid']]['keyframes'] if k['channel']=='scale']
assert all(float(k['data_points'][0]['x'])==.01 for k in hs if .5<=k['time']<=.6)
assert digest()==before
ORDER=['idle','walk','run','attack','throw','teleport','roar','hurt','look_at_target','spawn','death']
m['animations'].sort(key=lambda x:ORDER.index(x['name']))
p.write_text(json.dumps(m,separators=(',',':')))
print('ok',[x['name'] for x in m['animations']])
print('hips scale',[(k['time'],k['data_points'][0]['x']) for k in hs])
