"""Premium overhaul of every clip except look_at_target. Geometry, bones, textures and look_at_target stay untouched.
Keyframe space (as before): -X tips upright bones forward, +X swings hanging limbs forward,
+Y turns the right side forward (torso turns left), +Z*side flares a limb outward (right=+1, left=-1).
Baked at 40 fps, then keys that linear interpolation already reproduces are dropped.
usage: python overhaul.py [clip ...] [--write]   (no args = all clips, writes the model; named clips dry-run unless --write)"""
from pathlib import Path
import json,uuid,math,hashlib,sys
import numpy as np
from math import atan2,hypot,acos,degrees,sin,cos,pi,exp
from scipy.spatial.transform import Rotation as Rot
sys.path.insert(0,str(Path(__file__).parent))
import fk
p=Path(__file__).resolve().parents[1]/'Mutant Zombie.bbmodel'
m=json.loads(p.read_text())
G={g['name']:g for g in m['groups']}
KEEP={'look_at_target'}
digest=lambda: hashlib.sha256(json.dumps([m['elements'],m['groups'],m['outliner'],m['textures'],
    [a for a in m['animations'] if a['name'] in KEEP]],sort_keys=True).encode()).hexdigest()
before=digest()
FPS=40
SIDES=(('Right ',1),('Left ',-1))

# ---------------- easing / timing helpers (time in seconds) ----------------
c1=1.70158;c3=c1+1;E10=2**-10
EASE={'lin':lambda u:u,'io':lambda u:.5-.5*cos(pi*u),'in':lambda u:u*u,'out':lambda u:1-(1-u)**2,
      'in3':lambda u:u**3,'out3':lambda u:1-(1-u)**3,'io3':lambda u:4*u**3 if u<.5 else 1-(2-2*u)**3/2,
      'in5':lambda u:u**5,'out5':lambda u:1-(1-u)**5,
      'expo':lambda u:(1-2**(-10*u))/(1-E10),'inexpo':lambda u:(2**(10*u-10)-E10)/(1-E10),
      'back':lambda u:1+c3*(u-1)**3+c1*(u-1)**2,'inback':lambda u:c3*u**3-c1*u**2}
def T(keys,period=None):
    """keys: [(time, value, ease arriving at this key)]; returns f(t). period wraps for loops."""
    ks=[(k[0],k[1],k[2] if len(k)>2 else 'io') for k in keys]
    def f(t):
        if period:t%=period
        if t<=ks[0][0]:return ks[0][1]
        for (a,va,_),(b,vb,e) in zip(ks,ks[1:]):
            if a<=t<=b:return va+(vb-va)*EASE[e]((t-a)/(b-a)) if b>a else vb
        return ks[-1][1]
    return f
def shiver(t,t0,dur,amp,hz=11,ph=0):
    u=(t-t0)/dur
    return amp*(1-u)**2*sin(2*pi*hz*(t-t0)+ph) if 0<=u<=1 else 0
def noise(t,seed=0):
    return (sin(t*71.3+seed*1.7)+.6*sin(t*113.9+seed*2.9)+.4*sin(t*157.1+seed*4.3))/2
def env(keys):return T(keys)

# ---------------- leg IK ----------------
A_,B_=hypot(9,5.5),hypot(10,4.5)
def ik(y,lift=0,stride=0):
    dy,dz=19+y-lift,1-stride;d=hypot(dy,dz)
    assert abs(A_-B_)<d<A_+B_,('reach',y,lift,stride,d)
    ang=atan2(dz,dy)
    th=degrees(ang+acos((d*d+A_*A_-B_*B_)/(2*d*A_))-atan2(5.5,9))
    sh=degrees(ang-acos((d*d+B_*B_-A_*A_)/(2*d*B_))+atan2(4.5,10))
    return th,sh-th,-sh

class Clip:
    def __init__(s,name,L,loop):
        s.name,s.L,s.loop=name,L,loop;s.N=round(L*FPS);s.tr={}
    def frames(s):
        for f in range(s.N+1):yield f,f/FPS
    def k(s,bone,f,v,ch='rotation'):
        assert bone in G,bone
        s.tr.setdefault((bone,ch),[None]*(s.N+1))[f]=[float(x) for x in v]
    def add(s,bone,f,v,ch='rotation'):
        cur=s.tr.get((bone,ch),[None])[f] if (bone,ch) in s.tr else None
        base=cur or ([1,1,1] if ch=='scale' else [0,0,0])
        s.k(bone,f,[a+b for a,b in zip(base,v)],ch)
    def get(s,bone,ch,axis):
        tr=s.tr.get((bone,ch))
        return np.zeros(s.N+1) if tr is None else np.array([v[axis] for v in tr])

def body(c,f,hy=0,fwd=0,sway=0,pitch=0,yaw=0,roll=0,counter=1.0):
    """Hips move/turn; Leg balance cancels the turn (and sideways sway) so the legs stay in world space."""
    c.k('Hips',f,[sway,hy,-fwd],'position');c.k('Hips',f,[pitch,yaw,roll])
    R=Rot.from_euler('xyz',[pitch,yaw,roll],degrees=True)
    inv=R.inv().as_euler('xyz',degrees=True) if counter==1 else -counter*np.array([pitch,yaw,roll])
    c.k('Leg balance',f,list(inv))
    D=np.diag([-1,1,1]);lb=-D@R.inv().as_matrix()@D@np.array([sway,0,0])
    c.k('Leg balance',f,list(lb),'position')
def legs(c,f,hy,fwd=0,R=(0,0),L=(0,0),spread=0):
    """R/L = (foot forward of rest, lift). fwd = how far the hips moved forward."""
    for (side,s),(ff,lift) in zip(SIDES,(R,L)):
        th,sh,an=ik(hy,lift,fwd-ff)
        c.k(side+'thigh',f,[th,0,s*spread]);c.k(side+'shin',f,[sh,0,0]);c.k(side+'ankle',f,[an,0,-s*spread])
def fingers(c,f,t,side,fn,stagger=.015):
    for i in (1,2,3):c.k(f'{side}finger {i}',f,[fn(t-(i-1)*stagger),0,0])

# ---------------- drool (strand stretch / drop fling) ----------------
DL=3.9;SMAX=1.42
def drool_state(s,gap):
    """s = seconds since the drop broke off, gap = seconds until the next release. -> strand stretch, drop scale, drop y."""
    if s<.2:return 1-.22*exp(-s/.06)*cos(2*pi*s/.25),1.2,-DL*(SMAX-1)-(.5+18*s+170*s*s)
    if s<.25:return .99,0,0
    grow=min(.5,.45*(gap-.25))
    if s<.25+grow:return 1,.85*(s-.25)/grow,0
    u=min(1,(s-.25-grow)/max(.01,gap-.25-grow));st=1+(SMAX-1)*u**1.6
    return st,.85+.35*u,-DL*(st-1)
def drool_loop(c,f,t,side,rel):
    """rel: release times within the loop for this side."""
    last=max([r for r in rel if r<=t]+[r-c.L for r in rel]);nxt=min([r for r in rel if r>t]+[r+c.L for r in rel])
    put_drool(c,f,*drool_state(t-last,nxt-last),side)
def drool_once(c,f,t,side,tr):
    """One fling at tr, then the bead regrows to rest by the end of the clip."""
    if t<tr:st,ds,dy=1,1,0
    else:
        s=t-tr
        if s<.25:st,ds,dy=drool_state(s,9)
        else:u=min(1,(s-.25)/max(.05,c.L-tr-.3));st,ds,dy=1,EASE['io'](u),0
    put_drool(c,f,st,ds,dy,side)
def put_drool(c,f,st,ds,dy,side):
    thin=1-.35*(st-1)/(SMAX-1) if st>1 else 1+.6*(1-st)
    c.k(side+'strand',f,[thin,st,thin],'scale');c.k(side+'drop',f,[0,dy,0],'position');c.k(side+'drop',f,[ds,ds,ds],'scale')

# ---------------- secondary motion: springs driven by the torso ----------------
def spring(sig,L,loop,w=2*pi*3.6,z=.28):
    n=len(sig);dt=1/FPS;sub=8;y=sig[0];v=0;out=np.zeros(n)
    for rep in range(4 if loop else 1):
        for i in range(n):
            for _ in range(sub):
                a=w*w*(sig[i]-y)-2*z*w*v;v+=a*dt/sub;y+=v*dt/sub
            out[i]=y
    return out-sig
def secondary(c,gain=1.0,drool_gain=1.0,lag=.07):
    N=c.N;t=np.arange(N+1)/FPS
    pitch=c.get('Hips','rotation',0)+c.get('Chest','rotation',0)
    S=pitch+3.2*c.get('Hips','position',1)
    Y=c.get('Hips','rotation',1)+c.get('Chest','rotation',1)
    lp=c.loop=='loop';j=gain*spring(S,c.L,lp);jy=gain*spring(Y,c.L,lp,w=2*pi*3)
    if lp:j[-1]=j[0];jy[-1]=jy[0]
    else:
        win=np.clip((c.L-t)/.15,0,1)**2;j*=win;jy*=win
    for f in range(N+1):
        c.add('Spinal growth',f,[-.55*j[f],.4*jy[f],0]);c.add('Central crystal',f,[.45*j[f],0,.15*jy[f]])
        for side,s in SIDES:
            c.add(side+'crown',f,[.5*j[f],.2*s*jy[f],s*.35*j[f]]);c.add(side+'spines',f,[.55*j[f],0,s*.55*j[f]])
    # drool hangs from the jaw: it trails the head's pitch and swings on yaw
    P=pitch+c.get('Head','rotation',0);hz=c.get('Head','rotation',1)+Y
    def at(a,i):
        i=i-round(lag*FPS)
        return a[i%N] if lp else a[max(i,0)]
    for f in range(N+1):
        for side,s in SIDES:
            v=[drool_gain*(-.8*at(P,f)+.6*j[f]),0,drool_gain*(.35*(at(hz,f)-hz[f])+.3*s*j[f])]
            if not lp and f==N:v=[0,0,0]
            c.add(side+'drool',f,v)

# =====================================================================================
CLIPS={}
def clip(fn):CLIPS[fn.__name__]=fn;return fn

