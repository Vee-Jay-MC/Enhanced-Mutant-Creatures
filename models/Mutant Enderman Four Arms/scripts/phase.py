"""Author the phase changes and the death clip. Run with --save after melee.py.

Same key format and solver as melee.py. enrage and awaken start and end on the stance.
death starts on the stance and ends with the body folded into nothing (Root scale); it holds there.
"""
import melee
from melee import *
from combos import both
from react import flail,slump,hang,prop,loose

coil=both(arm(12,62,-25,(1,-.1,.4),84,clav=(0,12,0)),arm(11,51,-29,(1,-.3,.4),84,clav=(0,10,0)))
def spread(y=88,k=1.4,out=48,**kw):
    c={**dict(grip=6,spread=17),**kw}
    return both(arm(out,y,-2,(.5,-.8,.6),k=k,clav=(0,-10,18),**c),arm(out+1,y-38,-2,(.6,-.6,.8),k=k-.06,clav=(0,-8,3),**c))
clutch=both(arm(13,86,-19,(1,-.2,.2),36,clav=(0,8,14),spread=9),arm(10,56,-27,(1,-.2,.2),60,clav=(0,10,0)))

def enrage():
    low=dict(pos=(0,-17,-1),P=(-9,0,0),S=(-19,0,0),C=(-20,0,0),gaze=(-18,0,0),roar=.2,**coil,F=(4,0,-6,0,-14),f=(4,0,6,-8,-14))
    high=dict(pos=(0,-7,-4),P=(0,0,0),S=(5,0,0),C=(12,0,0),gaze=(16,0,0),roar=1,**spread(80,1.3,45),F=(5,0,-11,0,-18),f=(5,0,7,-8,-18))
    return 2.8,[
    K(.30,**low),K(.48,**{**low,'pos':(.8,-17.8,-1),'C':(-22,2,1)}),K(.66,**{**low,'pos':(-.8,-18.3,-1),'C':(-23,-2,-1),'roar':.3}),K(.84,**{**low,'pos':(.4,-19,-1),'C':(-24,0,0),'roar':.36}),
    K(1.0,1,jolt=2.8,**{**high,'pos':(0,-4,-4),'C':(16,0,0),'gaze':(22,0,0),**spread()}),
    K(1.24,**high),K(1.44,**{**high,'pos':(.8,-7.6,-4),'gaze':(14,8,6)}),K(1.66,**{**high,'pos':(-.8,-7.6,-4),'gaze':(14,-8,-6)}),K(1.88,**{**high,'gaze':(12,0,0)}),
    K(2.28,pos=(0,-9,-5),P=(-5,0,0),S=(-12,0,0),C=(-12,0,0),gaze=(-8,0,0),roar=.2,**both(arm(32,50,-6,(.9,-.2,.8),60),arm(23,43,-18,(.8,-.4,.6),50)),F=(2,0,-9),f=(2,0,3)),
    K(2.8,end=1)]
def awaken():
    grip=dict(pos=(0,-19,-1),P=(-11,0,0),S=(-22,0,0),C=(-21,0,0),gaze=(-24,0,0),roar=.36,**clutch,F=(4,0,-7,0,-14),f=(4,0,7,-14,-14))
    air=dict(P=(4,0,0),S=(8,0,0),C=(13,0,0),gaze=(20,0,0))
    # The body rises out of its crouch and hangs with loose feet until the blast.
    up=lambda y,**kw:dict(pos=(0,y,0),F=(1,y+13,-4,-26,-6,1),f=(1,y+11,5,-34,-6,1),**{**air,**kw})
    return 3.8,[
    K(.14,1,jolt=1.6,pos=(0,-8,6),P=(6,0,0),S=(9,0,0),C=(13,0,0),gaze=(12,5,8),roar=.8,**flail(),F=(2,0,3,0,-10),f=(2,0,4,0,-10)),
    K(.46,**grip),K(.66,**{**grip,'pos':(1.6,-19.6,-1),'C':(-23,5,3),'gaze':(-26,10,10)}),K(.88,**{**grip,'pos':(-1.6,-20,-1),'C':(-23,-5,-3),'gaze':(-26,-10,-10),'roar':.6}),
    K(1.10,**{**grip,'pos':(0,-20.5,-1)}),
    K(1.62,**up(6,gaze=(6,0,0),C=(2,0,0)),roar=.4,**both(arm(24,50,-20,(1,-.2,.5),40),arm(19,38,-23,(1,-.3,.5),40))),
    K(2.10,**up(12,C=(-4,0,0),S=(-4,0,0),gaze=(-4,0,0)),roar=.36,**coil),
    K(2.30,1,jolt=2.6,**up(17,C=(18,0,0),gaze=(28,0,0)),roar=1,**spread(90,1.45,50)),
    K(2.52,**up(16,C=(16,0,0),gaze=(26,0,0)),roar=1,**spread(84,1.32,47)),
    K(2.80,**up(14)),
    K(3.02,1,jolt=2.2,pos=(0,-19,-3),P=(-11,0,0),S=(-19,0,0),C=(-18,0,0),gaze=(-10,0,0),roar=.7,**both(arm(37,54,2,(.8,.2,1),50),arm(33,36,-3,(.9,.1,.9),50)),F=(5,0,-10,0,-16),f=(5,0,8,-18,-16)),
    K(3.18,pos=(0,-18,-3),C=(-17,0,0),roar=.36),
    K(3.8,end=1)]
