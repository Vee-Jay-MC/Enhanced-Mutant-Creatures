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

# ---------------- melee ----------------
@clip
def attack():
    """Two-fist ground slam. At 0.75x playback, impact and recovery end are ticks 16 and 36."""
    from scipy.interpolate import PchipInterpolator
    c=Clip('attack',1.35,'once')
    # Time, hips Y/advance/pitch, chest pitch, head pitch, shoulder pitch/flare,
    # elbow, wrist. The hips reverse before the hands finish rising.
    poses=np.array([
        (0,0,0,0,0,0,0,0,0,0),
        (.10,-2.6,.4,-3,-7,8,-9,9,15,-5),
        (.20,-1.6,-.3,0,0,2,34,24,33,-9),
        (.30,.7,-1,4,10,-8,103,25,36,-6),
        (.39,1.7,-1.6,7,16,-13,143,16,32,0),
        (.44,1.4,-1.4,6,15,-12,148,14,34,4),
        (.49,-.6,-.2,1,7,-5,145,13,31,5),
        (.54,-3.8,1.8,-6,-10,6,123,10,20,4),
        (.575,-6.2,3.2,-11,-25,18,96,5,10,2),
        (.60,-7.5,3,-14,-34,25,73,-2,14,0),
        (.65,-9,3.1,-17,-40,31,71,-2,34,0),
        (.725,-8.4,3.1,-16,-38,36,70.85,-2,28,0),
        (.825,-8.5,3.1,-16,-38,39,71,-2,28,0),
        (.90,-7.7,3,-14,-34,37,72.8,-2,15,0),
        (1.00,-5.4,2.5,-9,-24,27,61,5,8,-4),
        (1.13,-2.1,1,-3,-10,11,28,8,12,-7),
        (1.27,-.2,.1,0,-1,1,2,3,4,-2),
        (1.35,0,0,0,0,0,0,0,0,0)],float)
    pose=PchipInterpolator(poses[:,0],poses[:,1:])
    # Compensate for the torso continuing down after the fists plant.
    plant=T([(0,0),(.60,0),(.625,2.4),(.65,0),(.825,0),(.875,.8),(.925,0)])
    step=T([(0,0),(.32,0),(.55,7),(.94,7),(1.23,0)])
    lift=T([(0,0),(.32,0),(.435,2.4),(.55,0),(.94,0),(1.085,2.5),(1.23,0)])
    curl=T([(0,0),(.23,-10),(.46,17),(.55,22),(.90,22),(1.23,0)])
    flare=T([(0,0),(.36,1),(.48,1),(.62,0)])
    for f,t in c.frames():
        y,fw,hp,cx,hx,sx,sz,ex,wx=pose(t)
        body(c,f,y,fw,pitch=hp)
        legs(c,f,y,fw,L=(step(t),lift(t)))
        c.k('Chest',f,[cx,0,0])
        shock=shiver(t,.60,.28,8,8)
        c.k('Head',f,[hx-.4*shock,0,0])
        c.k('Exposed rib cage',f,[0,0,.055*shock],'position')
        v=flare(t)
        for side,s in SIDES:
            c.k(side+'shoulder',f,[sx+plant(t),0,s*sz])
            c.k(side+'elbow',f,[ex,0,0])
            c.k(side+'wrist',f,[wx,0,0])
            fingers(c,f,t,side,curl)
            c.k(side+'crown',f,[-10*v+shock,0,s*(-6*v+.6*shock)])
            c.k(side+'spines',f,[-8*v+.8*shock,0,s*(-10*v+.8*shock)])
            drool_once(c,f,t,side,.39)
        c.k('Spinal growth',f,[8*v-shock,0,0])
        c.k('Central crystal',f,[-6*v+.8*shock,0,0])
        c.k('Central crystal',f,[1+.2*v]*3,'scale')
    secondary(c,.6)
    return c

@clip
def attack_cleave():
    """Right-arm cleave. The hips lead the claw through center at 0.60 s."""
    from scipy.interpolate import PchipInterpolator
    c=Clip('attack_cleave',1.6,'once')
    def poses(rows):
        a=np.array(rows,float)
        return PchipInterpolator(a[:,0],a[:,1:])
    # time, sink, advance, weight shift, hip turn, chest turn, forward tilt, bank
    trunk=poses([
        (0,0,0,0,0,0,0,0),
        (.12,-1.6,-.3,-.6,-7,-6,-5,-2),
        (.30,-3.8,-2,-2.6,-21,-24,-3,-4),
        (.375,-4.1,-2,-2.8,-23,-27,-2,-4),
        (.45,-3.7,-1.3,-2,-12,-24,-3,-3),
        (.525,-3,1,0,6,-9,-8,-2),
        (.60,-4.5,3.6,1.8,18,8,-13,-3),
        (.65,-5.9,4.3,2.5,21,13,-16,-3),
        (.775,-6.3,4.6,3,26,30,-18,-2),
        (.90,-6,4.3,2.7,25,34,-19,0),
        (1.04,-5.4,3.7,2,22,35,-18,4),
        (1.25,-3.4,1.8,.8,10,16,-11,2),
        (1.48,-.6,.2,0,1,1,-2,0),
        (1.60,0,0,0,0,0,0,0)])
    # Right shoulder XYZ, elbow, wrist, fingers. Load wide, then extend and rake across.
    strike=poses([
        (0,0,0,0,0,0,0),
        (.12,-9,0,14,14,-4,-4),
        (.30,-26,0,49,33,-14,-13),
        (.40,-29,0,51,38,-18,-17),
        (.475,-18,2,49,35,-19,-18),
        (.525,10,7,43,25,-16,-16),
        (.575,50,13,19,10,-9,-10),
        (.60,63,13,4,5,-4,-3),
        (.625,62,15,1,9,4,9),
        (.70,57,36,-8,13,12,17),
        (.80,49,49,-11,19,16,18),
        (.94,42,46,-10,24,12,14),
        (1.12,32,34,-6,22,5,6),
        (1.33,13,8,3,12,-4,-3),
        (1.48,-3,0,2,4,-2,0),
        (1.60,0,0,0,0,0,0)])
    # Left arm braces during the load and pulls back against the strike.
    brace=poses([
        (0,0,0,0),(.20,-6,-4,23),(.37,-14,-4,38),
        (.46,-13,-9,33),(.60,-17,-25,22),(.74,-34,-29,19),
        (.93,-20,-26,20),(1.10,-4,-23,23),(1.28,6,-6,10),(1.60,0,0,0)])
    step=T([(0,0),(.32,0),(.55,7),(1.1,7),(1.4,0)])
    lift=T([(0,0),(.32,0),(.44,3),(.55,0),(1.1,0),(1.25,2),(1.4,0)])
    curl=lambda t:strike(max(0,t))[5]
    for f,t in c.frames():
        y,fw,sway,hip,chest,tilt,bank=trunk(t)
        sx,sy,sz,bend,wrist,_=strike(t)
        lx,lz,flex=brace(t)
        body(c,f,y,fw,sway,yaw=hip)
        legs(c,f,y,fw,L=(step(t),lift(t)))
        c.k('Chest',f,[tilt,chest,bank])
        c.k('Head',f,[-.72*tilt,-.68*(hip+chest),-.6*bank])
        shock=shiver(t,.60,.24,5,7)
        c.k('Right shoulder',f,[sx,sy,sz])
        c.k('Right elbow',f,[bend,0,0])
        c.k('Right wrist',f,[wrist,0,0])
        fingers(c,f,t,'Right ',curl)
        c.k('Left shoulder',f,[lx,0,lz])
        c.k('Left elbow',f,[flex,0,0])
        for side,s in SIDES:
            c.k(side+'crown',f,[shock,0,s*.6*shock])
            c.k(side+'spines',f,[.8*shock,0,s*shock])
            drool_once(c,f,t,side,.62)
        c.k('Spinal growth',f,[-shock,0,0])
        c.k('Central crystal',f,[shock,0,0])
    secondary(c,.65)
    return c