# ---------------- idle: unstable predator barely holding its rage, 3.6 s ----------------
@clip
def idle():
    c=Clip('idle',3.6,'loop');L=c.L
    # two ragged breaths per loop: hitching inhale, short hold, hard exhale
    b=T([(0,0),(.40,.55),(.50,.46),(.95,1),(1.07,1,'lin'),(1.36,0,'out3'),(1.8,0,'lin'),
         (2.25,.5),(2.33,.42),(2.75,.9),(2.86,.9,'lin'),(3.14,0,'out3'),(3.6,0,'lin')],L)
    yaw=T([(0,0),(.55,0,'lin'),(.62,-22,'expo'),(.70,-19),(1.55,-20,'lin'),(1.60,-25,'expo'),(1.78,6,'out3'),
           (2.42,6,'lin'),(2.48,24,'expo'),(2.56,21),(3.05,21,'lin'),(3.5,0,'io3'),(3.6,0,'lin')],L)
    tilt=T([(0,0),(2.42,0,'lin'),(2.52,15,'expo'),(2.62,12),(3.05,12,'lin'),(3.45,0,'io'),(3.6,0,'lin')],L)
    TW=[(.30,'Right ',1),(1.20,'Left ',.8),(1.92,'Right ',.6),(2.62,'Left ',1),(3.0,'Right ',.7)]
    def twitch(t,side):
        v=0
        for t0,sd,a in TW:
            if sd==side:v+=a*T([(t0,0),(t0+.05,1,'expo'),(t0+.14,1,'lin'),(t0+.5,0,'io3')])(t%L)
        return v
    for f,t in c.frames():
        bb=b(t-.04)
        hy=-2.4+2.4*bb
        body(c,f,hy,fwd=0,sway=-.9-.3*sin(2*pi*t/L),yaw=6,roll=-2+.8*sin(2*pi*t/L))
        legs(c,f,hy,0,R=(2.5,0),L=(-1.5,0),spread=4)
        cx=-15+9*b(t)
        c.k('Chest',f,[cx,-5+1.5*sin(2*pi*t/L),3+1.2*sin(4*pi*t/L)])
        c.k('Exposed rib cage',f,[0,0,-.6*b(t-.03)],'position')
        c.k('Exposed rib cage',f,[1+.04*b(t-.03)]*3,'scale')
        c.k('Head',f,[-.75*cx+1-4*b(t-.12),yaw(t)-6,tilt(t)+3.5*sin(2*pi*t/L*2)*0])
        c.k('Central crystal',f,[1+.07*b(t-.1)]*3,'scale')
        for side,s in SIDES:
            lag=b(t-.08)
            c.k(side+'shoulder',f,[(16 if s>0 else 11)-7*lag,-s*4,s*(8+5*b(t-.06))])
            c.k(side+'shoulder',f,[0,1.4*b(t-.06),0],'position')
            tw=twitch(t,side)
            c.k(side+'elbow',f,[20+8*(1-b(t-.15))+6*tw,0,s*3])
            c.k(side+'wrist',f,[10+6*(1-b(t-.22))-14*tw,0,0])
            fingers(c,f,t,side,lambda u,side=side:3+7*(1-b(u-.25))+18*twitch(u,side)-8*twitch(u-.12,side),.02)
            c.k(side+'crown',f,[1.6*b(t-.1),0,s*.8*b(t-.1)])
            c.k(side+'spines',f,[1.3*b(t-.1),0,s*1.2*b(t-.1)])
            drool_loop(c,f,t,side,[1.15] if s>0 else [2.95])
        c.k('Spinal growth',f,[-2*b(t-.1),0,0])
    secondary(c,.8,lag=.12)
    return c

# ---------------- walk: 2-ton lumbering stomp, 1.5 s, right foot plants at 0.0, left at 0.75 ----------------
WALK_F=7.0
@clip
def walk():
    c=Clip('walk',1.5,'loop');L=c.L;F=WALK_F;H=4.5;ST=.6
    def gait(q):
        q%=1
        if q<ST:return F*(1-2*q/ST),0
        u=(q-ST)/(1-ST);return -F+2*F*EASE['io'](u),H*sin(pi*u)**.9
    drop=T([(0,0),(.10,-2.4,'out3'),(.32,-.5),(.55,.7),(.85,.3),(1,0)])     # per step, contact at 0
    sw=lambda t,s:-s*cos(2*pi*t/L)        # arm swing: right arm back while the right foot is forward
    for f,t in c.frames():
        st=(t%(L/2))/(L/2);d=drop(st);dl=lambda lag:drop(((t-lag)%(L/2))/(L/2))
        hy=-2.4+d
        yaw=7*cos(2*pi*t/L);roll=5*cos(2*pi*(t-.1)/L)
        body(c,f,hy,0,sway=-2.2*cos(2*pi*(t-.12)/L),yaw=yaw,roll=roll)
        (rf,rl),(lf,ll)=gait(t/L),gait(t/L+.5)
        for (side,s),(ff,lift) in zip(SIDES,((rf,rl),(lf,ll))):
            th,sh,an=ik(hy,lift,-ff)
            c.k(side+'thigh',f,[th,0,s*2]);c.k(side+'shin',f,[sh,0,0]);c.k(side+'ankle',f,[an,0,-s*2])
            c.k(side+'foot',f,[0,-s*7,0])
            seat=1.48-.14*lift;r=math.radians(th+an)          # keeps the knee seated in the torn cuff
            c.k(side+'shin',f,[0,seat,.24],'position')
            c.k(side+'ankle',f,[0,-seat*cos(r)+.24*sin(r),-seat*sin(r)-.24*cos(r)],'position')
        cx=-18+1.7*dl(.06)
        cy=-12*cos(2*pi*(t-.05)/L)
        c.k('Chest',f,[cx,cy,-1.3*roll])
        c.k('Head',f,[14+2.2*dl(.13)-.4*(cx+18),-.75*(yaw+cy),.3*roll])
        c.k('Exposed rib cage',f,[0,0,.25*dl(.08)],'position')
        for side,s in SIDES:
            a=sw(t-.06,s)
            c.k(side+'shoulder',f,[8+28*a,-s*3,s*(9+3*abs(a))])
            c.k(side+'shoulder',f,[0,-.35*dl(.04),0],'position')
            c.k(side+'elbow',f,[20+13*sw(t-.2,s),0,s*2])
            c.k(side+'wrist',f,[8+12*sw(t-.3,s),0,0])
            fingers(c,f,t,side,lambda u,s=s:3+6*sw(u-.36,s),.03)
            drool_loop(c,f,t,side,[.13] if s>0 else [.88])
            sh_=shiver(st*L/2,0,.3,3.5,9)
            c.k(side+'crown',f,[sh_,0,s*.6*sh_]);c.k(side+'spines',f,[.8*sh_,0,s*.8*sh_])
        sh_=shiver(st*L/2,.02,.3,3,9)
        c.k('Spinal growth',f,[-sh_,1.5*(sw(t-.1,1)-sw(t,1)),0]);c.k('Central crystal',f,[sh_,0,0])
    secondary(c,1.0)
    return c

# ---------------- run: berserker charge, 0.8 s, right foot plants at 0.0, left at 0.4 ----------------
RUN_F=8.0
@clip
def run():
    c=Clip('run',.8,'loop');L=c.L;F=RUN_F;H=8;ST=.4
    def gait(q):
        q%=1
        if q<ST:return F*(1-2*q/ST),0
        u=(q-ST)/(1-ST);return -F+2*F*EASE['io'](u),H*sin(pi*u)**.8
    bounce=T([(0,0),(.12,-1.7,'out3'),(.40,.1),(.66,1.3,'out'),(1,0,'in')])
    sw=lambda t,s:-s*cos(2*pi*t/L)
    for f,t in c.frames():
        st=(t%(L/2))/(L/2);bl=lambda lag:bounce(((t-lag)%(L/2))/(L/2))
        hy=-3.2+bl(0)
        yaw=9*cos(2*pi*t/L);roll=4*cos(2*pi*(t-.05)/L)
        body(c,f,hy,0,sway=-1.2*cos(2*pi*(t-.06)/L),pitch=-12,yaw=yaw,roll=roll)
        (rf,rl),(lf,ll)=gait(t/L),gait(t/L+.5)
        for (side,s),(ff,lift) in zip(SIDES,((rf,rl),(lf,ll))):
            th,sh,an=ik(hy,lift,-ff)
            c.k(side+'thigh',f,[th,0,s*3]);c.k(side+'shin',f,[sh,0,0]);c.k(side+'ankle',f,[an,0,-s*3])
            c.k(side+'foot',f,[0,-s*6,0])
            seat=1.48-.14*min(lift,6);r=math.radians(th+an)
            c.k(side+'shin',f,[0,seat,.24],'position')
            c.k(side+'ankle',f,[0,-seat*cos(r)+.24*sin(r),-seat*sin(r)-.24*cos(r)],'position')
        cx=-22+2.6*bl(.04)
        cy=-15*cos(2*pi*(t-.03)/L)
        c.k('Chest',f,[cx,cy,-1.2*roll])
        c.k('Head',f,[30-.9*(cx+22)-1.2*bl(.08),-.8*(yaw+cy),.2*roll])
        for side,s in SIDES:
            a=sw(t-.03,s)
            c.k(side+'shoulder',f,[24+48*a,-s*6,s*(14+5*abs(a))])
            c.k(side+'elbow',f,[52+22*sw(t-.07,s),0,s*4])
            c.k(side+'wrist',f,[8+16*sw(t-.11,s),0,0])
            fingers(c,f,t,side,lambda u,s=s:-3-11*sw(u-.13,s),.02)
            drool_loop(c,f,t,side,[.07] if s>0 else [.47])
            sh_=shiver(st*L/2,0,.25,4,10)
            c.k(side+'crown',f,[sh_,0,s*.6*sh_]);c.k(side+'spines',f,[.8*sh_,0,s*.8*sh_])
        sh_=shiver(st*L/2,.02,.25,4,10)
        c.k('Spinal growth',f,[-sh_,0,0]);c.k('Central crystal',f,[sh_,0,0])
    secondary(c,1.2,drool_gain=1.3)
    return c

# ---------------- melee: shared timing ----------------
ML,MI=1.35,.60
CLV=88;UPW=36
ATK_SX=88
def melee_shake(c,f,t,amp=1.0):
    sh=lambda a,hz=13,ph=0:shiver(t,MI,.2,a*amp,hz,ph)
    return sh