def death():
    kneel=slump(pos=(0,-22,-3),gaze=(-36,0,8),roar=.36)
    arch=dict(pos=(0,-15,-1),P=(1,0,0),S=(9,0,0),C=(18,0,0),gaze=(38,0,0),roar=1,**spread(70,1.2,42,grip=20),F=(5,0,-10,0,-16),f=(5,0,8,-16,-16))
    ball=dict(pos=(0,-19,0),P=(-12,0,0),S=(-24,0,0),C=(-25,0,0),gaze=(-28,0,0),roar=0,**both(arm(5,67,-25,(1,.1,.1),70,clav=(0,16,0)),arm(4,53,-29,(1,-.2,.1),70,clav=(0,12,0))))
    return 5.8,[
    K(.13,1,jolt=3.,pos=(-3,-6,10),P=(9,-8,3),S=(15,-7,4),C=(21,-10,7),gaze=(28,6,12),roar=1,**flail(46,80,3,1.25),F=(3,0,6,0,-12),f=(3,0,7,0,-12)),
    K(.50,pos=(3,-13,5),P=(-4,6,-4),S=(-13,6,-4),C=(-14,9,-7),gaze=(-18,-6,-12),roar=.4,A=arm(8,64,-25,(1,0,.2),40,clav=(0,12,4),spread=9),a=arm(16,41,-23,(1,-.2,.5),40),B=arm(38,50,-2,(.9,-.1,.8),24,spread=12),b=arm(31,37,-8,(.9,-.1,.7),24,spread=12),F=(4,0,-3,0,-12),f=(4,0,8,-8,-12)),
    K(.94,pos=(-3,-10,1),P=(-2,-6,4),S=(-6,-6,4),C=(-6,-8,6),gaze=(-4,8,12),roar=.5),
    K(1.16,1,jolt=1.6,pos=(-4,-9,8),P=(6,-10,4),S=(8,-9,5),C=(11,-13,8),gaze=(12,10,16),roar=.9,A=arm(41,76,-8,(.7,-.5,.8),k=1.15,clav=(0,-10,14),**loose),a=arm(38,46,-6,(.8,-.3,.8),k=1.1,clav=(0,-8,3),**loose),B=arm(6,64,-26,(1,0,.2),40,clav=(0,12,4),spread=9)),
    K(1.60,pos=(2,-13,3),P=(-6,4,-3),S=(-14,4,-3),C=(-14,6,-5),gaze=(-14,-8,-14),roar=.36,**both(hang(33,46),hang(26,40,-22))),
    K(2.04,pos=(-1,-12,1),S=(-12,-2,2),C=(-11,-3,3),gaze=(-10,6,8)),
    K(2.36,1,jolt=2.2,**{**kneel,'pos':(0,-23,-3.5),'roar':.8}),
    K(2.80,**kneel),K(3.20,**{**kneel,'pos':(0,-21,-3),'C':(-19,0,0),'gaze':(-30,0,-8)}),
    K(3.70,1,jolt=1.2,**arch),
    K(3.94,**{**arch,'pos':(.9,-14.4,-1),'gaze':(40,5,5),'C':(20,2,1)}),K(4.16,**{**arch,'pos':(-.9,-14,-1),'gaze':(42,-5,-5),'C':(21,-2,-1)}),K(4.36,**{**arch,'pos':(.9,-13.6,-1),'gaze':(43,4,4),'C':(22,2,1)}),
    K(4.58,**{**arch,'pos':(0,-13,-1),'C':(24,0,0),'gaze':(45,0,0),**spread(76,1.28,45)}),
    K(4.86,**ball),K(5.8,**ball)]

# How far the dying body has slipped away: short flickers, then folded into a point at chest height.
SLIP=[(.86,0),(.90,.8),(.97,.5),(1.03,0),(1.84,0),(1.88,.85),(1.95,.55),(2.02,0),(3.30,0),(3.34,.5),(3.40,0)]
def fade(t):
    u=float(np.interp(t,*zip(*SLIP)));thin=1-.8*u;tall=1+.18*u
    v=ease((t-4.80)/.42);shrink=max(.002,(1+.10*sin(pi*min(1,v*1.4))*(1-v))*(1-v))
    return {'Root.scale':[thin*shrink,tall*shrink,thin*shrink],'Root.position':[0,34*(1-shrink),0]}

CLIPS_=[enrage,awaken,death]
NAMES=[f.__name__ for f in CLIPS_]
melee.CLIPS.update({f.__name__:(f,1) for f in CLIPS_})
melee.SETUP['death']=dict(open='z',extra=fade)
def make(name):return melee.make(name)      # importing this module in a worker registers the clips

if __name__=='__main__':
    melee.make=make
    melee.main(NAMES)
