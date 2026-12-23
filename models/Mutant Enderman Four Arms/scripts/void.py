"""Author the 15 ender and void clips. Run with --save after melee.py.

Same key format and solver as melee.py. Shared poses:
CHARGE  ender_charge_start ends on it, ender_charge_loop cycles, ender_blast and ender_barrage begin on it.
BEAM    void_beam_start ends on it, void_beam_loop cycles, void_beam_end begins on it.
VORTEX  void_vortex_start ends on it, void_vortex_loop cycles, void_vortex_end begins on it.
"""
import melee
from melee import *
from combos import both,OPEN

palm=dict(grip=10,spread=14)
def cup(z=-45,wide=12,k=1.15,**kw):
    """Four open hands around a point in front of the chest."""
    a=dict(k=k,clav=(0,10,2),**{**palm,**kw})
    return both(fist(wide,62,z,(1,.1,.3),**a),fist(wide,36,z,(1,-.4,.3),**a))
wide=lambda k=1.2,**kw:both(arm(42,72,0,(.7,-.6,.8),k=k,clav=(0,-10,14),**{**palm,**kw}),arm(40,46,-4,(.8,-.4,.8),k=k,clav=(0,-8,4),**{**palm,**kw}))
CHARGE=dict(pos=(0,-11,1),P=(-5,0,0),S=(-9,0,0),C=(-9,0,0),gaze=(-10,0,0),roar=.36,**cup(),F=(4,0,-10,0,-14),f=(4,0,6,-12,-14))
BEAM=dict(pos=(0,-14,-6),P=(-9,0,0),S=(-12,0,0),C=(-6,0,0),gaze=(0,0,0),roar=1,**both(arm(40,56,14,(.6,-.2,1),20,k=1.15,spread=13,clav=(0,-16,8)),arm(38,36,6,(.8,-.1,1),20,k=1.12,spread=13,clav=(0,-10,0))),F=(5,0,-16,0,-16),f=(5,0,8,-20,-16))
def ring(u):
    """VORTEX pose with the hands u of the way round their circles."""
    c,s=cos(2*pi*u),sin(2*pi*u);hi=lambda q,w:arm(30+6*c*q,96+7*s,-6+8*s*q,(1,-.2,.4),k=1.25,clav=(0,0,16),**palm);lo=lambda q:arm(40-5*c*q,62-6*s,-12+8*c,(1,-.4,.5),k=1.2,clav=(0,4,8),**palm)
    return dict(pos=(1.5*c,-6-.8*s,0),P=(2,3*s,0),S=(3,4*s,0),C=(5,6*s,2*c),gaze=(6,-3*s,0),roar=.6+.15*s,A=hi(1,0),B=hi(-1,0),a=lo(1),b=lo(-1),F=(4,0,-7,0,-14),f=(4,0,5,-8,-14))
VORTEX=ring(0)

def ender_charge_start():return .9,[
    K(.30,pos=(0,-7,4),P=(4,0,0),S=(6,0,0),C=(10,0,0),gaze=(2,0,0),roar=.5,**wide(),F=(3,0,2,-4,-12),f=(3,0,-2,-4,-12)),
    K(.62,pos=(0,-12,-1),P=(-6,0,0),S=(-11,0,0),C=(-12,0,0),gaze=(-12,0,0),roar=.36,**cup(-46,10),F=(4,0,-10,0,-14),f=(4,0,6,-12,-14)),
    K(.9,**CHARGE)]
def ender_charge_loop():return .6,[
    K(0,**CHARGE),K(.14,**{**CHARGE,**cup(-45,14,1.17),'pos':(.5,-11.4,1)}),K(.30,**{**CHARGE,**cup(-44,10.5,1.13),'pos':(0,-12,1.5),'roar':.5}),
    K(.44,**{**CHARGE,**cup(-45,13.5,1.16),'pos':(-.5,-11.5,1)}),K(.6,**CHARGE)]