@clip
def attack_uppercut():
    """Left uppercut. Drive through contact at .60, catch the weight at .97."""
    from scipy.interpolate import PchipInterpolator
    c=Clip('attack_uppercut',1.6,'once')
    def poses(rows):
        a=np.array(rows,float)
        return PchipInterpolator(a[:,0],a[:,1:])
    # Sink, advance, lateral shift, hip yaw, chest pitch/yaw/roll.
    trunk=poses([
        (0,0,0,0,0,0,0,0),
        (.14,-1.6,.4,.7,6,-7,6,3),
        (.34,-6.8,-1,2.7,18,-20,19,8),
        (.425,-7.6,-1.4,3,19,-23,21,9),
        (.50,-7,0,2,8,-25,16,8),
        (.575,-4,2.8,.4,-8,-21,-3,4),
        (.60,-2.6,3.8,-.4,-13,-17,-10,2),
        (.675,1,4.6,-1.6,-19,0,-22,-6),
        (.75,1.8,4.4,-2,-21,9,-26,-10),
        (.82,1.4,4,-2,-20,10,-25,-10),
        (.90,-1,3.8,-1,-17,5,-21,-7),
        (.975,-5.5,4.3,1,-14,-9,-16,-3),
        (1.04,-5.9,4.2,1.3,-13,-15,-13,0),
        (1.25,-3.4,2,.5,-7,-10,-7,2),
        (1.5,-.3,.1,0,0,-1,0,0),
        (1.6,0,0,0,0,0,0,0)])
    # Shoulder XYZ, elbow flexion, wrist pitch. Keep the elbow bent under the fist.
    arm=poses([
        (0,0,0,0,0,0),
        (.15,3,-3,-9,23,-6),
        (.34,4,-8,-13,52,-12),
        (.45,4,-9,-12,60,-15),
        (.525,14,-16,-9,54,-12),
        (.575,32,-22,-4,44,-8),
        (.60,45,-20,0,38,-4),
        (.625,50,-9,1,39,-1),
        (.70,93,0,6,38,2),
        (.775,121,-9,10,30,4),
        (.84,125,-9,10,29,3),
        (.975,84,9,-15,55,-2),
        (1.10,38,10,-24,59,-8),
        (1.3,12,3,-14,33,-6),
        (1.50,-2,0,-2,4,0),
        (1.60,0,0,0,0,0)])
    brace=poses([
        (0,0,0,0),(.22,-4,8,24),(.42,-9,12,41),
        (.55,-15,18,34),(.71,-33,28,22),(.81,-36,27,20),
        (1.05,-6,23,24),(1.25,9,11,15),(1.60,0,0,0)])
    curl=T([(0,0),(.35,21),(.76,23),(1,14),(1.42,0)])
    guard=T([(0,0),(.38,10),(.78,3),(1.36,0)])
    step=T([(0,0),(.75,0),(.97,6),(1.16,6),(1.46,0)])
    lift=T([(0,0),(.75,0),(.86,3),(.97,0),(1.16,0),(1.31,2),(1.46,0)])
    for f,t in c.frames():
        y,fw,sway,hip,pitch,yaw,roll=trunk(t)
        sx,sy,sz,bend,wrist=arm(t)
        rx,rz,flex=brace(t)
        body(c,f,y,fw,sway,yaw=hip)
        legs(c,f,y,fw,R=(step(t),lift(t)))
        c.k('Chest',f,[pitch,yaw,roll])
        c.k('Head',f,[-.76*pitch,-.72*(hip+yaw),-.6*roll])
        c.k('Left shoulder',f,[sx,sy,sz])
        c.k('Left elbow',f,[bend,0,0])
        c.k('Left wrist',f,[wrist,0,0])
        fingers(c,f,t,'Left ',curl)
        c.k('Right shoulder',f,[rx,0,rz])
        c.k('Right elbow',f,[flex,0,0])
        fingers(c,f,t,'Right ',guard)
        shock=shiver(t,.60,.22,6,8)-shiver(t,.97,.27,7,7)
        for side,s in SIDES:
            c.k(side+'crown',f,[shock,0,s*.7*shock])
            c.k(side+'spines',f,[.9*shock,0,s*.9*shock])
            drool_once(c,f,t,side,.62)
        c.k('Spinal growth',f,[-shock,0,0])
        c.k('Central crystal',f,[.8*shock,0,0])
    secondary(c,.65)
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