@clip
def attack():
    """Two-handed overhead ground slam. Impact 0.60 s."""
    SX=ATK_SX
    c=Clip('attack',ML,'once')
    hy=T([(0,0),(.12,-1.6),(.42,.8,'io3'),(.48,1.0,'lin'),(.60,-7.5,'inexpo'),(.64,-7.9,'out'),(.75,-7.5),(1.05,-3,'io3'),(1.35,0)])
    fw=T([(0,0),(.42,-1.5,'io3'),(.48,-1.6,'lin'),(.60,3,'inexpo'),(.75,3,'lin'),(1.35,0,'io3')])
    hp=T([(0,0),(.12,-2),(.42,7,'io3'),(.48,8,'lin'),(.60,-14,'inexpo'),(.64,-16,'out'),(.75,-15),(1.35,0,'io3')])
    lf=T([(0,0),(.36,0,'lin'),(.56,6),(1.0,6,'lin'),(1.22,0),(1.35,0)])
    ll=T([(0,0),(.36,0,'lin'),(.46,3,'out'),(.56,0,'in'),(1.0,0,'lin'),(1.11,2.5,'out'),(1.22,0,'in'),(1.35,0)])
    cx=T([(0,0),(.12,-5),(.42,24,'io3'),(.48,26,'lin'),(.60,-34,'inexpo'),(.64,-39,'out'),(.75,-35),(1.05,-14,'io3'),(1.35,0)])
    hx=T([(0,0),(.12,5),(.42,-12,'io3'),(.48,-13,'lin'),(.60,30,'inexpo'),(.63,35,'out'),(.75,29),(1.05,12,'io3'),(1.35,0)])
    sx=T([(0,0),(.12,-18),(.42,170,'io3'),(.48,174,'lin'),(.60,SX,'inexpo'),(.64,SX+9,'out'),(.75,SX+4),(1.0,SX*.6),(1.35,0,'io3')])
    sz=T([(0,0),(.42,22,'io3'),(.48,24,'lin'),(.60,4,'inexpo'),(.75,6),(1.35,0,'io3')])
    ex=T([(0,0),(.12,12),(.42,62,'io3'),(.48,66,'lin'),(.59,6,'inexpo'),(.63,2,'out'),(.75,6),(1.05,14),(1.35,0)])
    wx=T([(0,0),(.42,28,'io3'),(.50,30,'lin'),(.61,4,'inexpo'),(.66,12,'out'),(.75,10),(1.35,0,'io3')])
    fn=T([(0,0),(.40,-18,'io3'),(.50,-18,'lin'),(.58,14,'inexpo'),(.95,14,'lin'),(1.25,0)])
    flare=T([(0,0),(.42,1,'io3'),(.50,1,'lin'),(.58,0,'in'),(1.35,0)])
    for f,t in c.frames():
        tr=sin(2*pi*14*t)*T([(0,0),(.36,0,'lin'),(.44,1),(.50,1,'lin'),(.52,0)])(t)       # tense tremble at the apex
        sh=lambda a,hz=13,ph=0:shiver(t,MI,.2,a,hz,ph)
        y=hy(t)+sh(.5,10)
        body(c,f,y,fw(t),pitch=hp(t))
        legs(c,f,y,fw(t),R=(0,0),L=(lf(t),ll(t)),spread=3*flare(t))
        c.k('Chest',f,[cx(t)+1.2*tr+sh(3),0,sh(2,11,1)])
        c.k('Head',f,[hx(t)+sh(5,12,2),0,sh(3,10)])
        c.k('Exposed rib cage',f,[0,0,sh(.6,12)],'position')
        for side,s in SIDES:
            c.k(side+'shoulder',f,[sx(t)+2*tr+sh(4,13,s),0,s*sz(t)])
            c.k(side+'elbow',f,[ex(t)+sh(5,12,s+1),0,0])
            c.k(side+'wrist',f,[wx(t)+sh(4,11),0,0])
            fingers(c,f,t,side,fn,.02)
            c.k(side+'crown',f,[-10*flare(t)+sh(8,9),0,s*(-6*flare(t)+sh(5,9))])
            c.k(side+'spines',f,[-8*flare(t)+sh(7,9,1),0,s*(-10*flare(t)+sh(6,9,1))])
            drool_once(c,f,t,side,.62)
        c.k('Spinal growth',f,[8*flare(t)-sh(7,9),0,0]);c.k('Central crystal',f,[-6*flare(t)+sh(6,9),0,0])
        c.k('Central crystal',f,[1+.2*flare(t)]*3,'scale')
    secondary(c,.6)
    return c

@clip
def attack_cleave():
    """Right-arm horizontal claw haymaker. Impact 0.60 s."""
    c=Clip('attack_cleave',ML,'once')
    hy=T([(0,0),(.42,-2.8,'io3'),(.48,-3.0,'lin'),(.60,-7,'inexpo'),(.64,-7.5,'out'),(.75,-7),(1.05,-3,'io3'),(1.35,0)])
    fw=T([(0,0),(.42,-1.5,'io3'),(.48,-1.6,'lin'),(.60,3.5,'inexpo'),(.75,3.5,'lin'),(1.35,0,'io3')])
    hp=T([(0,0),(.42,3,'io3'),(.60,-8,'inexpo'),(.75,-7),(1.35,0,'io3')])
    hyaw=T([(0,0),(.42,-20,'io3'),(.46,-22,'lin'),(.56,20,'inexpo'),(.62,25,'out'),(.75,22),(1.35,0,'io3')])
    cyaw=T([(0,0),(.42,-30,'io3'),(.48,-32,'lin'),(.59,30,'inexpo'),(.65,37,'out'),(.75,32),(1.35,0,'io3')])
    cx=T([(0,0),(.42,8,'io3'),(.48,9,'lin'),(.60,-26,'inexpo'),(.66,-30,'out'),(.75,-26),(1.05,-10,'io3'),(1.35,0)])
    cr=T([(0,0),(.42,-6,'io3'),(.60,8,'inexpo'),(.75,7),(1.35,0,'io3')])
    lf=T([(0,0),(.38,0,'lin'),(.56,7),(1.0,7,'lin'),(1.22,0),(1.35,0)])
    ll=T([(0,0),(.38,0,'lin'),(.47,3.2,'out'),(.56,0,'in'),(1.0,0,'lin'),(1.11,2.5,'out'),(1.22,0,'in'),(1.35,0)])
    rsx=T([(0,0),(.42,-38,'io3'),(.48,-40,'lin'),(.61,CLV,'inexpo'),(.66,CLV+6,'out'),(.75,CLV-4),(1.05,30,'io3'),(1.35,0)])
    rsz=T([(0,0),(.42,58,'io3'),(.48,60,'lin'),(.61,-22,'inexpo'),(.68,-46,'out'),(.75,-40),(1.05,-12,'io3'),(1.35,0)])
    rex=T([(0,0),(.42,30,'io3'),(.50,34,'lin'),(.62,4,'inexpo'),(.68,12,'out'),(.75,18),(1.35,0,'io3')])
    rwx=T([(0,0),(.42,-18,'io3'),(.52,-20,'lin'),(.63,14,'inexpo'),(.70,18,'out'),(1.35,0,'io3')])
    rwz=T([(0,0),(.42,10,'io3'),(.52,16,'lin'),(.64,-20,'inexpo'),(.72,-12),(1.35,0,'io3')])
    rfn=T([(0,0),(.40,-18,'io3'),(.56,-18,'lin'),(.64,16,'inexpo'),(.90,12),(1.25,0)])
    lsx=T([(0,0),(.42,52,'io3'),(.48,55,'lin'),(.60,-30,'inexpo'),(.66,-34,'out'),(.75,-30),(1.35,0,'io3')])
    lsz=T([(0,0),(.42,-14,'io3'),(.60,22,'inexpo'),(.75,20),(1.35,0,'io3')])
    lex=T([(0,0),(.42,36,'io3'),(.60,14,'inexpo'),(1.35,0,'io3')])
    lfn=T([(0,0),(.42,-12),(.60,10,'inexpo'),(1.0,10,'lin'),(1.25,0)])
    for f,t in c.frames():
        tr=sin(2*pi*14*t)*T([(0,0),(.38,0,'lin'),(.44,1),(.48,1,'lin'),(.50,0)])(t)
        sh=lambda a,hz=13,ph=0:shiver(t,MI+.02,.18,a,hz,ph)
        y=hy(t);ya=hyaw(t)
        body(c,f,y,fw(t),pitch=hp(t),yaw=ya)
        legs(c,f,y,fw(t),R=(0,0),L=(lf(t),ll(t)),spread=3*T([(0,0),(.4,1),(1.15,1),(1.35,0)])(t))
        cy=cyaw(t)
        c.k('Chest',f,[cx(t)+sh(2.5),cy+sh(3,12,1),cr(t)+tr])
        c.k('Head',f,[-.7*(cx(t)+hp(t))+4*T([(0,0),(.6,1),(1.35,0)])(t)+sh(4,12,2),-.8*(hyaw(t-.03)+cyaw(t-.03)),0])
        c.k('Right shoulder',f,[rsx(t)+1.5*tr+sh(4),0,rsz(t)+sh(3,11,1)])
        c.k('Right elbow',f,[rex(t)+sh(5,12,2),0,0])
        c.k('Right wrist',f,[rwx(t),0,rwz(t)])
        fingers(c,f,t,'Right ',rfn,.02)
        c.k('Left shoulder',f,[lsx(t),0,-lsz(t)])
        c.k('Left elbow',f,[lex(t),0,0])
        fingers(c,f,t,'Left ',lfn,.02)
        for side,s in SIDES:
            c.k(side+'crown',f,[sh(8,9),0,s*sh(5,9)]);c.k(side+'spines',f,[sh(7,9,1),0,s*sh(6,9,1)])
            drool_once(c,f,t,side,.62)
        c.k('Spinal growth',f,[-sh(7,9),0,0]);c.k('Central crystal',f,[sh(6,9),0,0])
    secondary(c,.6)
    return c

