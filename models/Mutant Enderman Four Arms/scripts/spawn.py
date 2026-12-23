"""Author the entrance: spawn, then spawn_roar. Run with --save after animate.py.

Same key format and solver as melee.py. spawn starts with the whole body below the ground, claws its way out and ends
looming on PERCH, where spawn_roar begins. spawn_roar ends on the first frame of idle.
Both keep the lengths and the roar time (0.6 s) that enderman.js relies on.
"""
import melee
from melee import *
from combos import both

claw=dict(grip=24,spread=15)
def grab(x,z,y=9,k=1.2,**kw):
    """A hand planted on the ground, elbow high."""
    return fist(x,y,z,(.9,1,.5),k=k,**{**claw,'clav':(0,6,8),**kw})
under=lambda x=20,z=-22:fist(x,-34,z,(.8,.4,.6),k=1.,**claw)
high=lambda x,z:fist(x,34,z,(.8,.2,.8),k=1.25,**{**claw,'grip':10,'clav':(0,8,18)})
def deep(y,F=0):return dict(F=(3,y+F,-4,0,-10),f=(3,y+F-4,4,0,-10))
# Hunched and wide, the head low, staring out from under its brow.
PERCH=dict(pos=(0,-18,-3),P=(-12,0,0),S=(-22,0,0),C=(-21,0,0),gaze=(-7,0,0),roar=.3,
    **both(arm(42,50,-10,(1,.2,.8),30,(6,0,0),k=1.12,clav=(0,4,16),spread=15),arm(34,38,-19,(1,.1,.7),30,(6,0,0),k=1.08,clav=(0,6,2),spread=15)),F=(6,0,-12,0,-18),f=(6,0,7,-14,-18))

def spawn():
    ground=dict(A=grab(29,-33),B=grab(32,-30),a=grab(38,-13,k=1.12),b=grab(39,-11,k=1.12))
    crouch=dict(pos=(0,-22,-5),P=(-16,0,0),S=(-25,0,0),C=(-24,0,0),gaze=(-40,0,0),roar=.2,F=(6,0,-10,0,-18),f=(6,0,8,-18,-18),**both(prop(26,-40),prop(37,-22,1.1)))
    return 2.4,[
    K(0,pos=(0,-104,0),P=(-4,0,0),S=(-10,0,0),C=(-8,0,0),gaze=(6,0,0),roar=0,A=under(),B=under(),a=under(26,-10),b=under(26,-10),**deep(-100)),
    # One claw, then the other.
    K(.13,pos=(-2,-96,0),A=high(27,-26),**deep(-92)),
    K(.23,1,jolt=1.,A=grab(29,-33),B=under(24,-24)),
    K(.37,pos=(2,-88,0),P=(-4,-6,0),S=(-10,-6,0),C=(-10,-8,0),B=high(30,-24),**deep(-84)),
    K(.47,1,jolt=1.,B=grab(32,-30)),
    # Hauls the head and chest up, slams the lower pair down.
    K(.70,pos=(-3,-62,-1),P=(-5,8,4),S=(-12,8,4),C=(-12,10,6),gaze=(-2,-12,8),roar=.5,a=high(36,-10),b=under(30,-10),**deep(-58)),
    K(.80,1,jolt=1.2,a=ground['a'],b=high(38,-8)),
    K(.93,1,jolt=1.2,pos=(3,-52,-2),P=(-6,-8,-4),S=(-14,-8,-4),C=(-14,-10,-6),gaze=(-4,12,-8),roar=.7,b=ground['b'],**deep(-46)),
    # One heave and the legs come out; it lands on all fours.
    K(1.13,pos=(0,-8,-2),P=(-8,0,0),S=(-10,0,0),C=(-4,0,0),gaze=(8,0,0),roar=1,F=(5,14,-8,-14,-14),f=(5,11,5,-20,-14),**both(arm(38,58,-8,(1,.1,.8),k=1.15,clav=(0,-4,14),**claw),arm(33,38,-14,(1,.1,.8),k=1.1,clav=(0,-2,2),**claw))),
    K(1.27,1,jolt=2.8,**{**crouch,'roar':.6}),
    K(1.42,**{**crouch,'pos':(0,-22.5,-5),'gaze':(-44,0,0)}),
    # The head comes up first, crooked, then the shoulders.
    K(1.70,**{**crouch,'pos':(0,-21.5,-5),'gaze':(-14,6,20),'roar':.3}),
    K(1.83,**{**crouch,'pos':(0,-21,-5),'gaze':(-8,-8,-17),'roar':.4}),
    K(2.13,**{**PERCH,'pos':(0,-19,-3.5),'gaze':(-9,3,6)}),
    K(2.4,**PERCH)]