# ---------------- roar: rampage (3 heavy ground slams at different spots) then roar, 5.10 s ----------------
CON={1.00:[72.4,68.7,56.9],1.70:[73.4,69.8,56.1],2.55:[84.9,81.9,70.6]}   # slam contact shoulder angles (impact, bounce, lean), solved so the fist meets the floor
RIMP=[(1.00,1,1.0),(1.70,-1,1.05),(2.55,0,1.4)]      # (impact time, hand: 1 right / -1 left / 0 both, strength)
@clip
def roar():
    L=5.10;c=Clip('roar',L,'once')
    def K(*ks):return T([(0,0)]+list(ks))
    # aim: torso turns to a new spot for each slam (+ turns the right side forward = faces left)
    AY=K((.45,0),(.82,-28,'io3'),(1.22,-28,'lin'),(1.55,32,'io3'),(1.95,32,'lin'),(2.38,0,'io3'),(L,0))
    slam=lambda w,ap,i:[(w,(90,24,30,6),'io'),(ap,(140,24,20,0),'io3'),(ap+.05,(144,24,22,0),'lin'),
                       (i,(CON[i][0],6,6,-22),'in'),(i+.08,(CON[i][1],8,10,-16),'out'),(i+.22,(CON[i][2],8,12,-18),'lin')]
    hammer=[(2.05,(100,12,30,8),'io'),(2.40,(142,14,24,0),'io3'),(2.44,(145,14,26,0),'lin'),
            (2.55,(CON[2.55][0],4,8,-22),'in'),(2.66,(CON[2.55][1],5,12,-16),'out'),(2.80,(CON[2.55][2],5,14,-18),'lin')]
    roarp=[(3.15,(-15,24,30,0),'io3'),(3.34,(-10,36,40,-10),'out3'),(4.35,(-8,34,42,-8),'lin'),(4.75,(14,12,18,0),'io3'),(L,(0,0,0,0),'io3')]
    brace=lambda t0,t1:[(t0,(-26,30,52,4),'io3'),(t1,(-22,28,50,2),'io'),(t1+.25,(8,14,30,0),'io')]
    seq={1:[(.40,(10,6,16,0),'io')]+slam(.55,.85,1.00)+[(1.31,(62,10,40,-6),'io'),(1.45,(8,14,30,0),'io')]+brace(1.60,1.75)[:2]+hammer+roarp,
         -1:[(.40,(10,6,16,0),'io')]+brace(.85,1.00)[:2]+slam(1.25,1.53,1.70)+hammer+roarp}
    F={s:[T([(0,0)]+[(t,v[j],e) for t,v,e in seq[s]]) for j in range(4)] for s in seq}
    fn={s:K((.40,10),(1.5,16) if s>0 else (.9,16),(2.9,18,'lin'),(3.15,6),(3.34,20,'out3'),(4.35,18,'lin'),(4.80,0)) for s in (1,-1)}
    hy=K((.18,-2),(.34,-4.4,'in3'),(.42,-4.8,'out'),(.55,-4),(.85,-2.6,'io3'),(.90,-2.4,'lin'),(1.00,-7.5,'in3'),(1.08,-7,'out'),(1.25,-6.5),
         (1.53,-3,'io3'),(1.58,-2.8,'lin'),(1.70,-7.8,'in3'),(1.78,-7.3,'out'),(1.95,-6.5),(2.05,-5.5),(2.22,-3.8,'io'),(2.30,-5.2,'in3'),
         (2.40,-2.2,'io3'),(2.44,-2.0,'lin'),(2.55,-8.5,'in3'),(2.62,-8,'out'),(2.80,-7.5),(3.15,-3,'io3'),(3.34,-2.6,'out3'),(4.35,-2.8,'lin'),
         (4.60,-3,'io3'),(4.80,-2.2),(L,0))
    hp=K((.55,2),(.85,6,'io3'),(1.00,-10,'in3'),(1.25,-8),(1.53,6,'io3'),(1.70,-10,'in3'),(1.95,-8),(2.40,8,'io3'),(2.55,-12,'in3'),(2.80,-10),
         (3.15,2,'io3'),(3.34,4,'out3'),(4.35,3,'lin'),(4.60,-5,'io3'),(L,0,'io3'))
    cx=K((.40,-4),(.85,14,'io3'),(1.00,-30,'in3'),(1.08,-32,'out'),(1.25,-28),(1.53,14,'io3'),(1.70,-31,'in3'),(1.78,-33,'out'),(1.95,-28),
         (2.20,-10),(2.40,16,'io3'),(2.55,-34,'in3'),(2.62,-36,'out'),(2.80,-32),(3.15,6,'io3'),(3.34,-18,'out3'),(4.35,-16,'lin'),
         (4.60,-14,'io3'),(4.72,-8),(4.86,-12),(L,0))
    hx=K((.85,-6),(1.00,24,'in3'),(1.25,20),(1.53,-6,'io3'),(1.70,24,'in3'),(1.95,20),(2.40,-8,'io3'),(2.55,26,'in3'),(2.80,24),
         (3.15,-4,'io3'),(3.34,22,'out3'),(4.35,20,'lin'),(4.60,10,'io3'),(L,0))
    fw=K((.85,-1),(1.00,2,'in3'),(1.25,1.5),(1.53,-1,'io3'),(1.70,2,'in3'),(1.95,1.5),(2.40,-1.2,'io3'),(2.55,2.5,'in3'),(2.80,2),
         (3.34,1.2,'out3'),(4.35,1,'lin'),(L,0))
    lsp=K((.02,0,'lin'),(.18,3),(4.75,3,'lin'),(4.92,0),(L,0))
    llf=K((.02,0,'lin'),(.10,2.5,'out'),(.18,0,'in3'),(4.75,0,'lin'),(4.84,2,'out'),(4.92,0,'in'),(L,0))
    rsp=K((.16,0,'lin'),(.34,3),(4.60,3,'lin'),(4.77,0),(L,0))
    rlf=K((.16,0,'lin'),(.25,3.5,'out'),(.34,0,'in3'),(2.05,0,'lin'),(2.18,4,'out'),(2.30,0,'in3'),(4.60,0,'lin'),(4.69,2,'out'),(4.77,0,'in'),(L,0))
    scream=K((3.22,0,'lin'),(3.34,1,'io'),(4.20,1.1),(4.40,0))
    flare=K((3.20,0,'lin'),(3.34,1,'out3'),(4.30,1,'lin'),(4.70,0))
    breath=K((2.80,0,'lin'),(3.18,1,'io3'),(3.30,.4),(4.40,0))
    heave=K((4.55,0,'lin'),(4.70,1),(4.85,.3),(L,0))
    for f,t in c.frames():
        v=scream(t);tr=lambda a,hz,ph=0:a*v*sin(2*pi*hz*t+ph)
        im=sum(shiver(t,i,.35,k,7) for i,s,k in RIMP)
        side_im={s:sum(shiver(t,i,.35,k,7) for i,ss,k in RIMP if ss in (s,0)) for s in (1,-1)}
        stomp=shiver(t,.34,.28,1,7)+1.2*shiver(t,2.30,.3,1,7)
        ay=AY(t);g=min(1,(L-t)/.25,t/.2)
        y=hy(t)+.15*im+.6*stomp+tr(.25,9)
        body(c,f,y,fw(t),pitch=hp(t)+.4*im,yaw=.45*AY(t+.04*g))
        legs_spread(c,f,y,R=(rsp(t),rlf(t)),L=(lsp(t),llf(t)),fwd=fw(t))
        c.k('Chest',f,[cx(t)+.8*im+2*stomp+tr(1.6,11)-3*heave(t)+4*breath(t),.55*ay-.45*(AY(t+.04*g)-ay),tr(1.8,10,1)])
        c.k('Head',f,[hx(t)+4*im+3*stomp+tr(3,11,2),.35*AY(t-.06*g)+tr(2,8),tr(3,12,1)])
        c.k('Exposed rib cage',f,[0,0,-.8*flare(t)-.4*breath(t)+.4*im+tr(.3,11)],'position')
        c.k('Exposed rib cage',f,[1+.05*flare(t)+.04*breath(t)]*3,'scale')
        for side,s in SIDES:
            sx,sz,ex,wx=(F[s][j](t) for j in range(4))
            c.k(side+'shoulder',f,[sx+tr(3,12,s)+side_im[s],-s*6*flare(t),s*(sz+tr(3,10,s+1))])
            c.k(side+'shoulder',f,[0,1.2*max(0,(sx-120)/90)+1.2*flare(t)-1.5*heave(t),0],'position')
            c.k(side+'elbow',f,[ex+tr(4,11,s)+side_im[s],0,0])
            c.k(side+'wrist',f,[wx+tr(4,13,s),0,0])
            fingers(c,f,t,side,lambda u:fn[s](u)+4*scream(u)*sin(2*pi*14*u),.02)
            c.k(side+'crown',f,[-12*flare(t)+tr(5,9,s)+6*stomp+5*im,0,s*(-8*flare(t)+tr(4,11)+3*im)])
            c.k(side+'spines',f,[-10*flare(t)+tr(5,10,s)+6*im,0,s*(-14*flare(t)+tr(4,12)-5*im)])
            drool_once(c,f,t,side,3.34 if s>0 else 3.38)
        c.k('Spinal growth',f,[10*flare(t)+tr(5,11)+5*im,0,0])
        c.k('Central crystal',f,[tr(4,12)-4*im,0,tr(3,10)])
        c.k('Central crystal',f,[1+.28*flare(t)+.05*im+.06*v*sin(2*pi*8*t)]*3,'scale')
    secondary(c,.7,drool_gain=1.2)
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
# planted-hand keys (time, shoulder x, elbow x): solved by spawn_solve so the claws grip one spot of ground while the body rises
SPL={1:[(1.05, 192.4, 22.2, 7.6, 42.7), (1.3, 195.5, 22.5, 6.5, 42.9), (1.55, 197.3, 23.3, 9.3, 45.9), (1.8, 199.8, 23.6, 9.0, 45.6), (2.05, 200.0, 23.5, 8.7, 47.2), (2.175, 200.0, 23.5, 11.0, 48.5), (2.55, 150, 32, 70, 40), (3.0, 104, 36, 92, 48), (3.45, 58, 36, 76, 32), (3.9, 32, 30, 44, 20)],
     -1:[(1.9, 196.6, 23.8, 10.5, 45.5), (2.025, 197.4, 24.4, 10.1, 46.6), (2.15, 198.1, 23.7, 10.2, 47.5), (2.65, 146, 32, 72, 40), (3.1, 100, 36, 92, 48), (3.55, 56, 36, 74, 32), (3.95, 32, 30, 42, 20)]}   # (time, shoulder x, shoulder z, elbow x, wrist x): grip keys solved to the ground, then hand-keyed climb