@clip
def attack_uppercut():
    """Left-arm rising uppercut. Impact 0.60 s."""
    c=Clip('attack_uppercut',ML,'once')
    hy=T([(0,0),(.42,-8,'io3'),(.48,-8.5,'lin'),(.60,1.8,'out3'),(.80,2.0,'lin'),(.92,-5,'in3'),(.97,-5.6,'out'),(1.05,-4.8),(1.35,0,'io3')])
    hp=T([(0,0),(.42,-10,'io3'),(.48,-11,'lin'),(.60,8,'out3'),(.80,8,'lin'),(.95,-6,'in3'),(1.35,0,'io3')])
    hyaw=T([(0,0),(.42,14,'io3'),(.48,15,'lin'),(.60,-14,'out3'),(.80,-14,'lin'),(1.35,0,'io3')])
    cx=T([(0,0),(.42,-32,'io3'),(.48,-34,'lin'),(.60,12,'out3'),(.64,14,'out'),(.80,12),(.95,-14,'in3'),(1.05,-10),(1.35,0)])
    cyaw=T([(0,0),(.42,24,'io3'),(.48,26,'lin'),(.60,-26,'out3'),(.80,-24),(1.35,0,'io3')])
    cr=T([(0,0),(.42,10,'io3'),(.60,-10,'out3'),(.80,-8),(1.35,0,'io3')])
    hx=T([(0,0),(.42,40,'io3'),(.48,42,'lin'),(.60,14,'out3'),(.80,16),(.95,8),(1.35,0)])
    sp=T([(0,0),(.42,7,'io3'),(.80,4),(1.35,0)])
    lsx=T([(0,0),(.42,UPW,'io3'),(.48,UPW+2,'lin'),(.61,176,'inexpo'),(.66,183,'out'),(.82,178,'lin'),(.98,84,'in3'),(1.12,40),(1.35,0,'io3')])
    lsz=T([(0,0),(.42,-12),(.61,-6),(.82,-8),(1.35,0)])
    lex=T([(0,0),(.42,70,'io3'),(.50,74,'lin'),(.62,8,'inexpo'),(.82,10),(.98,30),(1.35,0)])
    lwx=T([(0,0),(.42,-24),(.62,-10),(1.35,0)])
    lfn=T([(0,0),(.20,14),(1.05,14,'lin'),(1.30,0)])
    rsx=T([(0,0),(.42,40,'io3'),(.48,42,'lin'),(.60,-36,'inexpo'),(.80,-32),(1.35,0,'io3')])
    rsz=T([(0,0),(.42,-8),(.60,24,'inexpo'),(.80,20),(1.35,0)])
    rex=T([(0,0),(.42,50),(.60,30,'inexpo'),(1.35,0)])
    for f,t in c.frames():
        tr=sin(2*pi*14*t)*T([(0,0),(.38,0,'lin'),(.44,1),(.48,1,'lin'),(.50,0)])(t)
        hang=sin(2*pi*13*t)*T([(0,0),(.60,0,'lin'),(.62,1,'lin'),(.80,.8,'lin'),(.86,0)])(t)
        sh=lambda a,hz=11,ph=0:shiver(t,.95,.22,a,hz,ph)             # heavy landing
        y=hy(t)+sh(.5)
        body(c,f,y,0,pitch=hp(t),yaw=hyaw(t))
        legs(c,f,y,0,spread=sp(t))
        c.k('Chest',f,[cx(t)+1.5*hang+sh(3),cyaw(t),cr(t)+tr])
        c.k('Head',f,[hx(t)+2*hang+sh(4,12,1),-.7*(hyaw(t-.03)+cyaw(t-.03)),2*hang])
        c.k('Left shoulder',f,[lsx(t)+2*hang+1.5*tr,0,-lsz(t)])
        c.k('Left elbow',f,[lex(t)+2.5*hang,0,0])
        c.k('Left wrist',f,[lwx(t),0,0])
        fingers(c,f,t,'Left ',lfn,.02)
        c.k('Right shoulder',f,[rsx(t),0,rsz(t)]);c.k('Right elbow',f,[rex(t),0,0])
        fingers(c,f,t,'Right ',T([(0,0),(.42,8),(1.0,8,'lin'),(1.3,0)]),.02)
        for side,s in SIDES:
            v=5*hang+sh(7,9)
            c.k(side+'crown',f,[v,0,s*.7*v]);c.k(side+'spines',f,[.9*v,0,s*.9*v])
            drool_once(c,f,t,side,.62)
        c.k('Spinal growth',f,[-5*hang-sh(7,9),0,0]);c.k('Central crystal',f,[4*hang+sh(6,9),0,0])
    secondary(c,.6)
    return c

# ---------------- throw: brute crystal hurl, 1.55 s, release 0.82 s ----------------
@clip
def throw():
    c=Clip('throw',1.55,'once')
    rf=T([(0,0),(.08,0,'lin'),(.30,-6),(1.10,-6,'lin'),(1.32,0),(1.55,0)])
    rl=T([(0,0),(.08,0,'lin'),(.19,3,'out'),(.30,0,'in'),(1.10,0,'lin'),(1.21,3,'out'),(1.32,0,'in'),(1.55,0)])
    hy=T([(0,0),(.30,-2.5),(.62,-3.2,'io3'),(.70,-3.4,'lin'),(.82,-6.5,'inexpo'),(.86,-7,'out'),(.98,-6.5),(1.30,-2,'io3'),(1.55,0)])
    fw=T([(0,0),(.30,-2),(.62,-3,'io3'),(.70,-3.2,'lin'),(.82,2.5,'inexpo'),(.98,2.5),(1.32,0,'io3'),(1.55,0)])
    hyaw=T([(0,0),(.30,-10),(.62,-26,'io3'),(.70,-28,'lin'),(.80,22,'inexpo'),(.86,26,'out'),(.98,22),(1.55,0,'io3')])
    hp=T([(0,0),(.62,5,'io3'),(.82,-10,'inexpo'),(.98,-8),(1.55,0,'io3')])
    cyaw=T([(0,0),(.30,-14),(.62,-40,'io3'),(.70,-43,'lin'),(.82,38,'inexpo'),(.88,44,'out'),(.98,38),(1.55,0,'io3')])
    cx=T([(0,0),(.62,16,'io3'),(.70,18,'lin'),(.82,-26,'inexpo'),(.88,-29,'out'),(.98,-26),(1.30,-8,'io3'),(1.55,0)])
    cr=T([(0,0),(.62,-8,'io3'),(.82,8,'inexpo'),(.98,6),(1.55,0,'io3')])
    rsx=T([(0,0),(.30,60),(.62,196,'io3'),(.70,202,'lin'),(.82,THR+40,'inexpo'),(.90,THR,'out'),(.98,THR-4),(1.30,THR*.4,'io3'),(1.55,0)])
    rsz=T([(0,0),(.62,22,'io3'),(.70,24,'lin'),(.82,4,'inexpo'),(.92,-26,'out'),(.98,-24),(1.30,-8),(1.55,0)])
    rex=T([(0,0),(.62,64,'io3'),(.72,70,'lin'),(.82,-4,'inexpo'),(.90,6),(1.55,0,'io3')])
    rwx=T([(0,0),(.62,30,'io3'),(.74,32,'lin'),(.84,-24,'inexpo'),(.92,10),(1.55,0,'io3')])
    rfn=T([(0,0),(.20,14),(.80,14,'lin'),(.84,-18,'expo'),(1.0,-12),(1.40,0)])
    lsx=T([(0,0),(.30,40),(.62,88,'io3'),(.70,90,'lin'),(.82,-20,'inexpo'),(.88,-26,'out'),(.98,-22),(1.55,0,'io3')])
    lsz=T([(0,0),(.62,-6,'io3'),(.82,26,'inexpo'),(.98,22),(1.55,0,'io3')])
    lex=T([(0,0),(.62,6),(.82,30,'inexpo'),(1.55,0,'io3')])
    lfn=T([(0,0),(.62,-16),(.82,-16,'lin'),(.90,10),(1.2,10,'lin'),(1.45,0)])
    for f,t in c.frames():
        tr=sin(2*pi*14*t)*T([(0,0),(.56,0,'lin'),(.62,1),(.70,1,'lin'),(.72,0)])(t)
        sh=lambda a,hz=12,ph=0:shiver(t,.82,.2,a,hz,ph)
        y=hy(t)
        body(c,f,y,fw(t),pitch=hp(t),yaw=hyaw(t))
        legs(c,f,y,fw(t),R=(rf(t),rl(t)),L=(0,0),spread=3*T([(0,0),(.3,1),(1.3,1),(1.55,0)])(t))
        c.k('Chest',f,[cx(t)+1.2*tr+sh(2.5),cyaw(t)+sh(3,11,1),cr(t)])
        c.k('Head',f,[-.75*(cx(t)+hp(t))-sh(8,10)-6*T([(0,0),(.82,0,'lin'),(.86,1,'expo'),(1.2,0)])(t),
                      -.85*(hyaw(t-.03)+cyaw(t-.03)),0])
        c.k('Right shoulder',f,[rsx(t)+2*tr,0,rsz(t)]);c.k('Right elbow',f,[rex(t)+sh(4),0,0])
        c.k('Right wrist',f,[rwx(t),0,0]);fingers(c,f,t,'Right ',rfn,.015)
        c.k('Left shoulder',f,[lsx(t),0,-lsz(t)]);c.k('Left elbow',f,[lex(t),0,0])
        fingers(c,f,t,'Left ',lfn,.02)
        for side,s in SIDES:
            c.k(side+'crown',f,[-sh(9,9),0,s*sh(5,9)]);c.k(side+'spines',f,[-sh(8,9,1),0,s*sh(6,9,1)])
            drool_once(c,f,t,side,.84)
        c.k('Spinal growth',f,[sh(8,9),0,0]);c.k('Central crystal',f,[-sh(7,9),0,0])
    secondary(c,.6)
    return c

