"""Adds the gameplay animations: attack, run, roar, spawn, death, hurt, look_at_target.
Keyframe space (matches Bedrock): -X tips upright bones forward, +X swings hanging limbs forward,
+Z*side flares a limb outward (side: right=+1, left=-1)."""
from pathlib import Path
import json,uuid,math
from math import atan2,hypot,acos,degrees,sin,pi
p=Path(__file__).resolve().parents[1]/'Mutant Zombie.bbmodel'
m=json.loads(p.read_text())
G={g['name']:g for g in m['groups']}
FPS=20
SIDES=(('Right ',1),('Left ',-1))
EASE={'io':lambda u:.5-.5*math.cos(pi*u),'in':lambda u:u*u,'out':lambda u:1-(1-u)**2,'lin':lambda u:u}
def tl(keys,f):
    """keys: [(frame, value or vec, ease)] - ease shapes the segment arriving at that key."""
    keys=[(k[0],k[1],k[2] if len(k)>2 else 'io') for k in keys]
    if f<=keys[0][0]:return keys[0][1]
    for (a,va,_),(b,vb,e) in zip(keys,keys[1:]):
        if a<=f<=b:
            u=EASE[e]((f-a)/(b-a)) if b>a else 1
            if isinstance(va,(list,tuple)):return [x+(y-x)*u for x,y in zip(va,vb)]
            return va+(vb-va)*u
    return keys[-1][1]
A,B=hypot(9,5.5),hypot(10,4.5)
def ik(y,lift=0,stride=0):
    dy,dz=19+y-lift,1-stride;d=hypot(dy,dz)
    assert abs(A-B)<d<A+B,(y,lift,stride)
    ang=atan2(dz,dy)
    th=degrees(ang+acos((d*d+A*A-B*B)/(2*d*A))-atan2(5.5,9))
    sh=degrees(ang-acos((d*d+B*B-A*A)/(2*d*B))+atan2(4.5,10))
    return th,sh-th,-sh
def new(name,N,loop):
    a=dict(name=name,loop=loop,override=False,length=N/FPS,snapping=FPS,
           uuid=str(uuid.uuid5(uuid.NAMESPACE_DNS,'mutant-zombie.'+name)),animators={})
    m['animations']=[x for x in m['animations'] if x['name']!=name]+[a]
    def key(bone,f,v,ch='rotation'):
        ks=a['animators'].setdefault(G[bone]['uuid'],dict(name=bone,type='bone',keyframes=[]))['keyframes']
        v=[c if isinstance(c,str) else str(round(float(c),4)) for c in v]
        ks.append(dict(channel=ch,time=round(f/FPS,4),uuid=str(uuid.uuid4()),interpolation='linear',
                       data_points=[dict(zip('xyz',v))]))
    return a,key
def legs(key,f,y,lift=(0,0),stride=(0,0)):
    for (side,s),l,st in zip(SIDES,lift,stride):
        th,sh,an=ik(y,l,st)
        key(side+'thigh',f,[th,0,0]);key(side+'shin',f,[sh,0,0]);key(side+'ankle',f,[an,0,0])
def ends_at_rest(a,N):
    for an in a['animators'].values():
        for ch in {k['channel'] for k in an['keyframes']}:
            ks=[k for k in an['keyframes'] if k['channel']==ch]
            assert len(ks)==N+1,(a['name'],an['name'],ch,len(ks))
            rest='1' if ch=='scale' else '0'
            yield an['name'],ch,ks
def check(a,N,first=True,last=True,loop=False):
    for name,ch,ks in ends_at_rest(a,N):
        rest=['1']*3 if ch=='scale' else ['0']*3
        vals=lambda k:[str(round(float(v),2)+0.0) for v in k['data_points'][0].values()]
        r=[str(float(x)) for x in rest]
        if loop:assert ks[0]['data_points']==ks[-1]['data_points'],(a['name'],name,ch)
        if first:assert vals(ks[0])==r,(a['name'],name,ch,vals(ks[0]))
        if last:assert vals(ks[-1])==r,(a['name'],name,ch,vals(ks[-1]))