SPOP={1:.70,-1:1.55}
@clip
def spawn():
    L=5.20;c=Clip('spawn',L,'once')
    P1,P2=SPOP[1],SPOP[-1]
    hy=T([(0,-80),(P1-.15,-80,'lin'),(P1,-77.5,'expo'),(P1+.25,-77),(P2-.15,-76.5),(P2,-74.5,'expo'),(P2+.30,-74),(2.10,-73.5),
          (2.45,-50,'io3'),(2.60,-48.5),(2.95,-40,'io3'),(3.10,-39),(3.45,-30,'io3'),(3.60,-29),(3.95,-20,'io3'),(4.10,-19),
          (4.55,-3,'io3'),(4.70,-3.6),(5.00,-1),(L,0)])
    hp=T([(0,-20),(2.10,-26),(3.50,-30),(4.00,-24),(4.55,-8,'io3'),(5.00,-2),(L,0)])
    fold=T([(0,1),(3.95,1,'lin'),(4.55,0,'io3'),(L,0)])
    cx=T([(0,-10),(1.05,-14),(2.10,-18),(3.00,-24),(4.00,-20),(4.55,-6,'io3'),(4.75,-10),(L,0)])
    hx=T([(0,26),(P1,30),(P2,30),(2.40,34),(3.50,30),(4.55,10,'io3'),(4.75,16),(L,0)])
    hroll=T([(0,0),(4.55,0,'lin'),(4.72,16,'out3'),(4.95,12),(L,0)])
    heave=T([(0,0),(2.10,0,'lin'),(2.40,1),(2.60,.2),(2.90,1),(3.10,.2),(3.40,1),(3.60,.2),(3.90,1),(4.10,.2),(4.5,0)])   # effort pulses
    def arm(s):
        p=SPOP[s];pl=SPL[s];tp=pl[0][0]
        keys=[(0,(60,8,60,0)),(p-.20,(70,8,64,4),'io'),(p-.05,(130,6,70,10),'in'),(p,(184,4,0,-20),'expo'),(p+.10,(180,6,4,-16),'out'),
              (p+.22,(176,8,8,-10),'io'),(tp,pl[0][1:],'in3')]
        keys+=[(k[0],k[1:],'io') for k in pl[1:]]
        keys+=[(4.25,(30,30,16,10),'io3'),(4.55,(-14,42,20,-10),'io3'),(4.80,(8,14,10,0)),(5.00,(-4,30,4,0)),(L,(0,0,0,0),'io3')]
        F=[T([(k[0],k[1][j])+((k[2],) if len(k)>2 else ()) for k in keys]) for j in range(4)]
        fn=T([(0,10),(p-.05,10),(p,-22,'expo'),(p+.15,-20),(tp-.05,-16),(tp,16,'in3'),(4.10,16,'lin'),(4.30,-10),(4.6,4),(4.9,-4),(L,0)])
        return F,fn
    arms={s:arm(s) for s in (1,-1)}
    flare=T([(0,0),(4.55,0,'lin'),(4.68,1,'out3'),(4.90,.5),(L,0)])
    for f,t in c.frames():
        y=hy(t);fo=fold(t);hv=heave(t)
        st=lambda a,ph:a*hv*sin(2*pi*11*t+ph)
        land=shiver(t,4.55,.3,1,8)
        pop={s:shiver(t,SPOP[s],.25,1,9) for s in (1,-1)}
        grip={s:shiver(t,SPL[s][0][0],.25,1,9) for s in (1,-1)}
        c.k('Hips',f,[0,y+.6*land,0],'position');c.k('Hips',f,[hp(t)+st(1.5,0),0,st(1.5,1)+2*(pop[1]-pop[-1])])
        w=1-fo
        c.k('Leg balance',f,[-hp(t)*w,0,0])
        th,shn,an=ik(min(1.8,max(y,-6)))
        for side,s in SIDES:
            spr=4*w*T([(0,0),(4.4,1),(4.9,1),(L,0)])(t)
            c.k(side+'thigh',f,[th+60*fo,0,s*spr]);c.k(side+'shin',f,[shn-95*fo,0,0]);c.k(side+'ankle',f,[an+35*fo,0,-s*spr])
        c.k('Chest',f,[cx(t)+st(2.5,2)+4*land-3*hv,0,st(2.5,3)])
        c.k('Head',f,[hx(t)+st(3,4)+6*land,0,hroll(t)+st(2.5,5)])
        for side,s in SIDES:
            F,fn=arms[s]
            c.k(side+'shoulder',f,[F[0](t),0,s*F[1](t)])
            c.k(side+'elbow',f,[F[2](t)+3*grip[s],0,0]);c.k(side+'wrist',f,[F[3](t),0,0])
            fingers(c,f,t,side,lambda u:fn(u)+3*heave(u)*sin(2*pi*13*u+s),.02)
            r=-14*flare(t)+shiver(t,4.55,.3,8,9)-6*pop[s]
            c.k(side+'crown',f,[r,0,s*.7*r]);c.k(side+'spines',f,[.8*r,0,s*(.8*r-6*flare(t))])
        c.k('Spinal growth',f,[10*flare(t)-shiver(t,4.55,.3,8,9),0,0])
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
    """Bury both fists, channel the pull through the planted arms, then break outward."""
    from scipy.interpolate import PchipInterpolator
    from scipy.optimize import least_squares
    c=Clip('vortex',VX['end'],'once')
    hit,pull,crunch,nova=(VX[k] for k in ('anchor','pull','crunch','nova'))
    def poses(rows):
        a=np.array(rows,float)
        return PchipInterpolator(a[:,0],a[:,1:])
    # Hip height, hip pitch, chest pitch, head pitch.
    trunk=poses([
        (0,0,0,0,0),(.10,-1,0,1,-3),(.16,.8,4,6,-9),
        (.23,-.2,2,3,-6),(hit,-6,-9,-21,14),(.375,-8,-11,-29,23),
        (pull,-7.4,-10,-26,29),(.80,-6,-9,-21,33),
        (1.08,-7.1,-10,-25,21),(1.34,-6.2,-9,-22,32),
        (1.53,-7.6,-11,-28,22),(crunch,-9,-14,-33,12),
        (1.725,-9.2,-14,-34,10),(nova,-7,-10,-25,31),
        (1.9,.8,5,14,14),(1.975,1.55,7,20,9),
        (2.1,.6,5,13,3),(2.36,-3.6,-4,-10,8),
        (2.42,-3.8,-4,-11,10),(2.60,0,0,0,0)])
    # Solve one mirrored chain in chest space. The middle knuckle stays fixed
    # while the elbows fold and the spine compresses during the pull.
    hips,chest,shoulder,elbow,knuckle=(np.array(G[name]['origin']) for name in
        ('Hips','Chest','Right shoulder','Right elbow','Right finger 2'))
    anchor=np.array([34,8,-25])  # Claw tips dig about two units into the ground.
    def planted(y,hp,cx):
        H=fk.mat([hp,0,0]);C=fk.mat([cx,0,0])
        target=C.T@(H.T@(anchor-hips-[0,y,0])-(chest-hips))-(shoulder-chest)
        def error(q):
            x,z,e=q
            return fk.mat([x,0,z])@(elbow-shoulder+fk.mat([e,0,0])@(knuckle-elbow))-target
        fit=least_squares(error,[15,10,35],bounds=([-60,-30,0],[110,80,120]))
        assert fit.cost<.001,fit.cost
        return fit.x
    # Shoulder pitch/flare, elbow flexion, wrist. Cock the fists beside the ribs.
    arms=poses([
        (0,0,0,0,0),(.10,2,18,43,-7),(.16,24,29,76,-14),
        (.215,25,26,64,-11),(.275,21,14,29,-3),
        (hit,*planted(*trunk(hit)[:3]),0),
        (nova,*planted(*trunk(nova)[:3]),0),
        (1.85,35,31,44,-10),(1.925,29,71,25,-17),
        (2.0,12,95,9,-22),(2.10,5,88,10,-16),
        (2.25,-9,54,17,-8),(2.40,-12,14,21,3),
        (2.52,2,3,7,1),(2.60,0,0,0,0)])
    def foot(a,b,d,e):
        return (T([(0,0),(a,0),(b,3),(d,3),(e,0)]),
                T([(0,0),(a,0),((a+b)/2,2.6),(b,0),(d,0),((d+e)/2,2.2),(e,0)]))
    left=foot(.02,VX['l_plant'],2.18,2.36)
    right=foot(.14,hit,2.33,2.53)
    curl=T([(0,0),(.225,21),(nova,21),(1.96,-18),(2.12,-14),(2.52,0)])
    charge=T([(0,0),(hit,0),(pull,.22),(1.32,.67),(crunch,1),(nova,1),(1.94,0)])
    bloom=T([(0,0),(nova,0),(1.90,1),(2.08,.76),(2.44,0)])
    for f,t in c.frames():
        y,hp,cx,hx=trunk(t)
        sx,sz,ex,wx=arms(t)
        if hit<=t<=nova:
            sx,sz,ex=planted(y,hp,cx)
        body(c,f,y,pitch=hp)
        legs_spread(c,f,y,R=tuple(k(t) for k in right),L=tuple(k(t) for k in left))
        v=charge(t);b=bloom(t)
        pulse=v*sin(2*pi*(1.3*t+1.4*t*t))
        power=v+.12*pulse+1.25*b
        shock=shiver(t,hit,.24,6,8)+shiver(t,nova,.32,9,8)+shiver(t,2.36,.2,3,8)
        c.k('Chest',f,[cx,0,0])
        c.k('Head',f,[hx+1.6*pulse-.5*shock,0,0])
        c.k('Exposed rib cage',f,[0,0,-.6*power],'position')
        c.k('Exposed rib cage',f,[1+.035*power]*3,'scale')
        for side,s in SIDES:
            c.k(side+'shoulder',f,[sx,0,s*sz])
            c.k(side+'elbow',f,[ex,0,0])
            c.k(side+'wrist',f,[wx,0,0])
            fingers(c,f,t,side,curl)
            c.k(side+'crown',f,[-14*power+shock,0,s*(-9*power+3*pulse)])
            c.k(side+'spines',f,[-11*power+shock,0,s*(-14*power+4*pulse)])
            drool_once(c,f,t,side,1.84)
        c.k('Spinal growth',f,[13*power-shock,0,0])
        c.k('Central crystal',f,[4*pulse+shock,0,0])
        c.k('Central crystal',f,[1+.22*power+.045*pulse]*3,'scale')
    secondary(c,.55,drool_gain=1.2)
    return c