# ---------------- teleport: rift blink, 1.45 s ----------------
THR=92
TP=dict(implode=.56,gone=.68,emerge=.80,pop=.88,settle=1.00)
@clip
def teleport():
    c=Clip('teleport',1.45,'once')
    S=T([(0,1),(.56,1,'lin'),(.68,.01,'in3'),(.80,.01,'lin'),(.88,1.12,'expo'),(.94,.96),(1.00,1.02),(1.06,1),(1.45,1,'lin')])
    crouch=T([(0,0),(.08,.6,'expo'),(.45,-8,'io3'),(.56,-9,'lin'),(.68,-10,'in3'),(.80,-6,'lin'),(.88,-6.5,'expo'),(.94,-7),(1.10,-6.5,'lin'),
              (1.26,.6,'out3'),(1.36,-.2),(1.45,0)])
    hp=T([(0,0),(.45,-8,'io3'),(.68,-10,'in3'),(.80,-14,'lin'),(1.10,-13,'lin'),(1.26,1,'out3'),(1.36,0),(1.45,0)])
    hyaw=T([(0,0),(.56,8),(.68,95,'in3'),(.80,-70,'lin'),(.90,6,'expo'),(1.0,0),(1.45,0)])
    cx=T([(0,0),(.08,4,'expo'),(.45,-30,'io3'),(.68,-36,'in3'),(.80,-24,'lin'),(.88,-26,'expo'),(1.10,-24,'lin'),(1.26,3,'out3'),(1.36,-1),(1.45,0)])
    cyaw=T([(0,0),(.56,0,'lin'),(.68,18,'in3'),(.80,-14,'lin'),(.90,0,'expo'),(1.45,0)])
    hyw=T([(0,0),(.04,26,'expo'),(.12,26,'lin'),(.16,-18,'expo'),(.26,-18,'lin'),(.32,0,'out3'),(1.45,0)])
    hroll=T([(0,0),(.04,-12,'expo'),(.12,-10),(.16,14,'expo'),(.26,12),(.32,0,'out3'),(1.45,0)])
    sx=T([(0,0),(.12,6),(.45,20,'io3'),(.68,24,'in3'),(.80,55,'lin'),(.88,60,'expo'),(1.10,54),(1.26,-4,'out3'),(1.36,1),(1.45,0)])
    sz=T([(0,0),(.12,-4),(.45,-52,'io3'),(.68,-58,'in3'),(.80,58,'lin'),(.88,66,'expo'),(1.10,58),(1.26,-4,'out3'),(1.36,1),(1.45,0)])
    ex=T([(0,0),(.45,104,'io3'),(.68,112,'in3'),(.80,26,'lin'),(.88,20,'expo'),(1.10,24),(1.26,0,'out3'),(1.45,0)])
    ez=T([(0,0),(.45,40,'io3'),(.68,46,'in3'),(.80,0,'lin'),(1.45,0)])
    wx=T([(0,0),(.45,12),(.80,-10,'lin'),(.88,-16,'expo'),(1.10,-14),(1.26,0,'out3'),(1.45,0)])
    fn=T([(0,0),(.30,12),(.68,14),(.80,-18,'lin'),(.88,-20),(1.10,-18),(1.30,0,'out3'),(1.45,0)])
    rift=T([(0,0),(.22,0,'lin'),(.56,1,'in'),(.68,1.3,'lin'),(.70,0,'lin'),(1.45,0)])
    for f,t in c.frames():
        s=S(t);r=rift(t);j=lambda a,seed:a*r*noise(t,seed)
        y=crouch(t)-20*(1-s)+j(.5,1)
        c.k('Hips',f,[s,s,s],'scale')
        body(c,f,y,0,pitch=hp(t),yaw=hyaw(t),counter=.3)
        legs(c,f,min(y,0) if s>.5 else crouch(t),0,spread=4*T([(0,0),(.45,1),(1.1,1),(1.3,0)])(t))
        c.k('Chest',f,[cx(t)+j(3,2),cyaw(t)+j(3,3),j(3,4)])
        c.k('Head',f,[-.8*(cx(t)+hp(t))+6*T([(0,0),(.3,1),(1.26,1),(1.4,0)])(t)+j(5,5),hyw(t)+j(5,6),hroll(t)+j(4,7)])
        for side,sd in SIDES:
            c.k(side+'shoulder',f,[sx(t)+j(3,8+sd),0,sd*sz(t)+j(3,9+sd)])
            c.k(side+'elbow',f,[ex(t)+j(4,10+sd),0,sd*ez(t)])
            c.k(side+'wrist',f,[wx(t),0,0])
            fingers(c,f,t,side,lambda u:fn(u)+j(4,12),.02)
            rec=shiver(t,.88,.25,8,9)
            c.k(side+'crown',f,[rec+j(4,13),0,sd*(.6*rec+j(3,14))]);c.k(side+'spines',f,[.8*rec+j(4,15),0,sd*(.8*rec+j(3,16))])
        rec=shiver(t,.88,.25,8,9)
        c.k('Spinal growth',f,[-rec+j(4,17),0,0]);c.k('Central crystal',f,[rec+j(4,18),0,0])
        c.k('Central crystal',f,[1+.25*r]*3,'scale')
    secondary(c,.5)
    return c

# ---------------- roar: boss cinematic, 2.70 s ----------------
@clip
def roar():
    c=Clip('roar',2.70,'once')
    rf=T([(0,0),(.10,0,'lin'),(.36,3),(2.18,3,'lin'),(2.44,0),(2.70,0)])
    rl=T([(0,0),(.10,0,'lin'),(.22,3.5,'out'),(.34,0,'in3'),(2.18,0,'lin'),(2.31,2.5,'out'),(2.44,0,'in'),(2.70,0)])
    hy=T([(0,0),(.34,-2,'in3'),(.40,-3,'out'),(.62,-6.5,'io3'),(.70,-7,'lin'),(.84,1.0,'expo'),(1.95,.6,'lin'),(2.22,-3.5,'io3'),(2.45,-2.2),(2.70,0)])
    hp=T([(0,0),(.62,-10,'io3'),(.70,-11,'lin'),(.84,8,'expo'),(1.95,6,'lin'),(2.22,-6,'io3'),(2.70,0)])
    cx=T([(0,0),(.36,-8),(.62,-32,'io3'),(.70,-34,'lin'),(.84,28,'expo'),(.95,24),(1.95,22,'lin'),(2.22,-16,'io3'),(2.38,-10),(2.50,-15),(2.70,0)])
    hx=T([(0,0),(.36,6),(.62,24,'io3'),(.70,26,'lin'),(.82,34,'expo'),(1.95,30,'lin'),(2.22,14,'io3'),(2.70,0)])
    sx=T([(0,0),(.62,42,'io3'),(.70,44,'lin'),(.84,30,'expo'),(1.95,32,'lin'),(2.22,14,'io3'),(2.70,0)])
    sz=T([(0,0),(.62,-30,'io3'),(.70,-32,'lin'),(.84,86,'expo'),(.92,80),(1.95,82,'lin'),(2.22,12,'io3'),(2.70,0)])
    ex=T([(0,0),(.62,108,'io3'),(.70,112,'lin'),(.86,28,'expo'),(1.95,32,'lin'),(2.22,18),(2.70,0)])
    ez=T([(0,0),(.62,34,'io3'),(.70,36,'lin'),(.86,0,'expo'),(2.70,0)])
    wx=T([(0,0),(.62,14),(.88,-24,'expo'),(1.95,-20,'lin'),(2.30,0),(2.70,0)])
    fn=T([(0,0),(.40,14),(.72,14,'lin'),(.86,-12,'expo'),(1.0,10),(1.95,10,'lin'),(2.40,0)])
    scream=T([(0,0),(.80,0,'lin'),(.90,1),(1.70,1.15),(1.95,0)])
    flare=T([(0,0),(.70,0,'lin'),(.86,1,'expo'),(1.80,1,'lin'),(2.2,0)])
    heave=T([(0,0),(2.22,0,'lin'),(2.38,1),(2.50,.3),(2.70,0)])
    for f,t in c.frames():
        v=scream(t);tr=lambda a,hz,ph=0:a*v*sin(2*pi*hz*t+ph)
        stomp=shiver(t,.34,.25,1,10)
        y=hy(t)+.6*stomp+tr(.25,9.5)
        body(c,f,y,0,pitch=hp(t))
        legs(c,f,y,0,R=(rf(t),rl(t)),L=(0,0),spread=6*T([(0,0),(.6,1),(2.2,1),(2.70,0)])(t))
        c.k('Chest',f,[cx(t)+tr(1.8,13)+2*stomp-3*heave(t),0,tr(2,11,1)])
        c.k('Head',f,[hx(t)+tr(3,12,2)+4*stomp,tr(2,9),tr(3,14,1)])
        c.k('Exposed rib cage',f,[0,0,-.8*flare(t)+tr(.3,12)],'position')
        c.k('Exposed rib cage',f,[1+.05*flare(t)]*3,'scale')
        for side,s in SIDES:
            c.k(side+'shoulder',f,[sx(t)+tr(3,13,s),-s*6*flare(t),s*(sz(t)+tr(3,11,s+1))])
            c.k(side+'shoulder',f,[0,1.2*flare(t)-1.5*heave(t),0],'position')
            c.k(side+'elbow',f,[ex(t)+tr(4,12,s),0,s*ez(t)])
            c.k(side+'wrist',f,[wx(t)+tr(4,14,s),0,0])
            fingers(c,f,t,side,lambda u:fn(u)+4*scream(u)*sin(2*pi*15*u),.02)
            c.k(side+'crown',f,[-12*flare(t)+tr(5,10,s)+6*stomp,0,s*(-8*flare(t)+tr(4,12))])
            c.k(side+'spines',f,[-10*flare(t)+tr(5,11,s),0,s*(-14*flare(t)+tr(4,13))])
            drool_once(c,f,t,side,.86 if s>0 else .92)
        c.k('Spinal growth',f,[10*flare(t)+tr(5,12),0,0])
        c.k('Central crystal',f,[tr(4,13),0,tr(3,11)])
        c.k('Central crystal',f,[1+.28*flare(t)+.06*v*sin(2*pi*8*t)]*3,'scale')
    secondary(c,.5,drool_gain=1.2)
    return c

# ---------------- hurt: additive flinch, 0.50 s (no leg keys: it layers over walk/run) ----------------
@clip
def hurt():
    c=Clip('hurt',.50,'once')
    cx=T([(0,0),(.07,24,'expo'),(.13,20),(.24,-8,'out3'),(.34,-5),(.50,0)])
    hx=T([(0,0),(.06,30,'expo'),(.13,24),(.22,-14,'out3'),(.34,-8),(.50,0)])
    hz=T([(0,0),(.06,12,'expo'),(.14,-5),(.26,3),(.50,0)])
    hyw=T([(0,0),(.06,-8,'expo'),(.22,6),(.50,0)])
    sx=T([(0,0),(.07,-26,'expo'),(.14,-20),(.24,10,'out3'),(.34,4),(.50,0)])
    sz=T([(0,0),(.07,32,'expo'),(.14,28),(.26,4,'out3'),(.50,0)])
    ex=T([(0,0),(.09,22,'expo'),(.18,14),(.30,-4),(.50,0)])
    wx=T([(0,0),(.10,-18,'expo'),(.20,6),(.50,0)])
    fn=T([(0,0),(.08,-16,'expo'),(.20,-6),(.30,8),(.50,0)])
    hzp=T([(0,0),(.07,1.4,'expo'),(.20,.4),(.32,-.3),(.50,0)])
    hp=T([(0,0),(.07,5,'expo'),(.20,-2),(.50,0)])
    for f,t in c.frames():
        c.k('Hips',f,[0,0,hzp(t)],'position');c.k('Hips',f,[hp(t),0,0])
        c.k('Leg balance',f,[0,0,-hzp(t)],'position');c.k('Leg balance',f,[-hp(t),0,0])
        c.k('Chest',f,[cx(t),0,.4*hz(t)]);c.k('Head',f,[hx(t),hyw(t),hz(t)])
        for side,s in SIDES:
            c.k(side+'shoulder',f,[sx(t),0,s*sz(t)]);c.k(side+'elbow',f,[ex(t),0,0]);c.k(side+'wrist',f,[wx(t),0,0])
            fingers(c,f,t,side,fn,.015)
            r=shiver(t,.04,.4,7,10,s)
            c.k(side+'crown',f,[r,0,s*.6*r]);c.k(side+'spines',f,[.8*r,0,s*.8*r])
            c.k(side+'drool',f,[-.8*(cx(t-.06)+hx(t-.06))*T([(0,1),(.40,1),(.50,0)])(t)+shiver(t,.06,.4,10,8),0,s*shiver(t,.06,.4,6,7)])
        r=shiver(t,.04,.4,7,10)
        c.k('Spinal growth',f,[-r,0,0]);c.k('Central crystal',f,[r,0,0])
    return c

