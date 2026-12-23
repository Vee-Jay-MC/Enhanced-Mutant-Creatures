"""Author the 17 damage reaction clips. Run with --save after melee.py.

Same key format and solver as melee.py. Shared poses:
GUARD   guard_start ends on it, guard_loop cycles, guard_hit begins and ends on it, guard_counter and guard_break begin on it.
STUN    stun_start and guard_break end on it, stun_loop cycles, stun_end begins on it.
"""
import melee
from melee import *
from combos import both

loose=dict(grip=26,spread=13)
def flail(out=40,y=64,z=-2,k=1.12):
    """All four hands thrown open."""
    return both(arm(out,y,z,(.7,-.5,.9),k=k,clav=(0,-10,12),**loose),arm(out-3,y-24,z-3,(.8,-.3,.9),k=k,clav=(0,-8,3),**loose))
def shell(z=0,**kw):
    """Forearms stacked upright in front of the head and chest."""
    return both(arm(9,85,-29+z,(.8,-1,.1),84,clav=(0,14,8),**kw),arm(9,62,-33+z,(1,-.4,.1),84,clav=(0,12,0),**kw))
GUARD=dict(pos=(0,-15,-1),P=(-7,0,0),S=(-13,0,0),C=(-13,0,0),gaze=(-13,0,0),roar=0,**shell(),F=(4,0,-9,0,-14),f=(4,0,7,-14,-14))
prop=lambda x=25,z=-39:fist(x,12,z,(1,.3,.2),k=1.15,grip=24,spread=13,clav=(0,8,-6))
hang=lambda x=29,y=43,z=-19:arm(x,y,z,(1,.1,.6),22,(-8,0,0),spread=12,clav=(0,6,-8))
def slump(**kw):return {**dict(pos=(0,-21,-3),P=(-14,0,0),S=(-23,0,0),C=(-22,0,0),gaze=(-33,0,5),roar=.36,**both(hang(),prop()),F=(5,0,-11,0,-16),f=(5,0,8,-20,-16)),**kw}
STUN=slump()

def hurt_front():return .7,[
    K(.10,1,jolt=1.3,pos=(0,-8,7),P=(6,0,0),S=(9,0,0),C=(13,0,0),gaze=(15,3,5),roar=.7,**flail(),F=(1,0,3,0,-8),f=(1,0,4,0,-8)),
    K(.24,pos=(0,-11,5),P=(1,0,0),S=(-2,0,0),C=(0,0,0),gaze=(-4,-2,-3),roar=.36,**flail(35,55,-8,1.05)),
    K(.7,end=1)]
def hurt_back():return .7,[
    K(.10,1,jolt=1.3,pos=(0,-10,-9),P=(-9,0,0),S=(-6,0,0),C=(7,0,0),gaze=(16,-3,-4),roar=.7,**both(arm(38,58,12,(.6,-.2,1),k=1.1,clav=(0,-18,8),**loose),arm(35,40,6,(.8,-.1,1),k=1.08,clav=(0,-12,0),**loose)),F=(1,0,-14),f=(1,0,2,-12)),
    K(.26,pos=(0,-13,-8),P=(-9,0,0),S=(-15,0,0),C=(-15,0,0),gaze=(-14,2,3),roar=.36,**flail(34,52,-8,1.05)),
    K(.7,end=1)]
def hurt_side():return .7,[
    K(.10,1,jolt=1.3,pos=(-6,-9,3),P=(0,-9,6),S=(-3,-10,8),C=(-2,-14,11),gaze=(-4,8,15),roar=.7,A=arm(20,60,-18,(1,-.1,.7),50),a=arm(17,40,-20,(1,-.2,.6),50),B=arm(44,66,-4,(.7,-.5,.8),k=1.15,clav=(0,-6,14),**loose),b=arm(41,42,-6,(.8,-.3,.8),k=1.1,clav=(0,-6,4),**loose),F=(0,0,2),f=(8,0,0,0,-12)),
    K(.26,pos=(-5,-12,1),P=(-5,-4,2),S=(-11,-5,3),C=(-12,-7,4),gaze=(-12,2,-4),roar=.36,A=GU,a=GL,B=arm(35,53,-8,(.8,-.3,.8),50),b=arm(28,40,-14,(.8,-.3,.7),50)),
    K(.7,end=1)]