# ---------------- throw_barrage: 6 back-spike plucks/throws R-L-R-L-R-L, 3.20 s ----------------
# (pluck, release, hand side, intensity); release = end of the whip, fingers open 0.02 s later
# heavy barrage: (pluck, release, side, intensity). 0.50 s between throws, 0.65 s wind-up on the finisher.
BAR=[(.36,.78,1,1.0),(.78,1.28,-1,1.0),(1.28,1.78,1,1.06),(1.78,2.28,-1,1.10),(2.28,2.78,1,1.15),(2.78,3.43,-1,1.35)]
@clip
def throw_barrage():
    L=4.25;c=Clip('throw_barrage',L,'once');RF=BAR[-1][1]
    arm={1:dict(sx=[(0,0)],sz=[(0,0)],ex=[(0,0)],wx=[(0,0)],fn=[(0,0)]),-1:dict(sx=[(0,0)],sz=[(0,0)],ex=[(0,0)],wx=[(0,0)],fn=[(0,0)])}
    def put(side,t,vals,e='io3'):
        for k,v in zip(('sx','sz','ex','wx'),vals):arm[side][k].append((t,v,e))
    put(-1,.40,(36,8,24,0),'io')                      # left guard until its first reach
    arm[-1]['fn'].append((.40,0))
    for p,r,s,k in BAR:
        fin=k>1.3;A=arm[s]
        put(s,p-.14,(160,8,48,18),'io')                         # arm hauls itself up over the shoulder
        A['fn'].append((p-.08,-16,'io'))
        put(s,p,(204,18,72,34),'out');A['fn'].append((p+.02,18,'out'))
        put(s,p+.06,(207,20,75,36),'lin')                        # strain: the spike resists
        put(s,p+.12,(192,15,62,28),'out')                        # tears loose
        if fin:put(s,r-.25,(212,26,78,34),'io3');put(s,r-.10,(222,32,84,38),'io3')
        else:put(s,r-.12,(212,26,78,34),'io3')                  # arm drags behind the unwinding torso
        A['fn'].append((r,18,'lin'))
        put(s,r,(THR+30*k,6,-2,-20),'in3');A['fn'].append((r+.04,-18,'out'))
        put(s,r+(.16 if fin else .12),(THR*(1.05 if fin else .95*min(k,1.15)),-(34 if fin else 24*k),8,12),'out')
        A['fn'].append((r+.16,-12))
    put(1,RF-.15,(30,0,14,0),'io3');put(1,RF,(44,6,40,10),'in3');put(1,RF+.17,(52,6,46,10),"out");put(1,L,(0,0,0,0),'io3')
    put(-1,RF+.42,(34,-8,12,0),'io3');put(-1,L,(0,0,0,0),'io3')
    for s in (1,-1):arm[s]['fn']+=[(RF+.50,0),(L,0)]
    F={s:{k:T(v) for k,v in arm[s].items()} for s in arm}
    # torso: one heavy pendulum swing per throw; hips lead, chest follows, arm drags last
    cy=[(0,0),(.20,-10)];cxk=[(0,0),(.18,-2),(.40,4)]
    hyk=[(0,0),(.18,-2),(.34,-4.4,'in3'),(.42,-4.8,'out'),(.55,-4.2)];hpk=[(0,0),(.55,3)];fwk=[(0,0),(.55,-.8)]
    for i,(p,r,s,k) in enumerate(BAR):
        fin=k>1.3
        if fin:
            cy+=[(r-.30,-s*46),(r-.14,-s*48),(r+.14,s*54,'io')]
            cxk+=[(r-.30,8),(r-.12,13),(r+.04,-27,"in3"),(r+.17,-30,"out")]
            hyk+=[(r-.12,-5.5),(r+.06,-7.5,"in3"),(r+.26,-5.5)]
            hpk+=[(r-.12,5),(r+.04,-9,'in3'),(r+.26,-6)];fwk+=[(r-.12,-1.5),(r+.04,2.2,'in3'),(r+.26,1.2)]
        else:
            cy+=[(r-.24,-s*30*k),(r+.12,s*38*k,'io')]
            cxk+=[(r-.12,5),(r+.04,-16*k,'in3'),(r+.16,-19*k,'out')]
            hyk+=[(r-.12,-4.2),(r+.06,-6.5*k,'in3'),(r+.26,-4.6)]
            hpk+=[(r-.12,3),(r+.04,-6*k,'in3'),(r+.26,-2)];fwk+=[(r-.12,-.8),(r+.04,1.5,'in3'),(r+.26,.6)]
    cy+=[(RF+.42,-26),(L,0,'io3')];cxk+=[(RF+.32,-12),(RF+.45,-3),(RF+.59,-7),(L,0)]
    hyk+=[(RF+.37,-4.5),(RF+.57,-2.5),(L,0)];hpk+=[(RF+.42,-4),(L,0,'io3')];fwk+=[(RF+.42,1),(L,0,'io3')]
    cyaw,cx,hy,hp,fw=T(cy),T(cxk),T(hyk),T(hpk),T(fwk)
    roar=T([(0,0),(RF-.02,0,'lin'),(RF+.07,1,'io'),(RF+.37,1,'lin'),(RF+.62,0)])
    lsp=T([(0,0),(.02,0,'lin'),(.18,2.6),(RF+.55,2.6,'lin'),(RF+.72,0),(L,0)])
    llf=T([(0,0),(.02,0,'lin'),(.10,2.5,'out'),(.18,0,'in3'),(RF+.55,0,'lin'),(RF+.63,2,'out'),(RF+.72,0,'in'),(L,0)])
    rsp=T([(0,0),(.16,0,'lin'),(.34,2.6),(RF+.42,2.6,'lin'),(RF+.59,0),(L,0)])
    rlf=T([(0,0),(.16,0,'lin'),(.25,3.5,'out'),(.34,0,'in3'),(RF+.42,0,'lin'),(RF+.50,2,'out'),(RF+.59,0,'in'),(L,0)])
    for f,t in c.frames():
        rel=sum(shiver(t,r+.04,.30,1.3 if k>1.3 else k,7,i) for i,(p,r,s,k) in enumerate(BAR))
        plk={s:sum(shiver(t,p+.12,.25,1,8) for p,r,ss,k in BAR if ss==s) for s in (1,-1)}
        stomp=shiver(t,.34,.28,1,7)
        hyw=.55*cyaw(t+.04*min(1,t/.2,(L-t)/.2))                                    # hips lead the chest
        y=hy(t)+.6*stomp+.4*rel
        body(c,f,y,fw(t),pitch=hp(t),yaw=hyw)
        legs_spread(c,f,y,R=(rsp(t),rlf(t)),L=(lsp(t),llf(t)),fwd=fw(t))
        v=roar(t);rt=lambda a,hz,ph=0:a*v*sin(2*pi*hz*t+ph)
        c.k('Chest',f,[cx(t)+2*rel+2*stomp+rt(1.2,10),cyaw(t)-hyw+1.2*rel,.12*cyaw(t)+rt(1.2,9,1)])
        g=min(1,(L-t)/.25);c.k('Head',f,[-.7*(cx(t-.04*g)+hp(t))+2*rel+18*v+rt(2.5,11,2),-.8*cyaw(t-.07*g),rt(2.5,12,1)])
        c.k('Exposed rib cage',f,[0,0,.5*rel+rt(.3,10)],'position')
        for side,s in SIDES:
            A=F[s]
            c.k(side+'shoulder',f,[A['sx'](t)+3*plk[s],0,s*A['sz'](t)])
            c.k(side+'shoulder',f,[0,1.2*max(0,(A['sx'](t)-120)/90),0],'position')
            c.k(side+'elbow',f,[A['ex'](t)+3*rel,0,0])
            c.k(side+'wrist',f,[A['wx'](t-.02*g),0,0])
            fingers(c,f,t,side,A['fn'],.02)
            c.k(side+'spines',f,[-9*plk[s]-2*plk[-s],0,s*(-12*plk[s]-3*plk[-s])])
            c.k(side+'crown',f,[-5*plk[s]+3*rel,0,s*(-4*plk[s]+2*rel)])
            drool_once(c,f,t,side,RF+.06 if s<0 else RF+.08)
        pl=plk[1]+plk[-1]
        c.k('Spinal growth',f,[8*pl+2*rel,0,4*(plk[1]-plk[-1])])
        c.k('Central crystal',f,[-6*pl,0,3*(plk[-1]-plk[1])])
        c.k('Central crystal',f,[1+.06*pl]*3,'scale')
    secondary(c,.7,drool_gain=1.1)
    return c