def ender_blast():return 1.8,[
    K(0,**CHARGE),
    K(.22,pos=(0,-13,8),P=(3,0,0),S=(2,0,0),C=(4,0,0),gaze=(-3,0,0),roar=.7,**cup(-30,13,1.05,grip=24),F=(4,0,3,-8,-14),f=(4,0,-6,0,-14)),
    K(.36,1,jolt=2.,pos=(0,-14,-15),P=(-11,0,0),S=(-14,0,0),C=(-13,0,0),gaze=(-7,0,0),roar=1,**cup(-95,9,1.5,grip=4,spread=16),F=(4,0,-23,0,-14),f=(4,0,7,-28,-16)),
    K(.50,pos=(0,-13,-9),P=(-5,0,0),S=(-4,0,0),C=(2,0,0),gaze=(-4,0,0),**both(fist(30,84,-74,(1,-.3,.2),k=1.4,clav=(0,2,12),**palm),fist(34,48,-72,(1,-.4,.2),k=1.36,clav=(0,2,4),**palm))),
    K(.78,pos=(0,-12,-8),P=(-4,0,0),S=(-5,0,0),C=(0,0,0),**both(fist(36,78,-62,(1,-.3,.2),k=1.25,clav=(0,2,10),**palm),fist(36,42,-60,(1,-.4,.2),k=1.2,clav=(0,2,2),**palm)),roar=.6),
    K(1.24,pos=(0,-9,-7),P=(-5,0,0),S=(-13,0,0),C=(-13,0,0),gaze=(-8,0,0),roar=0,**both(arm(31,48,-8,(.8,-.1,.9),55),GL),F=(2,0,-13),f=(2,0,2)),
    K(1.8,end=1)]
def ender_barrage():
    """Eight bolts, one every fifth of a second: upper right, upper left, lower right, lower left, twice."""
    keys=[K(0,**CHARGE)]
    near=dict(A=fist(25,72,-42,(1,-.1,.4),k=1.15,**palm),a=fist(21,38,-42,(1,-.4,.4),k=1.12,**palm));near.update(B=near['A'],b=near['a'])
    far=dict(A=fist(9,64,-95,k=1.45,grip=4,spread=15),a=fist(9,32,-92,k=1.4,grip=4,spread=15));far.update(B=far['A'],b=far['a'])
    for i in range(8):
        h='ABab'[i%4];s=1 if h in 'Aa' else -1;prev='ABab'[(i-1)%4]
        hands={**near,h:far[h]}
        if i:hands[prev]={**far[prev],'at':(14,far[prev]['at'][1],-68),'k':1.25}
        keys.append(K(.3+.2*i,1,jolt=.5,pos=(-1.5*s,-13,-8),P=(-7,9*s,0),S=(-10,8*s,0),C=(-10,14*s,-3*s),gaze=(-7,-2*s,-2*s),roar=.8,F=(4,0,-14,0,-14),f=(4,0,7,-18,-14),**hands))
    return 2.5,keys+[
    K(2.02,pos=(0,-10,-7),P=(-5,0,0),S=(-13,0,0),C=(-13,0,0),gaze=(-8,0,0),roar=0,**both(arm(30,48,-10,(.8,-.2,.8),50),GL),F=(2,0,-12),f=(2,0,3)),
    K(2.5,end=1)]
def void_beam_start():return 1.2,[
    K(.24,pos=(0,-9,-2),P=(-6,0,0),S=(-14,0,0),C=(-15,0,0),gaze=(-20,0,0),roar=0,**both(arm(26,50,-14,(1,-.2,.6),70),arm(20,40,-20,(1,-.3,.5),70)),F=(3,0,-3),f=(3,0,2)),
    K(.70,pos=(0,-6,7),P=(9,0,0),S=(13,0,0),C=(17,0,0),gaze=(34,0,0),roar=.8,**wide(1.15),F=(4,0,-6,-8,-14),f=(4,0,-4,0,-14)),
    K(.92,pos=(0,-6,8.5),P=(10,0,0),S=(15,0,0),C=(20,0,0),gaze=(39,0,0),roar=1),
    K(1.07,1,jolt=1.8,**{**BEAM,'pos':(0,-15,-10),'gaze':(-3,0,0)}),
    K(1.2,**BEAM)]
