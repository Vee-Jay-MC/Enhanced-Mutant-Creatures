from pathlib import Path
import json,uuid,math
from math import atan2,hypot,acos,degrees
p=Path(__file__).resolve().parents[1]/'Mutant Zombie.bbmodel'
m=json.loads(p.read_text())
G={g['name']:g for g in m['groups']}
N=60;FPS=20
anim=dict(name='idle',loop='loop',override=False,length=N/FPS,snapping=FPS,
          uuid=str(uuid.uuid5(uuid.NAMESPACE_DNS,'mutant-zombie.idle')),animators={})
m['animations']=[a for a in m['animations'] if a['name']!='idle']+[anim]
def key(name,f,v,ch='rotation'):
    ks=anim['animators'].setdefault(G[name]['uuid'],dict(name=name,type='bone',keyframes=[]))['keyframes']
    ks.append(dict(channel=ch,time=round(f/FPS,4),uuid=str(uuid.uuid4()),interpolation='linear',
                   data_points=[dict(zip('xyz',[str(round(float(c),5)) for c in v]))]))
def ease(u):return .5-.5*math.cos(math.pi*max(0,min(1,u)))
def breath(t):
    """Slow heavy inhale, short hold, hard exhale, rest. 0 = empty, 1 = full."""
    t%=N
    if t<26:return ease(t/26)
    if t<31:return 1
    if t<39:return 1-ease((t-31)/8)**.7
    return 0
def lerp_keys(t,ks):
    t%=N
    for (a,va),(b,vb) in zip(ks,ks[1:]):
        if a<=t<=b:return va+(vb-va)*ease((t-a)/(b-a))
# Head scans: hold, turn, hold, glance back, with a twitch mid-exhale.
YAW=[(0,-6),(14,-6),(21,5),(42,5),(50,-6),(60,-6)]
TWITCH={33:4.5,34:-2.5,35:1.2,36:-.4}
L=3.9;SMAX=1.42
def drool(k):
    if k<4:return 1+[-.22,-.1,.07,.03][k],1.2,-L*(SMAX-1)-[.5,1.8,3.9,6.8][k]
    if k<5:return .99,0,0
    if k<20:return 1,.85*(k-4)/15,0
    u=(k-19)/(N-20);st=1+(SMAX-1)*u**1.6
    return st,.85+.35*u,-L*(st-1)
a_,b_=hypot(9,5.5),hypot(10,4.5)
for f in range(N+1):
    t=f%N;b=breath(t);lag=lambda d:breath(t-d)
    y=-.55*(1-b)                                  # body settles on each exhale
    pos=key
    key('Hips',f,[0,y,0],'position')
    key('Chest',f,[-1.5+3*b,0,0])
    key('Exposed rib cage',f,[0,0,-.35*b],'position')
    key('Head',f,[1.5-2.2*lag(4),lerp_keys(t,YAW),TWITCH.get(t,0)])
    key('Spinal growth',f,[-1.4*lag(3),0,0])
    key('Central crystal',f,[1.2*lag(3),0,0])
    for side,s in (('Right ',1),('Left ',-1)):
        dy,dz=19+y,1
        d=hypot(dy,dz);ang=atan2(dz,dy)
        th=degrees(ang+acos((d*d+a_*a_-b_*b_)/(2*d*a_))-atan2(5.5,9))
        sh=degrees(ang-acos((d*d+b_*b_-a_*a_)/(2*d*b_))+atan2(4.5,10))
        th0,sh0=0,0
        key(side+'thigh',f,[th,0,0]);key(side+'shin',f,[sh-th,0,0]);key(side+'ankle',f,[-sh,0,0])
        key(side+'shoulder',f,[-1+2.5*lag(3),0,s*(1.5*lag(2))])
        key(side+'shoulder',f,[0,.45*lag(2),0],'position')
        key(side+'elbow',f,[2.5*lag(6),0,0])
        key(side+'wrist',f,[1.5*lag(8),0,0])
        key(side+'crown',f,[1.1*lag(3),0,s*.6*lag(3)])
        key(side+'spines',f,[.9*lag(3),0,s*.9*lag(3)])
        # Claws clench on the exhale, each finger a frame behind the last.
        for i in (1,2,3):
            c=lerp_keys(t-i+1,[(0,0),(31,0),(36,1),(46,1),(56,0),(60,0)])
            key(f'{side}finger {i}',f,[9*c,0,0])
        k=(t-(30 if s>0 else 52))%N              # each strand lets go on a different beat
        st,ds,dy_=drool(k)
        thin=1-.35*(st-1)/(SMAX-1) if st>1 else 1+.6*(1-st)
        rec=4*math.exp(-k/2.5)*math.sin(k*1.8)*(1-k/N)
        sw=math.sin(2*math.pi*(t-6)/N)
        key(side+'drool',f,[2*lag(5)+.5*rec,0,s*1.5*sw+rec])
        key(side+'strand',f,[thin,st,thin],'scale')
        key(side+'drop',f,[0,dy_,0],'position')
        key(side+'drop',f,[ds,ds,ds],'scale')
for a in anim['animators'].values():
    for ch in {k['channel'] for k in a['keyframes']}:
        ks=[k for k in a['keyframes'] if k['channel']==ch]
        assert len(ks)==N+1 and ks[0]['data_points']==ks[-1]['data_points'],(a['name'],ch)
p.write_text(json.dumps(m,separators=(',',':')))
print('ok',len(anim['animators']),[a['name'] for a in m['animations']])