# ---------------- rage moves and victory: whole-body clips that start and end in the idle hunch ----------------
# The hit times are the script's: berserker.js deals its damage on tick 5, 7, 13, 8 and 7/19 after the move starts.
RAGE={'rage_counter','rage_eruption','rage_rush','rage_pursuit','rage_grapple','victory','rise','boss_grab','boss_climb'}
HUNCH=(-2.2,0,0,0,-14,0,11)      # hips height, advance, pitch, yaw, chest pitch, yaw, head pitch
HANG=(14,9,22,12)                # shoulder pitch, flare, elbow, wrist
def reach(trunk,s,target):
    """Shoulder pitch, flare and elbow that put one fist on a spot of ground, for one trunk pose."""
    from scipy.optimize import least_squares
    y,fw,hp,hy,cx,cy,_=trunk
    hips,chest,shoulder,elbow,knuckle=(np.array(G[n]['origin']) for n in ('Hips','Chest','Right shoulder','Right elbow','Right finger 2'))
    H,C=fk.mat([hp,s*hy,0]),fk.mat([cx,s*cy,0])
    goal=C.T@(H.T@(np.array(target,float)-hips-[0,y,-fw])-(chest-hips))-(shoulder-chest)
    err=lambda q:fk.mat([q[0],0,q[1]])@(elbow-shoulder+fk.mat([q[2],0,0])@(knuckle-elbow))-goal
    fit=min((least_squares(err,g,bounds=([-60,-35,0],[150,80,120])) for g in ([60,10,20],[30,20,40],[90,0,10])),key=lambda f:f.cost)
    assert fit.cost<4,('out of reach',target,trunk,fit.cost);return tuple(fit.x)
def track(rows):
    from scipy.interpolate import PchipInterpolator
    a=np.array([[r[0],*r[1]] for r in rows],float);return PchipInterpolator(a[:,0],a[:,1:])
def rage(name,L,trunk,arms,hits,curl,foot={},spread=4,extra=None,legs_fn=None,drool=None,head_yaw=.75):
    c=Clip(name,L,'hold');TR=track(trunk);AR={s:track(arms[s]) for s in arms}
    still=lambda t:(0,0)
    for f,t in c.frames():
        y,fw,hp,hy,cx,cy,hx=TR(t)
        shock=sum(shiver(t,i,.3,k,8) for i,k in hits)
        body(c,f,y,fw,sway=0,pitch=hp,yaw=hy)
        if legs_fn:legs_fn(c,f,t,y,fw)
        else:legs(c,f,y,fw,R=foot.get(1,still)(t),L=foot.get(-1,still)(t),spread=spread)
        fl=extra(t) if extra else 0
        v=fl*sin(2*pi*11*t)
        c.k('Chest',f,[cx+.5*shock+1.2*v,cy,0])
        c.k('Head',f,[hx-.6*shock+1.5*v,-head_yaw*(hy+cy),1.5*v])
        c.k('Exposed rib cage',f,[0,0,.05*shock-.6*fl],'position')
        for side,s in SIDES:
            sx,sz,ex,wx=AR[s](t)
            c.k(side+'shoulder',f,[sx+2*v,0,s*sz]);c.k(side+'elbow',f,[ex,0,0]);c.k(side+'wrist',f,[wx,0,0])
            fingers(c,f,t,side,lambda u:float(curl(max(0,u))))
            c.k(side+'crown',f,[-12*fl+shock,0,s*(-8*fl+.6*shock)]);c.k(side+'spines',f,[-10*fl+shock,0,s*(-14*fl+.8*shock)])
            drool_once(c,f,t,side,drool or hits[0][0]+.03)
        c.k('Spinal growth',f,[10*fl-shock,0,0]);c.k('Central crystal',f,[.8*shock,0,0])
        c.k('Central crystal',f,[1+.28*fl]*3,'scale')
    secondary(c,.55);return c
def stride(*k):
    """(leave, plant, amount, leave again, home) -> foot(t) = (advance, lift)"""
    a,b,d,e,g=k;ff=T([(0,0),(a,0),(b,d),(e,d),(g,0)]);l=T([(0,0),(a,0),((a+b)/2,2.6),(b,0),(e,0),((e+g)/2,2.2),(g,0)])
    return lambda t:(ff(t),l(t))
FIST=T([(0,8),(.12,20),(9,20)])
@clip
def rage_counter():
    """Guard with the left, punch straight through with the right. Hit .25."""
    return rage('rage_counter',.95,
        [(0,HUNCH),(.11,(-4.2,-1.4,0,-15,-9,-24,8)),(.25,(-5.4,5.2,-6,20,-15,20,16)),(.34,(-5.6,5.6,-7,23,-17,25,18)),(.52,(-5,4.6,-5,18,-16,18,16)),(.95,HUNCH)],
        {1:[(0,HANG),(.11,(-34,26,84,-10)),(.25,(84,0,8,-6)),(.34,(86,-10,8,4)),(.52,(70,-8,22,8)),(.95,HANG)],
         -1:[(0,HANG),(.09,(62,-6,86,10)),(.25,(-12,26,64,0)),(.36,(-24,28,58,0)),(.55,(-10,20,42,6)),(.95,HANG)]},
        [(.25,7)],FIST,{-1:stride(.05,.22,7,.52,.80)})
@clip
def rage_eruption():
    """Both fists hammer the ground beside it and the crystals burst outward. Hit .35."""
    low=(-9,2,-11,0,-26,0,30);a,b=reach(low,1,(38,8.5,-22)),reach((-8.4,2,-10,0,-24,0,32),1,(38,8.5,-22))
    arm=[(0,HANG),(.10,(70,34,50,-8)),(.21,(142,34,34,-4)),(.35,(*a,0)),(.62,(*b,0)),(.82,(30,22,34,8)),(1.1,HANG)]
    return rage('rage_eruption',1.1,
        [(0,HUNCH),(.10,(-3.4,0,-2,0,-8,0,6)),(.21,(.6,-1,5,0,10,0,-6)),(.35,low),(.62,(-8.4,2,-10,0,-24,0,32)),(.82,(-5,1,-4,0,-18,0,18)),(1.1,HUNCH)],
        {1:arm,-1:arm},[(.35,9)],FIST,extra=T([(0,0),(.32,0,'lin'),(.39,1,'out3'),(.60,.8),(.95,0),(1.1,0)]))
@clip
def rage_rush():
    """Sprints in with both arms cocked back, then drops a double hammer. Hit .65."""
    low=(-8.6,4,-14,0,-28,0,32);a=reach(low,1,(29,8.5,-45))
    arm=[(0,HANG),(.12,(-30,24,62,-8)),(.36,(-44,28,74,-12)),(.52,(132,16,40,-8)),(.55,(136,14,38,-6)),(.65,(*a,0)),(.82,(*a,4)),(1.0,(24,14,28,10)),(1.15,HANG)]
    C=.44;ST=.4;F=8;amp=T([(0,0),(.08,1),(.42,1),(.58,0),(9,0)])
    def gait(q):
        q%=1
        if q<ST:return F*(1-2*q/ST),0
        u=(q-ST)/(1-ST);return -F+2*F*EASE['io'](u),7*sin(pi*u)**.8
    def run_legs(c,f,t,y,fw):
        k=amp(t);R,L=gait(t/C),gait(t/C+.5)
        legs(c,f,y,fw,R=(k*R[0],k*R[1]),L=(k*L[0]+4*(1-amp(max(.42,t)))*T([(0,0),(.55,1),(.85,1),(1.1,0)])(t),k*L[1]),spread=3)
    return rage('rage_rush',1.15,
        [(0,HUNCH),(.12,(-4,0,-12,0,-18,0,26)),(.36,(-4,.6,-15,0,-20,0,31)),(.52,(-.8,0,2,0,8,0,-4)),(.55,(-.6,.4,1,0,7,0,-2)),(.65,low),(.82,(-8.2,3.8,-13,0,-27,0,33)),(1.0,(-4.6,1.4,-5,0,-18,0,18)),(1.15,HUNCH)],
        {1:arm,-1:arm},[(.65,8)],FIST,legs_fn=run_legs)