# ---------------- attack: two-handed overhead slam, damage lands at 0.5 s ----------------
N=20;a,key=new('attack',N,'once')
for f in range(N+1):
    hy=tl([(0,0),(7,.6),(10,-4.5,'in'),(13,-4.5,'lin'),(20,0)],f)
    key('Hips',f,[0,hy,0],'position');legs(key,f,hy)
    key('Chest',f,[tl([(0,0),(7,13),(10,-34,'in'),(13,-31,'out'),(20,0)],f),0,0])
    key('Head',f,[tl([(0,0),(7,16),(10,-6,'in'),(13,-2),(20,0)],f),0,0])
    rec=tl([(0,0),(10,0),(11,7,'lin'),(13,-3),(15,1.5),(18,0)],f)
    key('Spinal growth',f,[-rec,0,0]);key('Central crystal',f,[rec,0,0])
    for side,s in SIDES:
        key(side+'shoulder',f,[tl([(0,0),(7,158),(10,52,'in'),(13,50,'lin'),(20,0)],f),0,
                               s*tl([(0,0),(7,14),(10,6,'in'),(20,0)],f)])
        key(side+'elbow',f,[tl([(0,0),(7,38),(10,-4,'in'),(13,-4,'lin'),(20,0)],f),0,0])
        key(side+'wrist',f,[tl([(0,0),(7,22),(10,-14,'in'),(13,-12),(20,0)],f),0,0])
        for i in (1,2,3):key(f'{side}finger {i}',f,[tl([(0,0),(6,-12),(10,9,'in'),(14,9,'lin'),(18,0)],f-(i-1)*.5),0,0])
        key(side+'crown',f,[rec,0,s*.6*rec]);key(side+'spines',f,[.8*rec,0,s*.8*rec])
check(a,N)

# ---------------- run: forward-leaning charge, 0.8 s loop ----------------
N=16;a,key=new('run',N,'loop')
def gait(q):
    """q in [0,1): stance first 45 % (foot planted, sweeps back), then a high swing forward.
    Same convention as walk.py: negative stride = foot forward."""
    q%=1
    if q<.45:u=q/.45;return -7+14*u,0
    u=(q-.45)/.55;return 7-14*EASE['io'](u),6.5*sin(pi*u)
for f in range(N+1):
    t=(f%N)/N;bob=math.cos(4*pi*t)
    hy=-1.6+1.1*bob
    key('Hips',f,[0,hy,0],'position')
    key('Hips',f,[0,0,3.5*sin(2*pi*t)])
    key('Leg balance',f,[0,0,-3.5*sin(2*pi*t)])
    st,lf=zip(*(gait(t+(.5 if s<0 else 0)) for _,s in SIDES))
    legs(key,f,hy,lf,st)
    key('Chest',f,[-17+2.5*math.cos(4*pi*t-.8),7*sin(2*pi*t),-4*sin(2*pi*t)])
    key('Head',f,[13-2*math.cos(4*pi*t-1.4),-5*sin(2*pi*t-.5),2*sin(2*pi*t)])
    rec=2.5*math.cos(4*pi*t-1.6)
    key('Spinal growth',f,[-rec,0,0]);key('Central crystal',f,[rec,0,0])
    for (side,s),stv in zip(SIDES,st):
        sw=-gait(t+(0 if s<0 else .5))[0]/7      # arm swings with the opposite leg
        key(side+'shoulder',f,[20+32*sw,-s*4,s*(8+3*abs(sw))])
        key(side+'elbow',f,[22+14*sw,0,s*2])
        key(side+'wrist',f,[8+6*sw,0,0])
        key(side+'crown',f,[rec,0,s*.6*rec]);key(side+'spines',f,[.8*rec,0,s*.8*rec])
check(a,N,first=False,last=False,loop=True)