def void_beam_loop():return 1.,[
    K(0,**BEAM),K(.24,**{**BEAM,'pos':(.7,-14.7,-5.2),'C':(-5,1.5,1)}),K(.5,**{**BEAM,'pos':(0,-13.6,-4.8),'C':(-4.5,0,0)}),
    K(.76,**{**BEAM,'pos':(-.7,-14.7,-5.2),'C':(-5,-1.5,-1)}),K(1.,**BEAM)]
def void_beam_end():return 1.9,[
    K(0,**BEAM),
    K(.16,1,jolt=1.2,pos=(0,-10,6),P=(5,0,0),S=(8,0,0),C=(11,0,0),gaze=(16,3,5),roar=.3,**wide(1.15,grip=30),F=(4,0,-8,0,-14),f=(4,0,9,-8,-14)),
    K(.46,pos=(1,-15,2),P=(-6,3,1),S=(-17,3,1),C=(-19,4,2),gaze=(-24,-4,6),roar=.4,**both(arm(24,47,-18,(.9,-.2,.6),35),arm(18,41,-22,(.8,-.3,.6),35)),F=(3,0,-6,0,-12),f=(3,0,7,-10,-12)),
    K(.86,pos=(.5,-14,1),S=(-16,2,1),C=(-17,3,1),gaze=(-20,5,-4),roar=.2),
    K(1.34,pos=(0,-9,-1),P=(-4,0,0),S=(-12,0,0),C=(-12,0,0),gaze=(-9,0,0),roar=0,**both(GU,GL),F=(2,0,-3),f=(2,0,2)),
    K(1.9,end=1)]
def gravity_pull():
    out=lambda x=17,z=-88,k=1.45,g=6:dict(a=fist(x,34,z,(1,-.5,.2),k=k,grip=g,spread=15),b=fist(x,34,z,(1,-.5,.2),k=k,grip=g,spread=15))
    back=dict(A=arm(40,64,10,(.7,-.4,1),24,k=1.12,spread=12,clav=(0,-12,10)),B=arm(40,64,10,(.7,-.4,1),24,k=1.12,spread=12,clav=(0,-12,10)))
    return 2.1,[
    K(.24,pos=(0,-9,5),P=(2,0,0),S=(2,0,0),C=(4,0,0),gaze=(-4,0,0),roar=.36,**back,a=arm(30,44,8,(.8,0,1),50),b=arm(30,44,8,(.8,0,1),50),F=(4,0,3,-8,-14),f=(4,0,-5,0,-14)),
    K(.46,1,jolt=1.2,pos=(0,-15,-14),P=(-11,0,0),S=(-15,0,0),C=(-14,0,0),gaze=(-7,0,0),roar=.9,**out(),F=(5,0,-22,0,-16),f=(5,0,7,-24,-16)),
    K(.80,pos=(0,-15,-9),P=(-8,3,0),S=(-11,3,0),C=(-10,5,0),**out(19,-74,1.32,30)),
    K(1.10,pos=(0,-14.5,-4),P=(-4,-3,0),S=(-6,-3,0),C=(-4,-5,0),**out(21,-60,1.22,44),roar=.75),
    K(1.38,1,jolt=1.4,pos=(0,-12,4),P=(3,0,0),S=(4,0,0),C=(9,0,0),gaze=(-2,0,0),roar=1,a=arm(25,45,4,(.9,0,1),80,k=1.1),b=arm(25,45,4,(.9,0,1),80,k=1.1),F=(4,0,-14,0,-14),f=(4,0,8,-10,-14)),
    K(1.62,pos=(0,-11,3),C=(6,0,0),roar=.5),
    K(2.1,end=1)]