@clip
def rage_pursuit():
    """Drives the right fist into the ground and holds it there while the spikes run out. Hit .40."""
    low=(-8.8,4,-12,8,-28,12,34);hold=(-8.4,4,-11,8,-26,12,36);spot=(22,8.5,-46)
    a,b=reach(low,1,spot),reach(hold,1,spot)
    return rage('rage_pursuit',1.3,
        [(0,HUNCH),(.14,(-3.4,-1,0,-9,-4,-14,4)),(.27,(-.6,-1.4,4,-14,8,-22,-4)),(.40,low),(.60,hold),(.85,low),(1.05,(-5,2,-5,3,-19,5,20)),(1.3,HUNCH)],
        {1:[(0,HANG),(.14,(66,24,66,-6)),(.27,(146,20,52,-6)),(.40,(*a,0)),(.60,(*b,0)),(.85,(*a,0)),(1.05,(28,12,28,8)),(1.3,HANG)],
         -1:[(0,HANG),(.14,(34,16,46,4)),(.27,(40,22,40,0)),(.40,(-26,30,40,0)),(.85,(-22,30,42,0)),(1.05,(0,18,30,6)),(1.3,HANG)]},
        [(.40,9),(.62,3)],FIST,{-1:stride(.12,.36,6,.88,1.15)},extra=T([(0,0),(.38,0,'lin'),(.46,.7),(.85,.6),(1.1,0),(1.3,0)]))
@clip
def rage_grapple():
    """Snatches a small victim, slams it twice and lets it fly off the second one. Hits .35 and .95."""
    low=(-8.6,3,-12,0,-28,0,32);a=reach(low,1,(28,8.5,-42));up=(142,2,26,-6);top=(-.4,-.6,4,0,10,0,-6)
    arm=[(0,HANG),(.10,(84,-4,16,-12)),(.17,(96,-10,20,8)),(.25,up),(.35,(*a,0)),(.48,(*a,2)),(.76,up),(.82,up),(.95,(*a,0)),(1.06,(72,6,6,-14)),(1.18,(52,12,14,0)),(1.4,HANG)]
    return rage('rage_grapple',1.4,
        [(0,HUNCH),(.10,(-5,2.4,-7,0,-20,0,22)),(.17,(-4,1.8,-4,0,-12,0,14)),(.25,top),(.35,low),(.48,(-8.2,3,-11,0,-27,0,33)),(.76,top),(.82,(-.2,-.6,4,0,10,0,-6)),(.95,low),(1.06,(-6.6,4,-9,0,-22,0,30)),(1.18,(-4.6,2,-4,0,-17,0,18)),(1.4,HUNCH)],
        {1:arm,-1:arm},[(.35,8),(.95,9)],T([(0,0),(.09,-14),(.17,20),(.96,20),(1.03,-16),(1.4,8)]))
@clip
def victory():
    """Gathers itself, then roars with the arms thrown wide. 2.80 s."""
    arm=[(0,HANG),(.40,(26,-2,66,14)),(.62,(-16,46,34,-8)),(1.2,(-12,44,38,-6)),(2.0,(-15,46,34,-8)),(2.35,(8,16,26,6)),(2.8,HANG)]
    return rage('victory',2.8,
        [(0,HUNCH),(.40,(-6.4,0,-6,0,-26,0,16)),(.62,(-1.2,.6,4,0,4,0,26)),(1.2,(-1.8,.6,4,0,2,0,24)),(2.0,(-1.4,.6,4,0,4,0,25)),(2.35,(-3.4,0,-2,0,-17,0,12)),(2.8,HUNCH)],
        {1:arm,-1:arm},[(.62,5)],T([(0,8),(.40,20),(.62,-16),(2.0,-14),(2.5,8),(2.8,8)]),
        extra=T([(0,0),(.50,0,'lin'),(.64,1,'out3'),(1.95,.9),(2.3,0),(2.8,0)]))

@clip
def rise():
    """Out of its false death: starts on the last frame of `death`. A hand twitches, it heaves itself up and lunges. 2.30 s.
    Beats of false_death.js: looks up 1.40, jumps 1.65, hands close 2.00."""
    grab=(92,-6,14,-10)
    arm=lambda k:[(0,(104,20,30,0)),(1.0,(104,20,30,0)),(1.30,(84,24,44,10)),(1.50,(46,30,64,8)),(1.65,(-8,34,66,-8)),(1.85,(112,8,16,-14)),(2.0,grab),(2.12,(88,-8,20,6)),(2.3,HANG)]
    c=rage('rise',2.3,
        [(0,(-11,0,-20,0,-30,0,20)),(1.0,(-11,0,-20,0,-30,0,20)),(1.30,(-11,0,-20,0,-32,0,10)),(1.50,(-9,-1,-16,0,-26,0,36)),(1.65,(-8.5,0,-12,0,-20,0,34)),(1.85,(-2,3,-14,0,-14,0,30)),(2.0,(-4,4,-12,0,-16,0,28)),(2.12,(-4.6,3,-8,0,-18,0,22)),(2.3,HUNCH)],
        {1:arm(1),-1:arm(-1)},[(1.02,5),(2.0,5)],T([(0,6),(1.3,20),(1.6,16),(1.8,-18),(2.0,20),(2.3,8)]),
        extra=T([(0,0),(1.25,0,'lin'),(1.4,.9),(1.8,.5),(2.3,0)]),drool=1.7)
    d=death();end=lambda k:np.array(d.tr[k][-1],float)
    hold=T([(0,1),(.92,1,'lin'),(1.42,0)]);late=T([(0,1),(.86,1,'lin'),(1.36,0)])       # arms and head wake before the trunk
    tw=T([(0,0),(.18,0),(.24,1,'out'),(.34,.1),(.40,.8,'out'),(.52,0),(.70,0),(.78,1.3,'out'),(.95,.6),(1.1,0),(2.3,0)])
    for k in set(c.tr)|set(d.tr):
        bone,ch=k;rest=np.array([1.,1,1] if ch=='scale' else [0.,0,0])
        a=end(k) if k in d.tr else rest;w=late if any(x in bone for x in('shoulder','elbow','wrist','finger','Head')) else hold
        c.tr.setdefault(k,[None]*(c.N+1))
        for f,t in c.frames():
            v=np.array(c.tr[k][f] if c.tr[k][f] is not None else rest,float);u=w(t)
            c.tr[k][f]=list(a*u+v*(1-u))
    for f,t in c.frames():
        u=tw(t)
        c.add('Right elbow',f,[10*u,0,0]);c.add('Right wrist',f,[-22*u,0,0]);c.add('Head',f,[0,-6*u*(t>.6),0])
        for i in (1,2,3):c.add(f'Right finger {i}',f,[(-26 if i%2 else 22)*u,0,0])
    return c
@clip
def boss_grab():
    """Clamps onto another boss: hands close .40, bite .85, headbutt 1.40, hoist 1.65, hurled over the shoulder line 1.95. 2.30 s."""
    clamp=(92,-10,18,8);hug=lambda sum_:(66-sum_,-13,16,12);over=(158,4,30,6)
    arm=[(0,HANG),(.16,(24,34,60,-14)),(.30,(88,16,12,-16)),(.40,clamp),(.62,hug(-6)),(.76,hug(0)),(.85,hug(-34)),(1.0,hug(-34)),(1.12,hug(-11)),(1.26,hug(20)),(1.40,hug(-40)),(1.52,hug(-27)),(1.65,(98,-10,20,10)),(1.82,over),(1.95,(80,2,4,-16)),(2.08,(56,10,16,-8)),(2.3,HANG)]
    return rage('boss_grab',2.3,
        [(0,HUNCH),(.16,(-5,-2,-2,0,-12,0,8)),(.30,(-3.6,3,-10,0,-16,0,22)),(.40,(-4,4,-10,0,-16,0,20)),(.62,(-3,2,-2,0,-4,0,30)),(.76,(-3,1.6,0,0,0,0,36)),(.85,(-5,5,-10,0,-26,0,-4)),(1.0,(-5,5,-10,8,-25,8,2)),(1.12,(-3.4,2,-3,-4,-8,-4,16)),
         (1.26,(-1.6,-1.5,8,0,16,0,16)),(1.40,(-4.6,5.5,-14,0,-28,0,-14)),(1.52,(-4.4,4,-9,0,-18,0,10)),(1.65,(-7,2,-8,0,-20,0,16)),(1.82,(-.4,-1,6,0,14,0,-6)),(1.95,(-6,5,-12,0,-28,0,26)),(2.08,(-5.4,3.4,-8,0,-22,0,22)),(2.3,HUNCH)],
        {1:arm,-1:arm},[(.40,5),(.85,6),(1.40,9),(1.95,8)],T([(0,8),(.18,-18),(.32,-16),(.42,24),(1.88,24),(1.96,-18),(2.3,8)]),
        {1:stride(.16,.36,6,1.98,2.25),-1:stride(1.72,1.92,6,2.0,2.25)},drool=.88)