# ---------------- roar: upper body only, layers over idle or run ----------------
N=40;a,key=new('roar',N,'once')
for f in range(N+1):
    sh=tl([(0,0),(13,0,'lin'),(15,1),(30,1,'lin'),(38,0)],f)        # shake envelope
    cx=tl([(0,0),(10,12),(14,-13,'out'),(32,-11,'lin'),(40,0)],f)
    hx=tl([(0,0),(10,10),(14,24,'out'),(32,20,'lin'),(40,0)],f)
    key('Chest',f,[cx,0,1.3*sh*sin(f*2.7)])
    key('Head',f,[hx,0,3*sh*sin(f*3.3)])
    for side,s in SIDES:
        key(side+'shoulder',f,[tl([(0,0),(10,28),(14,36,'out'),(32,34,'lin'),(40,0)],f),0,
                               s*tl([(0,0),(10,22),(14,48,'out'),(32,44,'lin'),(40,0)],f)])
        key(side+'elbow',f,[tl([(0,0),(10,32),(14,10,'out'),(32,14,'lin'),(40,0)],f),0,0])
        key(side+'wrist',f,[tl([(0,0),(14,-16),(32,-14,'lin'),(40,0)],f),0,0])
        for i in (1,2,3):key(f'{side}finger {i}',f,[tl([(0,0),(14,-12),(32,-12,'lin'),(38,0)],f-(i-1)*.5),0,0])
        key(side+'crown',f,[3*sh*sin(f*2.3+s),0,s*2*sh*sin(f*1.9)])
        key(side+'spines',f,[2.5*sh*sin(f*2.1-s),0,s*2.5*sh*sin(f*2.6)])
        key(side+'drool',f,[-.9*(hx+cx)+4*sh*sin(f*1.7+s),0,s*3*sh*sin(f*2.2)])
    key('Spinal growth',f,[2.5*sh*sin(f*2.5),0,0]);key('Central crystal',f,[2*sh*sin(f*2.9),0,0])
check(a,N)

# ---------------- spawn: claws its way up out of the ground ----------------
N=50;a,key=new('spawn',N,'once')
for f in range(N+1):
    hy=tl([(0,-60),(8,-46,'out'),(20,-40),(32,-17),(42,0),(50,0)],f)
    key('Hips',f,[0,hy,0],'position')
    key('Hips',f,[tl([(0,-22),(32,-24),(42,0)],f),0,0])
    fold=tl([(0,1),(32,1),(42,0)],f)
    for side,s in SIDES:
        th,shn,an=ik(min(0,max(hy,-4)))
        key(side+'thigh',f,[th+60*fold,0,0]);key(side+'shin',f,[shn-95*fold,0,0]);key(side+'ankle',f,[an+35*fold,0,0])
    key('Chest',f,[tl([(0,-10),(20,-22),(32,-14),(42,0)],f),0,tl([(0,0),(42,0),(43,3),(45,-3),(47,2),(50,0)],f)])
    key('Head',f,[tl([(0,18),(14,10),(22,-12),(32,4),(42,0)],f),0,tl([(0,0),(42,0),(43,-6),(45,6),(47,-3),(50,0)],f)])
    for side,s in SIDES:
        d=0 if s>0 else 6                                # left hand follows six frames later
        key(side+'shoulder',f,[tl([(0,170 if s>0 else 20),(8+d,176),(20+d,108),(32+d,40),(42+d,0),(50,0)],f),0,
                               s*tl([(0,10),(20+d,22),(36+d,8),(44,0)],f)])
        key(side+'elbow',f,[tl([(0,12),(8+d,6),(20+d,42),(32+d,18),(42+d,0),(50,0)],f),0,0])
        key(side+'wrist',f,[tl([(0,-10),(8+d,-18),(20+d,16),(42+d,0),(50,0)],f),0,0])
        for i in (1,2,3):key(f'{side}finger {i}',f,[tl([(0,-10),(7+d,-10),(10+d,10),(30+d,10),(44,0),(50,0)],f),0,0])
        rec=tl([(0,0),(42,0),(44,6),(46,-3),(48,1.5),(50,0)],f)
        key(side+'crown',f,[rec,0,s*.6*rec]);key(side+'spines',f,[.8*rec,0,s*.8*rec])
check(a,N,first=False)

