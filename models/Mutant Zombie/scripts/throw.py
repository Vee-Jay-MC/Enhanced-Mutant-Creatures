"""Adds only the 'throw' animation (crystal hurl, projectile spawns at 0.60 s). Leaves everything else untouched.
Conventions as actions.py: -X tips upright bones forward, +X swings hanging limbs forward,
+Y turns the right shoulder forward, +Z*side flares a limb outward (right=+1, left=-1)."""
from pathlib import Path
import json,uuid,math,hashlib
from math import atan2,hypot,acos,degrees,pi
p=Path(__file__).resolve().parents[1]/'Mutant Zombie.bbmodel'
m=json.loads(p.read_text())
G={g['name']:g for g in m['groups']}
digest=lambda: hashlib.sha256(json.dumps([m['elements'],m['groups'],m['outliner'],m['textures'],
    [a for a in m['animations'] if a['name']!='throw']],sort_keys=True).encode()).hexdigest()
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
a=dict(name='throw',loop='once',override=False,length=N/FPS,snapping=FPS,
       uuid=str(uuid.uuid5(uuid.NAMESPACE_DNS,'mutant-zombie.throw')),animators={})
m['animations']=[x for x in m['animations'] if x['name']!='throw']+[a]
def key(bone,f,v,ch='rotation'):
    ks=a['animators'].setdefault(G[bone]['uuid'],dict(name=bone,type='bone',keyframes=[]))['keyframes']
    ks.append(dict(channel=ch,time=round(f/FPS,4),uuid=str(uuid.uuid4()),interpolation='linear',
                   data_points=[dict(zip('xyz',[str(round(float(c),4)) for c in v]))]))
# frames: 10 windup peak, 11 coiled (0.55), 12 release (0.60), 14 follow-through, 24 neutral
for f in range(N+1):
    hy=tl([(0,0),(10,-2.6),(11,-2.8,'lin'),(12,-3.6,'in'),(14,-3.4),(24,0)],f)
    hyaw=tl([(0,0),(10,-9),(11,-10,'lin'),(12,10,'in'),(14,12),(24,0)],f)
    key('Hips',f,[0,hy,0],'position');key('Hips',f,[0,hyaw,0])
    key('Leg balance',f,[0,-hyaw,0])                     # feet stay planted while the hips turn
    th,sh,an=ik(hy)
    for side in ('Right ','Left '):
        key(side+'thigh',f,[th,0,0]);key(side+'shin',f,[sh,0,0]);key(side+'ankle',f,[an,0,0])
    cyaw=tl([(0,0),(10,-24),(11,-27,'lin'),(12,26,'in'),(14,32),(24,0)],f)
    key('Chest',f,[tl([(0,0),(10,9),(11,10,'lin'),(12,-22,'in'),(14,-27),(24,0)],f),cyaw,
                   tl([(0,0),(10,-4),(12,5,'in'),(14,6),(24,0)],f)])
    # head stays locked on the target: cancel most of the body's turn
    key('Head',f,[tl([(0,0),(10,-4),(12,8,'in'),(14,10),(24,0)],f),-.85*(cyaw+hyaw),0])
    # right arm: heave the crystal back overhead, whip forward, carry across and down
    key('Right shoulder',f,[tl([(0,0),(10,168),(11,174,'lin'),(12,95,'in'),(14,40,'out'),(24,0)],f),0,
                            tl([(0,0),(10,16),(11,18,'lin'),(12,6,'in'),(14,-22,'out'),(24,0)],f)])
    key('Right elbow',f,[tl([(0,0),(10,52),(11,58,'lin'),(12,0,'in'),(14,6),(24,0)],f),0,0])
    key('Right wrist',f,[tl([(0,0),(10,24),(11,26,'lin'),(12,-14,'in'),(14,10),(24,0)],f),0,0])
    for i in (1,2,3):   # grip the crystal, fingers fly open on release
        key(f'Right finger {i}',f,[tl([(0,0),(5,9),(11,9,'lin'),(12,-14,'in'),(15,-10),(22,0)],f),0,0])
    # left arm: reaches forward to counterbalance, then pulls back as the body whips through
    key('Left shoulder',f,[tl([(0,0),(10,78),(11,80,'lin'),(12,8,'in'),(14,-14),(24,0)],f),0,
                           -tl([(0,0),(10,8),(12,24,'in'),(14,26),(24,0)],f)])
    key('Left elbow',f,[tl([(0,0),(10,12),(12,24,'in'),(24,0)],f),0,0])
    for i in (1,2,3):key(f'Left finger {i}',f,[tl([(0,0),(10,-10),(12,9,'in'),(15,9),(22,0)],f),0,0])
    rec=tl([(0,0),(12,0),(13,7,'lin'),(15,-3),(17,1.5),(20,0)],f)
    key('Spinal growth',f,[-rec,0,0]);key('Central crystal',f,[rec,0,0])
    for side,s in (('Right ',1),('Left ',-1)):
        key(side+'crown',f,[rec,0,s*.6*rec]);key(side+'spines',f,[.8*rec,0,s*.8*rec])
for an in a['animators'].values():
    for ch in {k['channel'] for k in an['keyframes']}:
        ks=[k for k in an['keyframes'] if k['channel']==ch]
        assert len(ks)==N+1
        for k in (ks[0],ks[-1]):assert all(abs(float(v))<1e-6 for v in k['data_points'][0].values()),(an['name'],ch)
assert digest()==before
ORDER=['idle','walk','run','attack','throw','roar','hurt','look_at_target','spawn','death']
m['animations'].sort(key=lambda x:ORDER.index(x['name']))
p.write_text(json.dumps(m,separators=(',',':')))
print('ok',[x['name'] for x in m['animations']])