def gravity_push():return 1.8,[
    K(.28,pos=(0,-12,3),P=(-5,0,0),S=(-13,0,0),C=(-15,0,0),gaze=(-12,0,0),roar=.36,**both(arm(12,62,-24,(1,-.1,.4),40,clav=(0,10,0)),arm(11,45,-26,(1,-.3,.4),40,clav=(0,8,0))),F=(3,0,-3,0,-12),f=(3,0,3,0,-12)),
    K(.44,pos=(0,-15,4),S=(-15,0,0),C=(-18,0,0),gaze=(-14,0,0),**both(arm(9,61,-22,(1,-.1,.4),56,clav=(0,12,0)),arm(8,46,-24,(1,-.3,.4),56,clav=(0,10,0)))),
    K(.58,1,jolt=2.2,pos=(0,-9,-5),P=(-1,0,0),S=(1,0,0),C=(6,0,0),gaze=(2,0,0),roar=1,**both(fist(66,84,-52,(.4,-1,.3),k=1.5,clav=(0,4,12),grip=2,spread=17),fist(68,34,-46,(.4,-.6,.6),k=1.45,clav=(0,4,2),grip=2,spread=17)),F=(6,0,-13,0,-18),f=(6,0,7,-14,-18)),
    K(.72,pos=(0,-8.5,-5.5),C=(9,0,0),**both(fist(76,84,-36,(.4,-1,.3),k=1.42,clav=(0,-2,12),grip=4,spread=16),fist(76,34,-32,(.4,-.6,.6),k=1.36,clav=(0,-2,2),grip=4,spread=16))),
    K(.98,pos=(0,-9,-5),C=(6,0,0),**both(fist(76,76,-26,(.4,-1,.3),k=1.22,clav=(0,-4,10),grip=16,spread=12),fist(74,32,-24,(.4,-.6,.6),k=1.18,clav=(0,-4,0),grip=16,spread=12)),roar=.6),
    K(1.32,pos=(0,-9,-3),P=(-4,0,0),S=(-11,0,0),C=(-11,0,0),gaze=(-8,0,0),roar=0,**both(arm(32,50,-5,(.9,-.2,.8),50),arm(23,43,-18,(.8,-.4,.6),45)),F=(2,0,-8),f=(2,0,2)),
    K(1.8,end=1)]
def void_vortex_start():return 1.2,[
    K(.34,pos=(0,-15,-2),P=(-9,0,0),S=(-19,0,0),C=(-20,0,0),gaze=(-16,0,0),roar=.2,**both(arm(31,55,-17,(1,-.1,.6),14,spread=13),arm(20,43,-24,(1,-.2,.5),14,spread=13)),F=(4,0,-7,0,-14),f=(4,0,5,-8,-14)),
    K(.84,1,jolt=1.2,**{**VORTEX,'pos':(1,-3,0),'C':(11,0,2),'gaze':(16,0,0),'roar':1}),
    K(1.2,**VORTEX)]