# ---------------- death: stagger, knees buckle, topple onto its face (holds last frame) ----------------
N=40;a,key=new('death',N,'hold')
for f in range(N+1):
    key('Hips',f,[0,tl([(0,0),(6,.5),(16,-11.5,'in'),(28,-1,'lin'),(31,-2.5,'in'),(34,-1.6),(40,-1.5)],f),
                  tl([(0,0),(6,2.5,'out'),(16,0),(28,-3,'in'),(40,-3)],f)],'position')
    hx=tl([(0,0),(6,7,'out'),(16,-8),(28,-86,'in'),(31,-90),(34,-87),(40,-88)],f)
    key('Hips',f,[hx,0,tl([(0,0),(16,0),(28,4),(40,4)],f)])
    key('Leg balance',f,[tl([(0,0),(6,-7,'out'),(16,8),(26,0),(40,0)],f),0,0])
    knee=tl([(0,0),(6,0),(16,1,'in'),(22,1,'lin'),(30,0),(40,0)],f)
    for side,s in SIDES:
        key(side+'thigh',f,[-31*knee,0,s*4*knee]);key(side+'shin',f,[-35*knee,0,0]);key(side+'ankle',f,[45*knee,0,0])
    key('Chest',f,[tl([(0,0),(6,15,'out'),(16,-6),(28,-4),(31,5),(34,-2),(40,0)],f),0,0])
    key('Head',f,[tl([(0,0),(6,20,'out'),(16,-12),(28,-40),(31,-48),(34,-43),(40,-45)],f),
                  0,tl([(0,0),(16,0),(28,24),(31,30),(34,26),(40,27)],f)])
    for side,s in SIDES:
        key(side+'shoulder',f,[tl([(0,0),(6,-22,'out'),(16,25),(28,150),(31,158),(40,155)],f),0,
                               s*tl([(0,0),(6,34,'out'),(16,14),(28,30),(31,34),(40,32)],f)])
        key(side+'elbow',f,[tl([(0,0),(6,-10),(16,10),(28,25),(40,22)],f),0,0])
        key(side+'wrist',f,[tl([(0,0),(6,-15),(28,10),(40,8)],f),0,0])
        tw=tl([(0,0),(33,0),(34,1,'lin'),(35,0,'lin'),(36,1,'lin'),(38,.4),(40,.4)],f-(1 if s<0 else 0))
        for i in (1,2,3):key(f'{side}finger {i}',f,[9*tw,0,0])
        rec=tl([(0,0),(28,0),(29,9,'lin'),(31,-4),(33,2),(36,0)],f)
        key(side+'crown',f,[rec,0,s*.6*rec]);key(side+'spines',f,[.8*rec,0,s*.8*rec])
        key(side+'drool',f,[tl([(0,0),(6,-25),(16,10),(28,80),(40,88)],f),0,0])
    rec=tl([(0,0),(28,0),(29,9,'lin'),(31,-4),(33,2),(36,0)],f)
    key('Spinal growth',f,[-rec,0,0]);key('Central crystal',f,[rec,0,0])
check(a,N,last=False)

# ---------------- hurt: quick additive flinch ----------------
N=8;a,key=new('hurt',N,'once')
for f in range(N+1):
    key('Chest',f,[tl([(0,0),(2,9,'out'),(8,0)],f),0,0])
    key('Head',f,[tl([(0,0),(2,12,'out'),(8,0)],f),0,tl([(0,0),(2,5,'out'),(4,-2),(8,0)],f)])
    for side,s in SIDES:
        key(side+'shoulder',f,[tl([(0,0),(2,-9,'out'),(8,0)],f),0,s*tl([(0,0),(2,10,'out'),(8,0)],f)])
        key(side+'elbow',f,[tl([(0,0),(3,12),(8,0)],f),0,0])
check(a,N)

# ---------------- look_at_target: head follows the target (Molang, evaluated in-game) ----------------
a,key=new('look_at_target',1,'loop');a['length']=0
key('Head',0,['math.clamp(query.target_x_rotation, -30, 30)','math.clamp(query.target_y_rotation, -45, 45)','0'])

ORDER=['idle','walk','run','attack','roar','hurt','look_at_target','spawn','death']
m['animations'].sort(key=lambda x:ORDER.index(x['name']))
p.write_text(json.dumps(m,separators=(',',':')))
print('ok',[x['name'] for x in m['animations']])