def knockback():
    drag=fist(37,11,-31,(1,.1,.4),k=1.2,grip=20,spread=14,clav=(0,4,-4))
    low=dict(pos=(0,-20,3),P=(-13,0,0),S=(-20,0,0),C=(-15,0,0),gaze=(-6,0,0),F=(5,0,-13,0,-16),f=(5,0,10,-24,-16))
    return 1.4,[
    K(.12,1,jolt=2.,pos=(0,-7,9),P=(8,0,0),S=(13,0,0),C=(18,0,0),gaze=(17,4,6),roar=1,**flail(44,74,-4,1.2),F=(3,4,-8,14,-10),f=(3,0,3,0,-10)),
    K(.34,1,jolt=.9,**low,roar=.6,**both(arm(43,60,2,(.7,-.4,.9),k=1.15,clav=(0,-8,12),**loose),drag)),
    K(.72,**{**low,'pos':(0,-19,1),'C':(-18,0,0)},roar=.36),
    K(1.0,pos=(0,-12,-2),P=(-6,0,0),S=(-15,0,0),C=(-15,0,0),gaze=(-10,0,0),roar=.2,**both(arm(32,50,-6,(.9,-.2,.8),50),arm(22,42,-18,(.8,-.3,.6),50)),F=(2,0,-6),f=(2,0,3)),
    K(1.4,end=1)]
def stagger_light():return 1.3,[
    K(.12,1,jolt=1.7,pos=(-4,-8,8),P=(6,-10,4),S=(9,-9,5),C=(14,-14,8),gaze=(15,8,12),roar=.8,A=arm(41,72,4,(.7,-.4,.9),k=1.15,clav=(0,-14,14),**loose),a=arm(38,46,0,(.8,-.2,.9),k=1.1,clav=(0,-10,3),**loose),B=arm(26,62,-18,(1,-.3,.5),45),b=arm(22,42,-20,(1,-.3,.5),45),F=(2,0,9,-8,-10),f=(3,0,3,0,-10)),
    K(.36,pos=(2,-13,6),P=(-2,6,-3),S=(-10,6,-3),C=(-11,9,-5),gaze=(-16,-6,-10),roar=.36,**both(arm(33,46,-8,(.9,-.1,.8),28,spread=11),arm(24,38,-16,(.8,-.2,.7),28,spread=11)),F=(2,0,8),f=(4,0,8,-10,-12)),
    K(.62,pos=(-1,-12,4),P=(-5,-2,1),S=(-14,-3,2),C=(-15,-4,3),gaze=(-17,6,8)),
    K(.90,pos=(0,-9,0),P=(-4,0,0),S=(-12,0,0),C=(-12,0,0),gaze=(-9,-2,-2),roar=0,**both(GU,GL),F=(1,0,0),f=(1,0,2)),
    K(1.3,end=1)]