def void_vortex_loop():return 1.2,[K(1.2*i/8,**ring(i/8)) for i in range(9)]
def void_vortex_end():return 1.9,[
    K(0,**VORTEX),
    K(.26,pos=(0,-3,3),P=(6,0,0),S=(11,0,0),C=(16,0,0),gaze=(14,0,0),roar=.7,**both(arm(26,102,2,(1,.1,.3),16,k=1.35,spread=14,clav=(0,-2,20)),arm(44,68,-2,(1,-.3,.6),16,k=1.28,spread=14,clav=(0,-4,12))),F=(4,0,-2,-4,-14),f=(4,0,3,-6,-14)),
    K(.44,1,jolt=2.4,pos=(0,-19,-9),P=(-14,0,0),S=(-21,0,0),C=(-21,0,0),gaze=(-12,0,0),roar=1,**both(fist(10,42,-52,(1,-.1,.3),k=1.4,grip=84),fist(12,24,-48,(1,-.2,.3),k=1.32,grip=84)),F=(6,0,-15,0,-16),f=(6,0,7,-20,-16)),
    K(.56,pos=(0,-20.5,-9.5),S=(-23,0,0),C=(-23,0,0),**both(fist(11,40,-51,(1,-.1,.3),k=1.34,grip=86),fist(12,23,-47,(1,-.2,.3),k=1.27,grip=86))),
    K(.90,pos=(0,-18,-8),S=(-20,0,0),C=(-20,0,0),roar=.4,**both(fist(16,40,-46,(1,-.1,.3),k=1.18,grip=60),fist(15,26,-42,(1,-.2,.3),k=1.14,grip=60))),
    K(1.36,pos=(0,-10,-5),P=(-6,0,0),S=(-14,0,0),C=(-14,0,0),gaze=(-9,0,0),roar=0,**both(GU,GL),F=(2,0,-9),f=(2,0,3)),
    K(1.9,end=1)]
def summon_minions():return 2.3,[
    K(.36,pos=(0,-17,-4),P=(-12,0,0),S=(-22,0,0),C=(-22,0,0),gaze=(-20,0,0),roar=.2,**both(arm(31,53,-16,(1,0,.6),20,spread=13,k=1.1),arm(20,46,-24,(1,-.1,.5),20,spread=13,k=1.05)),F=(4,0,-8,0,-14),f=(4,0,5,-10,-14)),
    K(.64,pos=(0,-18,-4),S=(-24,0,0),C=(-24,0,0),gaze=(-22,0,0),roar=.36),
    K(1.10,1,jolt=1.2,pos=(0,-3,1),P=(5,0,0),S=(10,0,0),C=(16,0,0),gaze=(22,0,0),roar=1,**both(arm(34,94,-8,(1,-.2,.4),22,k=1.25,spread=15,clav=(0,0,18)),arm(44,64,-14,(1,-.4,.4),22,k=1.2,spread=15,clav=(0,2,10)))),
    K(1.40,pos=(0,-3.6,1),C=(14,0,0),roar=.8,gaze=(18,0,-4)),
    K(1.80,pos=(0,-8,-1),P=(-3,0,0),S=(-8,0,0),C=(-7,0,0),gaze=(-7,0,0),roar=.2,**both(arm(32,56,-10,(1,-.2,.6),45),arm(24,44,-18,(.8,-.4,.6),45)),F=(2,0,-3),f=(2,0,2)),
    K(2.3,end=1)]
def ender_scream():
    back=lambda k=1.15,y=56:both(arm(40,y,16,(.6,-.2,1),16,k=k,spread=14,clav=(0,-18,8)),arm(38,38,8,(.8,-.1,1),16,k=k,spread=14,clav=(0,-12,0)))
    blow=dict(pos=(0,-14,-9),P=(-10,0,0),S=(-13,0,0),C=(-9,0,0),gaze=(-1,0,0),roar=1,F=(5,0,-18,0,-16),f=(5,0,7,-20,-16))
    return 2.4,[
    K(.46,pos=(0,-6,7),P=(8,0,0),S=(12,0,0),C=(17,0,0),gaze=(18,0,0),roar=.2,**both(arm(22,60,-19,(1,-.2,.5),60,clav=(0,4,8)),arm(19,46,-22,(1,-.3,.5),60)),F=(4,0,-4,-6,-14),f=(4,0,-3,0,-14)),
    K(.70,1,jolt=2.,**blow,**back(1.2)),
    K(.95,**{**blow,'pos':(.6,-14.8,-8),'gaze':(1,3,5)},**back(1.14,54)),
    K(1.20,1,jolt=1.4,**{**blow,'gaze':(0,-2,-3)},**back(1.2)),
    K(1.45,**{**blow,'pos':(-.6,-14.8,-8),'gaze':(1,-3,-5)},**back(1.14,54)),
    K(1.70,1,jolt=1.4,**blow,**back(1.2)),
    K(1.98,pos=(0,-11,-5),P=(-6,0,0),S=(-14,0,0),C=(-14,0,0),gaze=(-10,0,0),roar=.3,**both(arm(32,48,-4,(.9,-.1,.9),45),arm(24,42,-15,(.8,-.3,.7),45)),F=(3,0,-10),f=(3,0,3)),
    K(2.4,end=1)]