# ---------------- spawn: claws out of the ground, 3.2 s ----------------
SP=dict(right_break=.16,left_break=.61,heave=1.75,standing=2.10,slam=2.30,flare=2.56)
@clip
def spawn():
    c=Clip('spawn',3.2,'once')
    hy=T([(0,-80),(.10,-80,'lin'),(.22,-73,'expo'),(.40,-72),(1.0,-70),(1.30,-52,'io3'),(1.38,-55,'out'),(1.45,-54.5),
          (1.62,-50),(1.75,-46,'lin'),(2.10,1.5,'out3'),(2.18,1.8),(2.30,-3.8,'in3'),(2.36,-4.2,'out'),(2.50,-3),(2.80,-1),(3.20,0)])
    hp=T([(0,-20),(1.0,-24),(1.30,-30),(1.75,-28),(2.10,-6,'out3'),(2.30,-8),(2.8,0),(3.2,0)])
    fold=T([(0,1),(1.75,1,'lin'),(2.10,0,'out3'),(3.2,0)])
    cx=T([(0,-10),(1.0,-14),(1.30,-24),(1.75,-22),(2.10,12,'out3'),(2.30,-14,'in3'),(2.60,-4),(3.2,0)])
    hx=T([(0,26),(.6,20),(1.0,30),(1.38,12),(1.62,28),(1.75,26),(2.10,-8,'out3'),(2.30,18),(2.60,6),(3.2,0)])
    hroll=T([(0,0),(2.5,0,'lin'),(2.68,18,'out3'),(2.95,15),(3.2,0)])
    def arm(d,a0):
        return dict(
          sx=T([(0,a0),(.10+d,175 if d==0 else 130),(.22+d,184,'expo'),(.30+d,178),(.40+d,124,'in3'),(.45+d,120,'out'),(1.0,112),
                (1.30,84,'io3'),(1.38,90),(1.75,70),(2.10,-14,'out3'),(2.30,8),(2.55,-6),(2.85,-4),(3.2,0)]),
          sz=T([(0,8),(.22+d,4),(.40+d,16),(1.75,22),(2.10,42,'out3'),(2.35,14),(2.55,34),(2.85,30),(3.2,0)]),
          ex=T([(0,60),(.10+d,64),(.22+d,0,'expo'),(.40+d,20),(1.30,36),(1.75,28),(2.10,20),(2.4,10),(3.2,0)]),
          wx=T([(0,0),(.22+d,-20,'expo'),(.40+d,30,'in3'),(1.75,24),(2.10,-10),(2.6,0),(3.2,0)]),
          fn=T([(0,10),(.10+d,10),(.22+d,-22,'expo'),(.36+d,-20),(.42+d,14,'in3'),(1.75,14),(2.05,-14,'out3'),(2.4,4),(2.8,-6),(3.2,0)]))
    arms={'Right ':arm(0,150),'Left ':arm(.45,30)}
    flare=T([(0,0),(2.40,0,'lin'),(2.56,1,'expo'),(2.80,.5),(3.2,0)])
    for f,t in c.frames():
        y=hy(t);fo=fold(t)
        strain=T([(0,0),(1.0,0,'lin'),(1.1,1),(1.75,1,'lin'),(1.8,0)])(t)
        st=lambda a,ph:a*strain*sin(2*pi*11*t+ph)
        land=shiver(t,2.30,.3,1,10)
        c.k('Hips',f,[0,y+.6*land,0],'position');c.k('Hips',f,[hp(t)+st(2,0),0,st(2,1)])
        w=1-fo
        c.k('Leg balance',f,[-hp(t)*w,0,0])
        th,shn,an=ik(min(1.8,max(y,-6)))
        for side,s in SIDES:
            spr=4*w*T([(0,0),(2.0,1),(2.8,1),(3.2,0)])(t)
            c.k(side+'thigh',f,[th+60*fo,0,s*spr]);c.k(side+'shin',f,[shn-95*fo,0,0]);c.k(side+'ankle',f,[an+35*fo,0,-s*spr])
        c.k('Chest',f,[cx(t)+st(3,2)+4*land,0,st(3,3)])
        c.k('Head',f,[hx(t)+st(4,4)+6*land,0,hroll(t)+st(3,5)])
        for side,s in SIDES:
            a=arms[side]
            c.k(side+'shoulder',f,[a['sx'](t)+st(3,s),0,s*a['sz'](t)])
            c.k(side+'elbow',f,[a['ex'](t)+st(4,s+1),0,0]);c.k(side+'wrist',f,[a['wx'](t),0,0])
            fingers(c,f,t,side,a['fn'],.02)
            r=-14*flare(t)+shiver(t,2.30,.3,8,9)
            c.k(side+'crown',f,[r,0,s*.7*r]);c.k(side+'spines',f,[.8*r,0,s*(.8*r-6*flare(t))])
        c.k('Spinal growth',f,[10*flare(t)-shiver(t,2.30,.3,8,9),0,0])
        c.k('Central crystal',f,[1+.3*flare(t)]*3,'scale')
    secondary(c,.4)
    return c

# ---------------- death: stagger, knee drop, face-first crash (holds), 2.9 s ----------------
DSX,DSZ=114,66
DCX=16
KSX=30
DT=dict(knees=1.05,crash=2.15,still=2.60)
KNEEL=dict(th=8,sh=-104,an=96,hy=-12.2)
@clip
def death():
    c=Clip('death',2.9,'hold')
    rf=T([(0,0),(.12,0,'lin'),(.32,-6),(2.9,-6,'lin')]);rl=T([(0,0),(.12,0,'lin'),(.22,3,'out'),(.32,0,'in'),(2.9,0)])
    lf=T([(0,0),(.38,0,'lin'),(.56,-3),(2.9,-3,'lin')]);ll=T([(0,0),(.38,0,'lin'),(.47,2,'out'),(.56,0,'in'),(2.9,0)])
    fw=T([(0,0),(.10,-3,'expo'),(.40,-4.5),(.70,-3.5),(.80,-3)])
    hy0=T([(0,0),(.10,.6,'expo'),(.40,-1.5),(.70,-1.2),(.80,-1.5)])
    kneel=T([(0,0),(.80,0,'lin'),(1.05,1,'in3'),(2.9,1,'lin')])
    kj=T([(0,0),(1.05,0,'lin'),(1.08,-.9,'out'),(1.16,0),(1.5,0,'lin'),(1.7,0),(2.9,0)])
    tip=T([(0,0),(1.50,0,'lin'),(1.62,-.08),(2.15,1,'in3'),(2.24,.9,'out3'),(2.34,1,'in3'),(2.42,.965),(2.50,1),(2.60,.99),(2.9,.99,'lin')])
    fin=dict(hp=-82,hy=-9,lb=60,roll=12,yaw=10,shin=24)
    cx=T([(0,0),(.10,30,'expo'),(.25,24),(.45,28),(.70,20),(.80,18),(1.05,-6,'in3'),(1.15,-20),(1.50,-18),(2.15,DCX,'in3'),(2.9,DCX,'lin')])
    hx=T([(0,0),(.09,42,'expo'),(.30,36),(.60,40),(.80,30),(1.10,-10,'in3'),(1.20,-30),(1.50,-32),(2.15,-5,'in3'),(2.24,5),(2.34,-7),(2.6,-5),(2.9,-5,'lin')])
    hyw=T([(0,0),(1.5,0,'lin'),(2.15,34,'in3'),(2.9,34,'lin')])
    hrl=T([(0,0),(1.5,0,'lin'),(2.15,30,'in3'),(2.24,24),(2.34,32),(2.9,32,'lin')])
    sx=T([(0,0),(.12,64,'expo'),(.30,58),(.80,56),(1.05,KSX,'in3'),(1.12,KSX+16,'out'),(1.22,KSX+6),(1.50,KSX+8),(2.15,DSX,'in3'),(2.24,DSX-10,'out3'),(2.34,DSX+3,'in3'),(2.6,DSX),(2.9,DSX,'lin')])
    sz=T([(0,0),(.12,-36,'expo'),(.80,-34),(1.05,8,'in3'),(1.50,10),(2.15,DSZ,'in3'),(2.9,DSZ,'lin')])
    ex=T([(0,0),(.14,100,'expo'),(.80,96),(1.05,12,'in3'),(1.15,24),(1.50,18),(2.15,24),(2.9,22,'lin')])
    ez=T([(0,0),(.14,36,'expo'),(.80,34),(1.05,0,'in3'),(2.9,0)])
    fn=T([(0,0),(.12,14,'expo'),(.80,14),(1.10,4),(2.15,4),(2.20,12,'expo'),(2.30,0),(2.40,8),(2.6,6),(2.9,6,'lin')])
    agony=T([(0,0),(.10,1,'lin'),(.80,.35),(1.0,0),(2.9,0)])
    for f,t in c.frames():
        a=agony(t);tr=lambda amp,hz,ph=0:amp*a*sin(2*pi*hz*t+ph)
        k=kneel(t);u=tip(t)
        crash=shiver(t,2.15,.4,1,9)+shiver(t,1.05,.3,.6,10)
        # legs: IK stagger blended into the kneel
        y0=hy0(t);ff=fw(t)
        for (side,s),(F_,L_) in zip(SIDES,((rf(t),rl(t)),(lf(t),ll(t)))):
            th,sh,an=ik(y0,L_,ff-F_)
            c.k(side+'thigh',f,[th+(KNEEL['th']-th)*k,0,s*6*k]);c.k(side+'shin',f,[sh+(KNEEL['sh']-sh)*k+fin['shin']*u,0,0])
            c.k(side+'ankle',f,[an+(KNEEL['an']-an)*k,0,-s*6*k])
        hy=y0+(KNEEL['hy']-y0)*k+kj(t)+(fin['hy']-KNEEL['hy'])*u+.8*crash
        hp=fin['hp']*u+tr(3,10)
        c.k('Hips',f,[0,hy,-ff*(1-k)],'position')
        c.k('Hips',f,[hp,fin['yaw']*u,fin['roll']*u])
        c.k('Leg balance',f,[-hp+fin['lb']*u,-fin['yaw']*u,-fin['roll']*u*.5])
        c.k('Chest',f,[cx(t)+tr(4,12)+3*crash,0,tr(3,11,1)])
        c.k('Head',f,[hx(t)+tr(6,13,2)+5*crash,hyw(t)+tr(4,9),hrl(t)+tr(5,10,1)])
        for side,s in SIDES:
            c.k(side+'shoulder',f,[sx(t)+tr(4,12,s)+4*crash,0,s*sz(t)])
            c.k(side+'elbow',f,[ex(t)+tr(5,13,s),0,s*ez(t)])
            c.k(side+'wrist',f,[T([(0,0),(.14,-14,'expo'),(1.05,0),(2.15,10),(2.9,8,'lin')])(t),0,0])
            fingers(c,f,t,side,fn,.03)
            r=shiver(t,2.15,.45,10,9,s)+shiver(t,1.05,.3,6,10)+tr(4,11,s)
            c.k(side+'crown',f,[r,0,s*.6*r]);c.k(side+'spines',f,[.8*r,0,s*.8*r])
            c.k(side+'drool',f,[T([(0,0),(.1,-30,'expo'),(.8,-20),(1.2,30),(2.15,85,'in3'),(2.9,88,'lin')])(t)+shiver(t,2.15,.4,10,8),0,0])
            drool_once(c,f,t,side,1.07)
            pool=T([(0,0),(2.0,0,'lin'),(2.3,1)])(t)          # strands puddle once the face hits the dirt
            if pool>0:put_drool(c,f,1-.6*pool,1-pool,0,side)
        r=shiver(t,2.15,.45,10,9)+tr(4,12)
        c.k('Spinal growth',f,[-r,0,0]);c.k('Central crystal',f,[r,0,0])
        c.k('Central crystal',f,[1-.25*T([(0,0),(2.15,0,'lin'),(2.6,1),(2.9,1,'lin')])(t)]*3,'scale')
    return c