def stagger_heavy():
    knee=dict(pos=(2,-22,-3),P=(-14,8,-3),S=(-24,6,-3),C=(-23,8,-5),gaze=(-27,-5,-7),F=(5,0,-14,0,-16),f=(4,0,11,-30,-14),A=arm(42,60,-10,(1,0,.6),30,spread=11,clav=(0,4,-4)),a=fist(21,22,-36,(1,.2,.3),k=1.05,grip=62,clav=(0,8,0)),B=hang(33,50),b={**prop(27,-39),'at':(27,17,-39)})
    return 2.3,[
    K(.13,1,jolt=2.4,pos=(-3,-7,10),P=(9,-10,3),S=(14,-8,4),C=(20,-12,7),gaze=(24,7,12),roar=1,**flail(45,78,2,1.22),F=(3,0,8,-10,-12),f=(3,0,6,0,-12)),
    K(.38,pos=(3,-13,9),P=(1,8,-4),S=(-5,8,-4),C=(-6,12,-7),gaze=(-8,-10,-14),roar=.5,**flail(39,52,-5,1.1),F=(3,0,4,0,-12),f=(5,0,12,-10,-14)),
    K(.68,1,jolt=1.6,**knee,roar=.8),
    K(1.05,**{**knee,'pos':(1.5,-20.5,-3),'S':(-21,5,-3),'C':(-18,7,-4),'gaze':(-18,-3,-4)},roar=.45),
    K(1.38,**{**knee,'pos':(1.8,-21.6,-3),'C':(-22,7,-4),'gaze':(-24,-2,4)},roar=.36),
    K(1.80,pos=(0,-12,-3),P=(-6,2,0),S=(-15,1,0),C=(-14,2,0),gaze=(-9,0,0),roar=.36,**both(arm(32,49,-6,(.9,-.1,.8),50),arm(22,42,-18,(.8,-.3,.6),50)),F=(2,0,-8),f=(2,0,3)),
    K(2.3,end=1)]
def stun_start():return 1.3,[
    K(.14,1,jolt=2.4,pos=(0,-6,9),P=(9,0,0),S=(15,0,0),C=(21,0,0),gaze=(30,-6,-12),roar=1,**flail(46,80,4,1.25),F=(3,0,5,0,-12),f=(3,0,7,0,-12)),
    K(.44,pos=(4,-9,5),P=(2,-5,-5),S=(0,-5,-6),C=(-1,-8,-8),gaze=(2,10,-18),roar=.5,**both(arm(36,48,-2,(.9,-.1,.8),24,spread=12),arm(30,36,-8,(.9,-.1,.7),24,spread=12)),F=(5,0,3,0,-14),f=(3,0,8,-8,-12)),
    K(.66,pos=(-3,-12,3),P=(-4,4,4),S=(-10,4,4),C=(-10,6,6),gaze=(-10,-8,14)),
    K(.92,1,jolt=1.5,**slump(pos=(0,-22.5,-3.5),C=(-24,0,0),roar=.7)),
    K(1.3,**STUN)]
def stun_loop():return 1.8,[
    K(0,**STUN),K(.45,**slump(pos=(1.2,-20,-3),S=(-21,2,0),C=(-18,3,2),gaze=(-28,-6,-7),roar=.5)),K(.9,**slump(pos=(0,-21.6,-3),C=(-23,0,0),gaze=(-35,0,-6))),
    K(1.35,**slump(pos=(-1.2,-20,-3),S=(-21,-2,0),C=(-18,-3,-2),gaze=(-28,6,6),roar=.5)),K(1.8,**STUN)]
def stun_end():return 1.6,[
    K(0,**STUN),
    K(.22,**slump(pos=(0,-22,-3),gaze=(-30,14,8),roar=.2)),K(.36,**slump(pos=(0,-21.5,-3),gaze=(-28,-14,-8),roar=.2)),K(.50,**slump(pos=(0,-20,-3),gaze=(-24,8,4),roar=.36)),
    K(.86,1,jolt=1.2,pos=(0,-9,-4),P=(-3,0,0),S=(-4,0,0),C=(2,0,0),gaze=(4,0,0),roar=1,**both(arm(41,60,4,(.7,-.3,1),40,k=1.12,clav=(0,-16,8)),arm(37,40,2,(.8,-.1,1),40,k=1.08,clav=(0,-10,0))),F=(3,0,-9,0,-12),f=(3,0,4,0,-12)),
    K(1.08,pos=(0,-10,-4),S=(-6,0,0),C=(-1,0,0),roar=.8),
    K(1.6,end=1)]
def guard_start():return .4,[K(.18,1,jolt=.7,**{**GUARD,'pos':(0,-16.5,0),**shell(2)}),K(.4,**GUARD)]
def guard_loop():return 1.,[
    K(0,**GUARD),K(.5,**{**GUARD,'pos':(0,-14.2,-1.4),'C':(-11,0,0),'gaze':(-11,0,0),**shell(-1)}),K(1.,**GUARD)]