def void_explosion():
    ball=both(arm(5,67,-25,(1,.1,.1),70,clav=(0,16,0)),arm(4,53,-29,(1,-.2,.1),70,clav=(0,12,0)))
    tight=dict(pos=(0,-19,1),P=(-11,0,0),S=(-22,0,0),C=(-23,0,0),gaze=(-24,0,0),roar=0,**ball,F=(3,0,-3,0,-12),f=(3,0,4,-6,-12))
    return 3.,[
    K(.36,pos=(0,-7,2),P=(3,0,0),S=(5,0,0),C=(9,0,0),gaze=(6,0,0),roar=.5,**wide(),F=(3,0,-2,0,-12),f=(3,0,3,0,-12)),
    K(.80,**tight),
    K(1.05,**{**tight,'pos':(.8,-19.6,1),'C':(-24,2,1)}),K(1.22,**{**tight,'pos':(-.8,-20,1),'C':(-25,-2,-1),'roar':.2}),
    K(1.36,**{**tight,'pos':(.4,-20.6,1),'C':(-26,0,0),'roar':.36}),
    K(1.50,1,jolt=3.,pos=(0,3,0),P=(4,0,0),S=(9,0,0),C=(16,0,0),gaze=(24,0,0),roar=1,**both(arm(50,88,-2,(.5,-.8,.6),k=1.5,clav=(0,-10,18),grip=2,spread=18),arm(52,46,0,(.5,-.6,.8),k=1.42,clav=(0,-8,2),grip=2,spread=18)),F=(7,3,-6,-14,-20,1.05),f=(7,3,5,-18,-20,1.05)),
    K(1.66,pos=(0,1,0),C=(18,0,0),gaze=(27,0,0),F=(7,0,-6,0,-20,1),f=(7,0,5,-4,-20,1)),
    K(1.95,pos=(0,-7,0),P=(1,0,0),S=(3,0,0),C=(8,0,0),gaze=(10,0,3),roar=.6,**wide(1.15)),
    K(2.40,pos=(0,-14,-2),P=(-7,0,0),S=(-18,0,0),C=(-18,0,0),gaze=(-17,0,-3),roar=.3,**both(arm(27,45,-15,(.9,-.2,.7),35),arm(18,37,-21,(.8,-.3,.6),35)),F=(4,0,-5,0,-12),f=(4,0,4,0,-12)),
    K(3.,end=1)]

CLIPS_=[ender_charge_start,ender_charge_loop,ender_blast,ender_barrage,void_beam_start,void_beam_loop,void_beam_end,gravity_pull,gravity_push,
    void_vortex_start,void_vortex_loop,void_vortex_end,summon_minions,ender_scream,void_explosion]
NAMES=[f.__name__ for f in CLIPS_]
melee.CLIPS.update({f.__name__:(f,1) for f in CLIPS_})
for loop,start,ends in (('ender_charge_loop','ender_charge_start',('ender_blast','ender_barrage')),('void_beam_loop','void_beam_start',('void_beam_end',)),('void_vortex_loop','void_vortex_start',('void_vortex_end',))):
    seam=(loop,0)
    melee.SETUP.update({loop:dict(open='az',loop=1),start:dict(open='z',join=dict(z=seam)),**{n:dict(open='a',join=dict(a=seam)) for n in ends}})
def make(name):return melee.make(name)      # importing this module in a worker registers the clips

if __name__=='__main__':
    melee.make=make
    melee.main(NAMES)
