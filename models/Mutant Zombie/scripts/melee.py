"""Adds only the 'attack_cleave' and 'attack_uppercut' melee animations (impact at 0.50 s, like 'attack').
Leaves everything else untouched.
Conventions as actions.py: -X tips upright bones forward, +X swings hanging limbs forward,
+Y turns the right shoulder forward, +Z*side flares a limb outward (right=+1, left=-1)."""
from pathlib import Path
import json,uuid,math,hashlib
from math import atan2,hypot,acos,degrees,pi
p=Path(__file__).resolve().parents[1]/'Mutant Zombie.bbmodel'
m=json.loads(p.read_text())
G={g['name']:g for g in m['groups']}
NEW=('attack_cleave','attack_uppercut')
digest=lambda: hashlib.sha256(json.dumps([m['elements'],m['groups'],m['outliner'],m['textures'],
    [a for a in m['animations'] if a['name'] not in NEW]],sort_keys=True).encode()).hexdigest()
before=digest()
FPS=20;N=20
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
def new(name):
    a=dict(name=name,loop='once',override=False,length=N/FPS,snapping=FPS,
           uuid=str(uuid.uuid5(uuid.NAMESPACE_DNS,'mutant-zombie.'+name)),animators={})
    m['animations']=[x for x in m['animations'] if x['name']!=name]+[a]
    def key(bone,f,v,ch='rotation'):
        ks=a['animators'].setdefault(G[bone]['uuid'],dict(name=bone,type='bone',keyframes=[]))['keyframes']
        ks.append(dict(channel=ch,time=round(f/FPS,4),uuid=str(uuid.uuid4()),interpolation='linear',
                       data_points=[dict(zip('xyz',[str(round(float(c),4)) for c in v]))]))
    return a,key
def body(key,f,hy,hyaw,cx,cyaw,hx):
    key('Hips',f,[0,hy,0],'position');key('Hips',f,[0,hyaw,0])
    key('Leg balance',f,[0,-hyaw,0])                 # feet stay planted while the hips turn
    th,sh,an=ik(hy)
    for side in ('Right ','Left '):
        key(side+'thigh',f,[th,0,0]);key(side+'shin',f,[sh,0,0]);key(side+'ankle',f,[an,0,0])
    key('Chest',f,[cx,cyaw,0])
    key('Head',f,[hx,-.75*(cyaw+hyaw),0])           # eyes stay on the target
def recoil(key,f,rec):
    key('Spinal growth',f,[-rec,0,0]);key('Central crystal',f,[rec,0,0])
    for side,s in (('Right ',1),('Left ',-1)):
        key(side+'crown',f,[rec,0,s*.6*rec]);key(side+'spines',f,[.8*rec,0,s*.8*rec])
# Twist sign: +Y turns the torso left (right shoulder forward), -Y turns it right.
# frames: 7 = 0.35 s windup peak, 10 = 0.50 s impact, 13 = 0.65 s follow-through end, 20 = neutral

# ---------- attack_cleave: right-arm horizontal haymaker ----------
a,key=new('attack_cleave')
for f in range(N+1):
    body(key,f,
         hy=tl([(0,0),(7,-2.4),(10,-3.6,'in'),(13,-3.2),(20,0)],f),
         hyaw=tl([(0,0),(7,-12),(10,12,'in'),(13,16),(20,0)],f),
         cx=tl([(0,0),(7,8),(10,-18,'in'),(13,-20),(20,0)],f),
         cyaw=tl([(0,0),(7,-33),(10,28,'in'),(13,36),(20,0)],f),       # total body turn ~-45 then ~+40
         hx=tl([(0,0),(7,-4),(10,8,'in'),(13,9),(20,0)],f))
    key('Right shoulder',f,[tl([(0,0),(7,-18),(10,85,'in'),(13,72,'out'),(20,0)],f),0,
                            tl([(0,0),(7,72),(10,-18,'in'),(13,-46,'out'),(20,0)],f)])
    key('Right elbow',f,[tl([(0,0),(7,32),(10,8,'in'),(13,22),(20,0)],f),0,0])
    key('Right wrist',f,[tl([(0,0),(7,-12),(10,-6,'in'),(13,10),(20,0)],f),0,0])
    for i in (1,2,3):key(f'Right finger {i}',f,[tl([(0,0),(6,-14),(10,-16,'lin'),(13,-6),(18,0)],f-(i-1)*.4),0,0])
    key('Left shoulder',f,[tl([(0,0),(7,45),(10,-28,'in'),(13,-32),(20,0)],f),0,
                           -tl([(0,0),(7,-16),(10,20,'in'),(13,22),(20,0)],f)])
    key('Left elbow',f,[tl([(0,0),(7,24),(10,10,'in'),(20,0)],f),0,0])
    for i in (1,2,3):key(f'Left finger {i}',f,[tl([(0,0),(7,9),(14,9,'lin'),(19,0)],f),0,0])
    recoil(key,f,tl([(0,0),(10,0),(11,7,'lin'),(13,-3.5),(15,1.5),(18,0)],f))