# =====================================================================================
# ---------------- vortex: Phase 2 Crystal Vortex Pull -> 360 deg Crystal Nova, 2.60 s ----------------
VX=dict(l_plant=.18,anchor=.30,pull=.45,crunch=1.65,nova=1.80,reverb_end=2.05,end=2.60)
def legs_spread(c,f,hy,R,L,fwd=0):
    """Per-side (sideways foot offset px, lift). Spread angle is solved each frame so a planted foot keeps its spot."""
    for (side,s),(off,lift) in zip(SIDES,(R,L)):
        d=19+hy;sp=math.atan(off/d);comp=d-d/cos(sp)
        th,sh,an=ik(hy,lift+comp,fwd)
        c.k(side+'thigh',f,[th,0,s*degrees(sp)]);c.k(side+'shin',f,[sh,0,0]);c.k(side+'ankle',f,[an,0,-s*degrees(sp)])
@clip
def vortex():
    c=Clip('vortex',2.60,'once');N=VX['nova']
    SP=2.8
    lsp=T([(0,0),(.02,0,'lin'),(.18,SP),(2.20,SP,'lin'),(2.36,0),(2.60,0)])
    llf=T([(0,0),(.02,0,'lin'),(.10,2.5,'out'),(.18,0,'in3'),(2.20,0,'lin'),(2.28,2,'out'),(2.36,0,'in'),(2.60,0)])
    rsp=T([(0,0),(.14,0,'lin'),(.30,SP),(2.36,SP,'lin'),(2.52,0),(2.60,0)])
    rlf=T([(0,0),(.14,0,'lin'),(.22,4.5,'out'),(.30,0,'in3'),(2.36,0,'lin'),(2.44,2.5,'out'),(2.52,0,'in'),(2.60,0)])
    hy=T([(0,0),(.16,-1.5),(.30,-5.5,'in3'),(.34,-6.6,'out'),(.45,-5.6),(1.05,-6.3),(1.65,-7.2),(1.78,-10,'in3'),(N,-10,'lin'),
          (1.86,1.0,'expo'),(2.05,.5),(2.32,-3.0,'io3'),(2.60,0)])
    hp=T([(0,0),(.30,1),(.45,5),(1.05,1),(1.65,-4),(1.78,-7,'in3'),(N,-7,'lin'),(1.86,10,'expo'),(1.90,11,'out'),(2.05,9),(2.32,-2,'io3'),(2.60,0)])
    cx=T([(0,0),(.30,-4),(.45,18,'out'),(1.05,8),(1.65,-10),(1.78,-22,'in3'),(N,-22,'lin'),(1.86,32,'expo'),(1.89,36,'out'),(2.05,28),(2.32,-7,'io3'),(2.46,-4),(2.60,0)])
    hx=T([(0,0),(.30,6),(.45,24,'out'),(1.05,14),(1.65,4),(1.78,-14,'in3'),(N,-14,'lin'),(1.85,34,'expo'),(1.88,38,'out'),(2.05,30),(2.32,-6,'io3'),(2.60,0)])
    sx=T([(0,0),(.12,-10),(.45,25,'out3'),(.80,45),(1.15,65),(1.45,78),(1.65,82),(1.78,74,'in3'),(N,74,'lin'),
          (1.86,18,'expo'),(1.90,14,'out'),(2.05,20),(2.35,8,'io3'),(2.60,0)])
    sz=T([(0,0),(.12,20),(.45,125,'out3'),(.80,96),(1.15,56),(1.45,6),(1.65,-16),(1.78,-34,'in3'),(N,-34,'lin'),
          (1.86,100,'expo'),(1.90,106,'out'),(2.05,92),(2.35,30,'io3'),(2.60,0)])
    sy=T([(0,0),(1.78,0),(N,0,'lin'),(1.86,-14,'expo'),(2.05,-10),(2.35,0,'io3'),(2.60,0)])
    ex=T([(0,0),(.12,30),(.45,18,'out3'),(.80,36),(1.15,56),(1.45,80),(1.65,96),(1.78,120,'in3'),(N,120,'lin'),
          (1.85,6,'expo'),(1.88,2,'out'),(2.05,10),(2.35,24,'io3'),(2.60,0)])
    wx=T([(0,0),(.45,-18,'out3'),(1.05,6),(1.65,20),(1.78,30,'in3'),(N,30,'lin'),(1.86,-26,'expo'),(2.05,-20),(2.40,0,'io3'),(2.60,0)])
    fn=T([(0,0),(.45,-18,'out3'),(.70,-12),(1.10,6),(1.65,18),(1.78,24,'in3'),(N,24,'lin'),(1.85,-16,'expo'),(2.05,-12),(2.45,0),(2.60,0)])
    pull=T([(0,0),(.45,0,'lin'),(.55,.3),(1.65,1,'in'),(1.78,1.25),(N,1.25,'lin'),(1.81,0,'lin'),(2.60,0)])
    tap=T([(0,0),(.20,.3),(.45,1,'out'),(1.65,1.15),(1.78,.8,'in3'),(N,.8,'lin'),(1.85,2.2,'expo'),(2.05,1.6),(2.40,0,'io3'),(2.60,0)])
    for f,t in c.frames():
        v=pull(t);tr=lambda a,hz,ph=0:a*v*sin(2*pi*hz*t+ph)
        bl=lambda a,hz=12,ph=0:shiver(t,N,.27,a,hz,ph)
        stomp=shiver(t,.30,.25,1,10);step=shiver(t,.18,.15,.4,10)
        y=hy(t)+.7*stomp+step+tr(.22,10)+bl(.8,9)
        body(c,f,y,0,pitch=hp(t)+tr(.6,8,1)+bl(2,10))
        legs_spread(c,f,y,R=(rsp(t),rlf(t)),L=(lsp(t),llf(t)))
        c.k('Chest',f,[cx(t)+tr(2,13)+2.5*stomp+bl(4,12),tr(1.2,9,2),tr(1.6,11,1)+bl(2.5,11,1)])
        c.k('Head',f,[hx(t)+tr(3,14,2)+4*stomp+bl(6,13,2),tr(2,10),tr(2.5,12,1)+bl(3,10)])
        c.k('Exposed rib cage',f,[0,0,-.6*tap(t)+tr(.35,15)+bl(.6,12)],'position')
        c.k('Exposed rib cage',f,[1+.03*tap(t)+tr(.012,15,1)]*3,'scale')
        for side,s in SIDES:
            c.k(side+'shoulder',f,[sx(t)+tr(3,13,s)+bl(5,12,s),s*sy(t)+tr(2,11,s+1),s*(sz(t)+tr(3,12,s+2)+bl(5,11,s))])
            c.k(side+'shoulder',f,[0,.8*tap(t)-1.2*v*(t>1.4)*min(1,(t-1.4)/.25)+tr(.15,16,s),0],'position')
            c.k(side+'elbow',f,[ex(t)+tr(4,14,s)+bl(6,13,s+1),0,0])
            c.k(side+'wrist',f,[wx(t)+tr(4,15,s+2)+bl(5,12),0,0])
            fingers(c,f,t,side,lambda u:fn(u)+5*pull(u)*sin(2*pi*16*u+s),.02)
            c.k(side+'crown',f,[-9*tap(t)+tr(5,11,s)+6*stomp+bl(10,9,s),0,s*(-7*tap(t)+tr(4,13)+bl(7,9))])
            c.k(side+'spines',f,[-8*tap(t)+tr(5,12,s)+bl(9,10,s+1),0,s*(-10*tap(t)+tr(4,14)+bl(8,10,1))])
            drool_once(c,f,t,side,1.82 if s>0 else 1.84)
        c.k('Spinal growth',f,[9*tap(t)+tr(5,13)-bl(9,9),0,tr(2,11)])
        c.k('Central crystal',f,[tr(4,14)+bl(7,10),0,tr(3,12)+bl(4,11,1)])
        c.k('Central crystal',f,[1+.12*tap(t)+.05*v*sin(2*pi*9*t)]*3,'scale')
    secondary(c,.55,drool_gain=1.2)
    return c