def prop(x,z,k=1.18):return fist(x,11.5,z,(1,.6,.4),k=k,grip=62,clav=(0,10,-4))
def spawn_roar():
    coil=dict(pos=(0,-16,0),P=(-10,0,0),S=(-22,0,0),C=(-23,0,0),gaze=(-20,0,0),roar=.15,**both(arm(12,62,-25,(1,-.1,.4),84,clav=(0,12,0)),arm(13,54,-31,(1,-.3,.4),84,clav=(0,10,0))))
    def wide(y=86,k=1.42,out=48):return both(arm(out,y,-6,(.5,-.8,.6),k=k,clav=(0,-10,18),grip=14,spread=17),arm(out+1,y-40,-9,(.6,-.6,.8),k=k-.06,clav=(0,-8,3),grip=14,spread=17))
    # The chest opens while the head thrusts forward: it roars at its victim, not at the sky.
    roar=dict(pos=(0,-13,-9),P=(-9,0,0),S=(-5,0,0),C=(3,0,0),gaze=(2,0,0),roar=1,**wide(),F=(7,0,-19,0,-18),f=(7,0,8,-20,-18))
    claws=both(arm(36,52,-20,(1,-.1,.7),46,k=1.1,clav=(0,8,8),spread=14),arm(26,40,-27,(1,-.1,.6),46,k=1.06,clav=(0,8,0),spread=14))
    return 2.2,[
    K(0,**PERCH),
    K(.27,**coil),K(.37,**{**coil,'pos':(.8,-16.6,0),'C':(-25,2,1)}),K(.47,**{**coil,'pos':(-.8,-17.2,0),'C':(-26,-2,-1),'roar':.3}),
    K(.60,1,jolt=2.8,**{**roar,'pos':(0,-10,-10),'C':(7,0,0),'gaze':(7,0,0),**wide(92,1.5,49)}),
    K(.80,**roar),K(.97,**{**roar,'pos':(1,-13.6,-9.5),'C':(2,6,2),'gaze':(0,17,9)}),K(1.17,**{**roar,'pos':(-1,-13.8,-9.5),'C':(2,-6,-2),'gaze':(0,-17,-9)}),K(1.33,**{**roar,'pos':(0,-14,-9),'gaze':(-2,0,0),'roar':.9}),
    K(1.63,pos=(0,-14,-7),P=(-8,0,0),S=(-17,0,0),C=(-17,0,0),gaze=(-6,0,8),roar=.35,**claws,F=(4,0,-12,0,-12),f=(4,0,6,-10,-12)),
    K(2.2,end=1)]

CLIPS_=[spawn,spawn_roar]
NAMES=[f.__name__ for f in CLIPS_]
melee.CLIPS.update({f.__name__:(f,1) for f in CLIPS_})
melee.SETUP.update(spawn=dict(open='az',join=dict(z=('spawn_roar',0))),spawn_roar=dict(open='a'))
CALM=.6    # seconds in which the roar settles from the fighting stance into idle
def make(name):
    d,frames,hit,jumps=build(name)
    if name=='spawn_roar':
        rest=pose('idle',0)
        for i,p in enumerate(frames):
            w=ease((i/FPS-d+CALM)/CALM)
            for k in p:
                if not k.endswith('.scale'):p[k]=p[k]+w*(np.array(rest.get(k,[0,0,0]),float)-np.array(P0.get(k,[0,0,0]),float))
    c,off=encode(name,d,frames,jumps)
    return c,f"{name} {d:.2f}s hit {hit} between-frame error {off:.1f} split {({k:list(v) for k,v in jumps.items() if v})}"

if __name__=='__main__':
    for name in NAMES:
        c,note=make(name);print(note)
        i=next(i for i,a in enumerate(model['animations']) if a['name']==c['name'])
        model['animations'][i]=c      # in place: the order is the pose order
    if '--save' in sys.argv:save()