# ---------- attack_uppercut: left-arm rising launcher ----------
a,key=new('attack_uppercut')
for f in range(N+1):
    body(key,f,
         hy=tl([(0,0),(7,-4,'out'),(10,1.5,'in'),(13,1.3,'lin'),(16,-1.5,'in'),(20,0)],f),
         hyaw=tl([(0,0),(7,10),(10,-8,'in'),(13,-8,'lin'),(20,0)],f),
         cx=tl([(0,0),(7,-26,'out'),(10,6,'in'),(13,5,'lin'),(16,-5),(20,0)],f),
         cyaw=tl([(0,0),(7,25),(10,-17,'in'),(13,-17,'lin'),(20,0)],f),   # total ~+35 (left) then ~-25 (right)
         hx=tl([(0,0),(7,20,'out'),(10,16,'in'),(13,18,'lin'),(16,0),(20,0)],f))
    key('Left shoulder',f,[tl([(0,0),(7,52,'out'),(10,172,'in'),(13,168,'lin'),(16,90),(20,0)],f),0,
                           -tl([(0,0),(7,-10),(10,-14,'in'),(13,-12,'lin'),(20,0)],f)])
    key('Left elbow',f,[tl([(0,0),(7,4),(10,14,'in'),(13,16,'lin'),(20,0)],f),0,0])
    key('Left wrist',f,[tl([(0,0),(7,-10),(10,-18,'in'),(13,-14,'lin'),(20,0)],f),0,0])
    for i in (1,2,3):   # clenched fist that tears open at the apex
        key(f'Left finger {i}',f,[tl([(0,0),(4,9),(9,9,'lin'),(11,-15,'out'),(13,-13,'lin'),(18,0)],f-(i-1)*.4),0,0])
    key('Right shoulder',f,[tl([(0,0),(7,-30,'out'),(10,18,'in'),(13,16,'lin'),(20,0)],f),0,
                            tl([(0,0),(7,16),(10,10,'in'),(20,0)],f)])
    key('Right elbow',f,[tl([(0,0),(7,18),(10,26,'in'),(20,0)],f),0,0])
    for i in (1,2,3):key(f'Right finger {i}',f,[tl([(0,0),(7,9),(13,9,'lin'),(18,0)],f),0,0])
    shudder=tl([(0,0),(10,0),(10.5,1,'lin'),(13,1,'lin'),(16,0)],f)*math.sin(f*2.6)*5
    recoil(key,f,shudder+tl([(0,0),(15,0),(16,4,'lin'),(18,-1.5),(20,0)],f))

for a in [x for x in m['animations'] if x['name'] in NEW]:
    for an in a['animators'].values():
        for ch in {k['channel'] for k in an['keyframes']}:
            ks=[k for k in an['keyframes'] if k['channel']==ch]
            assert len(ks)==N+1
            for k in (ks[0],ks[-1]):assert all(abs(float(v))<1e-6 for v in k['data_points'][0].values()),(a['name'],an['name'],ch)
assert digest()==before
ORDER=['idle','walk','run','attack','attack_cleave','attack_uppercut','throw','teleport','roar','hurt','look_at_target','spawn','death']
m['animations'].sort(key=lambda x:ORDER.index(x['name']))
p.write_text(json.dumps(m,separators=(',',':')))
print('ok',[x['name'] for x in m['animations']])