# ---------------- throw_barrage: 6 back-spike plucks/throws R-L-R-L-R-L, 3.20 s ----------------
# (pluck, release, hand side, intensity); release = end of the whip, fingers open 0.02 s later
BAR=[(.28,.55,1,1.0),(.55,.95,-1,1.0),(.95,1.35,1,1.06),(1.35,1.75,-1,1.10),(1.75,2.15,1,1.15),(2.15,2.60,-1,1.35)]
@clip
def throw_barrage():
    L=3.20;c=Clip('throw_barrage',L,'once')
    arm={1:dict(sx=[(0,0)],sz=[(0,0)],ex=[(0,0)],wx=[(0,0)],fn=[(0,0)]),-1:dict(sx=[(0,0)],sz=[(0,0)],ex=[(0,0)],wx=[(0,0)],fn=[(0,0)])}
    def put(side,t,vals,e='io3'):
        for k,v in zip(('sx','sz','ex','wx'),vals):arm[side][k].append((t,v,e))
    put(-1,.30,(36,8,24,0),'io')                      # left guard until its first reach
    arm[-1]['fn'].append((.30,0))
    for p,r,s,k in BAR:
        fin=k>1.3;A=arm[s]
        put(s,p-.04,(196,14,66,26));A['fn'].append((p-.04,-16,'out'))
        put(s,p,(204,18,72,34),'out');A['fn'].append((p,18,'out'))
        put(s,p+.07,(194,16,64,30),'out')
        put(s,r-.10,((214,30,80,36) if fin else (205,24,74,32)),'io3')
        A['fn'].append((r,18,'lin'))
        put(s,r,(THR+40*k,4,-4,-24),'inexpo');A['fn'].append((r+.03,-18,'expo'))
        put(s,r+.08,(THR*min(k,1.15),-26*k,6,10),'out');A['fn'].append((r+.10,-12))
    put(1,2.45,(30,0,14,0),'io3');put(1,2.60,(44,6,40,10),'inexpo');put(1,2.75,(40,4,34,8),'out');put(1,L,(0,0,0,0),'io3')
    put(-1,2.90,(34,-8,12,0),'io3');put(-1,L,(0,0,0,0),'io3')
    for s in (1,-1):arm[s]['fn']+=[(2.95,0),(L,0)]
    F={s:{k:T(v) for k,v in arm[s].items()} for s in arm}
    # torso: alternate twist, snapping on every release
    cy=[(0,0),(.28,-24),(.45,-32)];cxk=[(0,0),(.24,-2),(.45,6)];hyk=[(0,0),(.14,-2),(.24,-4.2,'in3'),(.30,-4.6,'out'),(.45,-3.8)]
    hpk=[(0,0),(.45,3)];fwk=[(0,0),(.45,-.8)]
    for i,(p,r,s,k) in enumerate(BAR):
        fin=k>1.3
        if fin:cy.append((r-.10,-s*40));cxk.append((r-.10,12));hyk.append((r-.10,-5));hpk.append((r-.10,5));fwk.append((r-.10,-1.5))
        elif i:cy.append((r-.10,-s*30*k));cxk.append((r-.10,6));hyk.append((r-.10,-4));hpk.append((r-.10,3));fwk.append((r-.10,-.8))
        cy+=[(r,s*(46 if fin else 34*k),'inexpo'),(r+.06,s*(50 if fin else 38*k),'out')]
        cxk+=[(r,-(28 if fin else 18*k),'inexpo'),(r+.05,-(31 if fin else 20*k),'out')]
        hyk+=[(r+.04,-(7.5 if fin else 5.5*k),'inexpo'),(r+.18,-4.0)]
        hpk+=[(r,-(9 if fin else 6*k),'inexpo')];fwk+=[(r,2.2 if fin else 1.5,'inexpo')]
        if not fin:cy.append((r+.20,s*30*k));cxk.append((r+.20,-6))
    cy+=[(2.85,-26),(L,0,'io3')];cxk+=[(2.80,-12),(2.92,-3),(3.04,-8),(L,0)]
    hyk+=[(2.80,-4.5),(2.95,-2.5),(L,0)];hpk+=[(2.85,-4),(L,0,'io3')];fwk+=[(2.85,1),(L,0,'io3')]
    cyaw,cx,hy,hp,fw=T(cy),T(cxk),T(hyk),T(hpk),T(fwk)
    roar=T([(0,0),(2.58,0,'lin'),(2.64,1,'expo'),(2.85,1,'lin'),(3.05,0)])
    lsp=T([(0,0),(.02,0,'lin'),(.14,2.6),(2.98,2.6,'lin'),(3.12,0),(L,0)])
    llf=T([(0,0),(.02,0,'lin'),(.08,2.5,'out'),(.14,0,'in3'),(2.98,0,'lin'),(3.05,2,'out'),(3.12,0,'in'),(L,0)])
    rsp=T([(0,0),(.10,0,'lin'),(.24,2.6),(2.86,2.6,'lin'),(3.00,0),(L,0)])
    rlf=T([(0,0),(.10,0,'lin'),(.17,3.5,'out'),(.24,0,'in3'),(2.86,0,'lin'),(2.93,2,'out'),(3.00,0,'in'),(L,0)])
    for f,t in c.frames():
        rel=sum(shiver(t,r,.2,1.3 if k>1.3 else k,12,i) for i,(p,r,s,k) in enumerate(BAR))
        plk={s:sum(shiver(t,p,.22,1,10) for p,r,ss,k in BAR if ss==s) for s in (1,-1)}
        stomp=shiver(t,.24,.22,1,10)
        hyw=.55*cyaw(t-.02)
        y=hy(t)+.5*stomp+.3*rel
        body(c,f,y,fw(t),pitch=hp(t),yaw=hyw)
        legs_spread(c,f,y,R=(rsp(t),rlf(t)),L=(lsp(t),llf(t)),fwd=fw(t))
        v=roar(t);rt=lambda a,hz,ph=0:a*v*sin(2*pi*hz*t+ph)
        c.k('Chest',f,[cx(t)+2*rel+2*stomp+rt(1.5,12),cyaw(t)-hyw+1.5*rel,.12*cyaw(t)+rt(1.5,11,1)])
        c.k('Head',f,[-.7*(cx(t)+hp(t))+3*rel+18*v+rt(3,13,2),-.85*cyaw(t-.03),rt(3,14,1)])
        c.k('Exposed rib cage',f,[0,0,.5*rel+rt(.3,12)],'position')
        for side,s in SIDES:
            A=F[s]
            c.k(side+'shoulder',f,[A['sx'](t)+3*plk[s],0,s*A['sz'](t)])
            c.k(side+'shoulder',f,[0,1.2*max(0,(A['sx'](t)-120)/90),0],'position')
            c.k(side+'elbow',f,[A['ex'](t)+4*rel,0,0])
            c.k(side+'wrist',f,[A['wx'](t),0,0])
            fingers(c,f,t,side,A['fn'],.015)
            c.k(side+'spines',f,[-9*plk[s]-2*plk[-s],0,s*(-12*plk[s]-3*plk[-s])])
            c.k(side+'crown',f,[-5*plk[s]+3*rel,0,s*(-4*plk[s]+2*rel)])
            drool_once(c,f,t,side,2.62 if s<0 else 2.64)
        pl=plk[1]+plk[-1]
        c.k('Spinal growth',f,[8*pl+2*rel,0,4*(plk[1]-plk[-1])])
        c.k('Central crystal',f,[-6*pl,0,3*(plk[-1]-plk[1])])
        c.k('Central crystal',f,[1+.06*pl]*3,'scale')
    secondary(c,.55,drool_gain=1.1)
    return c

def tol(ch):return {'rotation':.05,'position':.01,'scale':.002}[ch]
def reduce(vals,eps):
    """Keep only the keys linear interpolation can't reproduce (always keeps the ends)."""
    n=len(vals);keep=[0];a=0
    V=np.array(vals)
    while a<n-1:
        b=a+1
        while b+1<n:
            seg=V[a:b+2];u=np.linspace(0,1,len(seg))[:,None]
            if np.abs(seg-(V[a]+(V[b+1]-V[a])*u)).max()>eps:break
            b+=1
        keep.append(b);a=b
    return keep
def build(c):
    a=dict(name=c.name,loop=c.loop,override=False,length=c.L,snapping=FPS,
           uuid=str(uuid.uuid5(uuid.NAMESPACE_DNS,'mutant-zombie.'+c.name)),animators={})
    for (bone,ch),vals in c.tr.items():
        assert all(v is not None for v in vals),(c.name,bone,ch)
        if c.loop=='loop':
            assert np.abs(np.array(vals[0])-np.array(vals[-1])).max()<2e-3,('seam',c.name,bone,ch,vals[0],vals[-1])
            vals[-1]=vals[0]
        else:   # fade tiny lag residue (<0.5) so clips start/end exactly at rest
            rest=np.array([1.,1,1] if ch=='scale' else [0.,0,0]);V=np.array(vals);n=6
            ends=([0] if c.name!='spawn' else [])+([len(V)-1] if c.loop=='once' else [])
            for e in ends:
                r=V[e]-rest;assert np.abs(r).max()<.5,('residue',c.name,bone,ch,e,r)
                for i in range(n):
                    j=e+i if e==0 else e-i;V[j]-=r*(1-i/n)
            vals=[list(v) for v in V]
        ks=a['animators'].setdefault(G[bone]['uuid'],dict(name=bone,type='bone',keyframes=[]))['keyframes']
        for i in reduce(vals,tol(ch)):
            ks.append(dict(channel=ch,time=round(i/FPS,4),uuid=str(uuid.uuid4()),interpolation='linear',
                           data_points=[dict(zip('xyz',[str(round(x,3)+0.0) for x in vals[i]]))]))
    return a
def check(c,a):
    rest=lambda ch:1. if ch=='scale' else 0.
    for an in a['animators'].values():
        for ch in {k['channel'] for k in an['keyframes']}:
            ks=sorted([k for k in an['keyframes'] if k['channel']==ch],key=lambda k:k['time'])
            assert ks[0]['time']==0 and abs(ks[-1]['time']-c.L)<1e-6
            v=lambda k:[float(x) for x in k['data_points'][0].values()]
            if c.loop=='loop':assert v(ks[0])==v(ks[-1])
            if c.name!='spawn' and c.loop!='loop':assert all(abs(x-rest(ch))<1e-3 for x in v(ks[0])),(c.name,an['name'],ch,v(ks[0]))
            if c.loop=='once':assert all(abs(x-rest(ch))<1e-3 for x in v(ks[-1])),(c.name,an['name'],ch,v(ks[-1]))

ORDER=['idle','walk','run','attack','attack_cleave','attack_uppercut','throw','teleport','roar','hurt','look_at_target','spawn','death','vortex','throw_barrage']
args=[x for x in sys.argv[1:] if x!='--write'];WRITE='--write' in sys.argv or not args
only=args or list(CLIPS)
frozen={x['name']:json.dumps(x,sort_keys=True) for x in m['animations'] if x['name'] not in only}
for name in only:
    c=CLIPS[name]();a=build(c);check(c,a)
    m['animations']=[x for x in m['animations'] if x['name']!=name]+[a]
    t0=2.1 if name=='spawn' else 0
    low=fk.lowest(m,a,step=1/40,t0=t0)[:3]
    nk=sum(len(an['keyframes']) for an in a['animators'].values())
    print(f'{name:16s} {c.L:5.2f}s keys {nk:5d}  lowest',[(k,round(v[0],2),round(v[1],3)) for k,v in low])
assert digest()==before
assert all(json.dumps(x,sort_keys=True)==frozen[x['name']] for x in m['animations'] if x['name'] in frozen)
m['animations'].sort(key=lambda x:ORDER.index(x['name']))
names=[x['name'] for x in m['animations']];assert names==[n for n in ORDER if n in names]
if WRITE:
    p.write_text(json.dumps(m,separators=(',',':')))
    print('written',p.stat().st_size,len(names),'animations')