def guard_hit():return .4,[
    K(0,**GUARD),K(.08,1,jolt=1.1,**{**GUARD,'pos':(0,-17,5),'P':(-3,0,0),'S':(-9,0,0),'C':(-7,0,0),'gaze':(-8,0,3),'roar':.36,**shell(6)}),K(.4,**GUARD)]
def guard_counter():return 1.5,[
    K(0,**GUARD),
    K(.18,**{**GUARD,'pos':(0,-17.5,5),'P':(-3,0,0),'S':(-13,0,0),'C':(-15,0,0),'roar':.36,**shell(4,k=1.05)}),
    K(.30,1,jolt=2.,pos=(0,-12,-15),P=(-9,0,0),S=(-8,0,0),C=(-3,0,0),gaze=(-4,0,0),roar=1,**both(fist(48,76,-78,(.4,-1,.3),k=1.5,clav=(0,6,10),grip=8,spread=16),fist(46,36,-74,(.4,-.6,.5),k=1.45,clav=(0,6,2),grip=8,spread=16)),F=(5,0,-23,0,-16),f=(5,0,7,-26,-16)),
    K(.42,pos=(0,-12.5,-16),C=(1,0,0),**both(fist(70,74,-52,(.4,-1,.3),k=1.42,clav=(0,-4,10),grip=8,spread=16),fist(66,34,-50,(.4,-.6,.5),k=1.36,clav=(0,-4,2),grip=8,spread=16))),
    K(.66,pos=(0,-12,-13),C=(-3,0,0),roar=.6,**both(fist(68,64,-40,(.4,-1,.3),k=1.22,clav=(0,-4,8),**loose),fist(62,30,-40,(.4,-.6,.5),k=1.18,clav=(0,-4,0),**loose))),
    K(1.02,pos=(0,-9,-7),P=(-5,0,0),S=(-13,0,0),C=(-13,0,0),gaze=(-8,0,0),roar=0,**both(arm(31,48,-7,(.8,-.1,.9),55),arm(23,43,-18,(.8,-.4,.6),50)),F=(2,0,-12),f=(2,0,2)),
    K(1.5,end=1)]
def guard_break():return 1.4,[
    K(0,**GUARD),
    K(.12,1,jolt=2.8,pos=(0,-6,10),P=(10,0,0),S=(15,0,0),C=(22,0,0),gaze=(26,-4,-9),roar=1,**both(arm(42,90,6,(.7,-.6,.8),k=1.3,clav=(0,-12,18),**loose),arm(45,54,4,(.8,-.4,.9),k=1.22,clav=(0,-12,6),**loose)),F=(4,0,4,0,-14),f=(4,0,8,0,-14)),
    K(.42,pos=(3,-10,8),P=(2,-4,-4),S=(1,-4,-5),C=(2,-6,-7),gaze=(4,8,-15),roar=.5,**flail(39,54,0,1.1)),
    K(.68,pos=(-2,-14,4),P=(-6,3,3),S=(-12,3,3),C=(-12,4,4),gaze=(-14,-6,10),**both(arm(38,58,-12,(.9,-.1,.8),24,spread=12),arm(29,37,-16,(.9,-.1,.7),24,spread=12))),
    K(.96,1,jolt=1.4,**slump(pos=(0,-22.5,-3.5),C=(-24,0,0),roar=.7)),
    K(1.4,**STUN)]