@clip
def boss_climb():
    """Up the back of something it cannot lift: springs .40, clings, pounds the head .85/1.40/1.95 (R, L, R), double hammer 2.55,
    kicks off 2.75 and lands. 3.40 s."""
    cling=(74,12,44,10);up=(152,14,40,-6);down=(66,-4,6,-4)
    def arm(beats):
        k=[(0,HANG),(.18,(-24,24,50,-8)),(.40,(120,10,16,-14)),(.66,cling)]
        for b in (.85,1.40,1.95):
            k+=[(b-.12,up),(b,down),(b+.12,(62,2,20,4)),(b+.24,cling)] if b in beats else [(b-.05,cling)]
        return k+[(2.34,(160,8,34,-6)),(2.42,(160,8,34,-6)),(2.55,(64,-6,6,-2)),(2.70,(70,0,30,4)),(2.86,(40,40,20,-10)),(3.10,(10,34,30,0)),(3.4,HANG)]
    wrap=T([(0,0),(.40,0,'in'),(.62,1,'out'),(2.70,1,'lin'),(2.95,0),(3.4,0)])
    def climb_legs(c,f,t,y,fw):
        w=wrap(t);legs(c,f,y,fw,spread=4)
        for side,s in SIDES:
            for part,q in (('thigh',(62,0,s*20)),('shin',(-34,0,0)),('ankle',(24,0,0))):
                v=c.tr[(side+part,'rotation')][f];c.k(side+part,f,[a+(b-a)*w for a,b in zip(v,q)])
    return rage('boss_climb',3.4,
        [(0,HUNCH),(.18,(-8,0,-8,0,-24,0,20)),(.40,(0,2,2,0,2,0,-4)),(.62,(-1,1,-8,0,-14,0,18)),
         (.74,(0,0,-2,-8,0,-16,6)),(.85,(-1.6,1,-12,10,-22,16,26)),(1.09,(-1,1,-8,0,-14,0,18)),
         (1.28,(0,0,-2,8,0,16,6)),(1.40,(-1.6,1,-12,-10,-22,-16,26)),(1.64,(-1,1,-8,0,-14,0,18)),
         (1.83,(0,0,-2,-8,0,-16,6)),(1.95,(-1.6,1,-12,10,-22,16,26)),(2.18,(-1,1,-8,0,-14,0,18)),
         (2.36,(1,-1,5,0,14,0,-8)),(2.42,(1,-1,5,0,14,0,-8)),(2.55,(-2,1.6,-15,0,-30,0,34)),(2.72,(-1.6,1,-10,0,-20,0,24)),(2.88,(0,-1,6,0,0,0,8)),(3.10,(-8,0,-6,0,-26,0,24)),(3.4,HUNCH)],
        {1:arm((.85,1.95)),-1:arm((1.40,))},[(.85,7),(1.40,7),(1.95,7),(2.55,10),(3.10,6)],T([(0,8),(.2,-10),(.40,-18),(.62,20),(2.72,20),(2.86,-14),(3.4,8)]),legs_fn=climb_legs,drool=.9)

# The attack clips are keyed from the upright bind pose. Idle and run are hunched, so without this the Zombie would
# straighten up at both ends of every swing. Only the upper body, and only outside the wind-up and the recovery.
SETTLED={'attack','attack_cleave','attack_uppercut','throw','teleport','roar','vortex','throw_barrage','spawn'}
def slouch():
    out={'Chest':(HUNCH[4],0,0),'Head':(HUNCH[6],0,0)}
    for side,s in SIDES:
        out.update({side+'shoulder':(HANG[0],0,s*HANG[1]),side+'elbow':(HANG[2],0,0),side+'wrist':(HANG[3],0,0)})
        out.update({f'{side}finger {i}':(8,0,0) for i in (1,2,3)})
    return out
def settle(c,name,vals):
    to=slouch().get(name)
    if c.name not in SETTLED or not to:return vals
    head=T([(0,0 if c.name=='spawn' else 1),(.16,0),(c.L-.35,0),(c.L,1)])
    return [[v+head(i/FPS)*o for v,o in zip(row,to)] for i,row in enumerate(vals)]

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
    if c.name in SETTLED:
        for b in slouch():c.tr.setdefault((b,'rotation'),[[0.,0.,0.] for _ in range(c.N+1)])
    for (bone,ch),vals in c.tr.items():
        assert all(v is not None for v in vals),(c.name,bone,ch)
        if c.loop=='loop':
            assert np.abs(np.array(vals[0])-np.array(vals[-1])).max()<2e-3,('seam',c.name,bone,ch,vals[0],vals[-1])
            vals[-1]=vals[0]
        elif c.name not in RAGE:   # fade tiny lag residue (<0.5) so clips start/end exactly at rest
            rest=np.array([1.,1,1] if ch=='scale' else [0.,0,0]);V=np.array(vals);n=6
            ends=([0] if c.name!='spawn' else [])+([len(V)-1] if c.loop=='once' else [])
            for e in ends:
                r=V[e]-rest;assert np.abs(r).max()<.5,('residue',c.name,bone,ch,e,r)
                for i in range(n):
                    j=e+i if e==0 else e-i;V[j]-=r*(1-i/n)
            vals=[list(v) for v in V]
            if ch=='rotation':vals=settle(c,bone,vals)
        ks=a['animators'].setdefault(G[bone]['uuid'],dict(name=bone,type='bone',keyframes=[]))['keyframes']
        for i in reduce(vals,tol(ch)):
            ks.append(dict(channel=ch,time=round(i/FPS,4),uuid=str(uuid.uuid4()),interpolation='linear',
                           data_points=[dict(zip('xyz',[str(round(x,3)+0.0) for x in vals[i]]))]))
    return a
def check(c,a):
    for an in a['animators'].values():
        base=slouch().get(an['name'],(0.,0.,0.)) if c.name in SETTLED else (0.,0.,0.)
        at=lambda ch,v:all(abs(x-r)<1e-3 for x,r in zip(v,(1.,1.,1.) if ch=='scale' else base if ch=='rotation' else (0.,0.,0.)))
        for ch in {k['channel'] for k in an['keyframes']}:
            ks=sorted([k for k in an['keyframes'] if k['channel']==ch],key=lambda k:k['time'])
            assert ks[0]['time']==0 and abs(ks[-1]['time']-c.L)<1e-6
            v=lambda k:[float(x) for x in k['data_points'][0].values()]
            if c.loop=='loop':assert v(ks[0])==v(ks[-1])
            if c.name not in RAGE|{'spawn'} and c.loop!='loop':assert at(ch,v(ks[0])),(c.name,an['name'],ch,v(ks[0]))
            if c.loop=='once' and c.name not in RAGE:assert at(ch,v(ks[-1])),(c.name,an['name'],ch,v(ks[-1]))

ORDER=['idle','walk','run','attack','attack_cleave','attack_uppercut','throw','teleport','roar','hurt','look_at_target','spawn','death','vortex','throw_barrage','rage_counter','rage_eruption','rage_rush','rage_pursuit','rage_grapple','victory','rise','boss_grab','boss_climb']
args=[x for x in sys.argv[1:] if x!='--write'];WRITE='--write' in sys.argv or not args
only=args or list(CLIPS)
frozen={x['name']:json.dumps(x,sort_keys=True) for x in m['animations'] if x['name'] not in only}
for name in only:
    c=CLIPS[name]();a=build(c);check(c,a)
    m['animations']=[x for x in m['animations'] if x['name']!=name]+[a]
    t0=4.4 if name=='spawn' else 0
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