def spell_break():return 1.6,[
    K(.08,pos=(0,-12,0),P=(-4,0,0),S=(-9,0,0),C=(-9,0,0),gaze=(-10,0,0),roar=.36,**both(fist(12,62,-42,(1,.1,.3),k=1.12,clav=(0,10,2),grip=12,spread=14),fist(12,36,-42,(1,-.4,.3),k=1.12,clav=(0,10,2),grip=12,spread=14))),
    K(.18,1,jolt=2.2,pos=(-2,-6,10),P=(8,-6,3),S=(13,-5,3),C=(18,-8,5),gaze=(20,8,14),roar=1,**both(arm(46,84,-2,(.6,-.7,.7),4,k=1.3,spread=17,clav=(0,-10,18)),arm(47,50,-4,(.7,-.5,.8),4,k=1.24,spread=17,clav=(0,-8,4))),F=(3,0,7,-6,-12),f=(3,0,5,0,-12)),
    K(.48,pos=(2,-14,6),P=(-4,5,-2),S=(-14,5,-3),C=(-16,8,-4),gaze=(-20,-6,-10),roar=.36,**both(arm(30,46,-13,(1,-.1,.6),18,(-14,0,0),spread=12),arm(22,38,-20,(.9,-.2,.6),18,(-14,0,0),spread=12)),F=(3,0,6,0,-12),f=(4,0,9,-10,-12)),
    K(.84,pos=(0,-14.5,3),P=(-7,-2,1),S=(-18,-2,1),C=(-19,-3,2),gaze=(-26,5,7)),
    K(1.18,pos=(0,-9,0),P=(-4,0,0),S=(-12,0,0),C=(-12,0,0),gaze=(-9,0,0),roar=0,**both(GU,GL),F=(2,0,0),f=(2,0,3)),
    K(1.6,end=1)]
def water_hurt():
    clutch=both(arm(13,69,-24,(1,0,.3),50,k=1.02,clav=(0,8,8)),arm(11,54,-29,(1,-.1,.3),50,clav=(0,8,0)))
    return 1.4,[
    K(.12,1,jolt=1.6,pos=(0,-4,3),P=(4,0,0),S=(6,0,0),C=(11,0,0),gaze=(18,4,8),roar=1,**flail(38,78,-4,1.15),F=(2,10,-4,10,-10,1.05),f=(2,0,2,0,-10)),
    K(.36,1,jolt=.8,pos=(3,-9,1),P=(-5,8,-5),S=(-14,6,-5),C=(-15,10,-7),gaze=(-8,-10,-12),roar=.7,**clutch,F=(2,0,-4,0,-10),f=(2,12,1,8,-10,1.05)),
    K(.60,1,jolt=.8,pos=(-3,-9,1),P=(-5,-8,5),S=(-14,-6,5),C=(-15,-10,7),gaze=(-8,10,12),roar=.9,F=(2,12,-3,8,-10,1.05),f=(2,0,2,0,-10)),
    K(.88,pos=(0,-16,0),P=(-9,0,0),S=(-20,0,0),C=(-20,0,0),gaze=(-20,0,0),roar=.4,F=(3,0,-4,0,-12),f=(3,0,4,0,-12)),
    K(1.4,end=1)]

CLIPS_=[hurt_front,hurt_back,knockback,stagger_light,stagger_heavy,stun_start,stun_loop,stun_end,guard_start,guard_loop,guard_hit,guard_counter,guard_break,spell_break,water_hurt]
NAMES=['hurt_left','hurt_right']+[f.__name__ for f in CLIPS_]
melee.CLIPS.update(hurt_left=(hurt_side,-1),hurt_right=(hurt_side,1),**{f.__name__:(f,1) for f in CLIPS_})
G,U=('guard_loop',0),('stun_loop',0)
melee.SETUP.update(guard_loop=dict(open='az',loop=1),stun_loop=dict(open='az',loop=1),guard_start=dict(open='z',join=dict(z=G)),guard_hit=dict(open='az',join=dict(a=G,z=G)),
    guard_counter=dict(open='a',join=dict(a=G)),guard_break=dict(open='az',join=dict(a=G,z=U)),stun_start=dict(open='z',join=dict(z=U)),stun_end=dict(open='a',join=dict(a=U)))
def make(name):return melee.make(name)      # importing this module in a worker registers the clips

if __name__=='__main__':
    melee.make=make
    melee.main(NAMES)
