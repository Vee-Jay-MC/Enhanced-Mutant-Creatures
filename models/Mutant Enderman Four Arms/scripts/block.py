"""Author the 10 block clips. Run with --save after melee.py.

Same key format and solver as melee.py. The game shows a block in each hand (export_enderman.py, BLOCKS).
block_pickup ends on ONE, the first frame of block_hold, where throw and crush begin.
block_pickup_quad ends on FOUR, the first frame of block_hold_quad, where shield begins and ends and
the throws and block_release begin.
"""
import melee
from melee import *
from combos import both

carry=dict(grip=26,spread=9)
air=lambda x=33,y=86,z=2,k=1.2,**kw:arm(x,y,z,(.9,-.1,.7),k=k,**{'clav':(0,-6,14),**carry,**kw})
side=lambda x=38,y=50,z=-10,k=1.15,**kw:arm(x,y,z,(.8,-.3,.8),k=k,**{'clav':(0,-4,4),**carry,**kw})
ONE=dict(pos=(2,-8,2),P=(1,-8,0),S=(-3,-7,0),C=(-1,-11,4),gaze=(-7,3,3),roar=.36,A=air(),a=GL,B=arm(24,52,-17,(1,-.3,.6),60),b=GL,F=(2,0,3,0,-10),f=(1,0,-6))
FOUR=dict(pos=(0,-9,0),P=(-1,0,0),S=(-4,0,0),C=(-1,0,0),gaze=(-7,0,0),roar=.45,**both(air(),side()),F=(3,0,-6,0,-12),f=(3,0,5,-8,-12))
one=lambda **kw:{**ONE,**kw}
four=lambda **kw:{**FOUR,**kw}

def block_pickup():
    dig=lambda y=18,k=1.5,**kw:fist(17,y,-50,(1,.1,.1),k=k,**{'clav':(0,14,-6),**carry,**kw})
    return 1.3,[
    K(.26,pos=(2,-5,3),P=(3,-12,0),S=(5,-10,0),C=(9,-16,6),gaze=(-14,6,0),roar=.36,A=air(30,94,8,1.15,grip=12,spread=14),a=GL,B=arm(17,54,-25,(1,-.5,.4)),b=GL,F=(2,0,5,-12,-12),f=(1,0,-6)),
    K(.46,1,jolt=1.5,pos=(-1,-20,-11),P=(-17,12,0),S=(-25,10,0),C=(-26,16,-4),gaze=(-14,0,0),roar=.7,A=dig(grip=10,spread=12),B=BU,a=arm(33,42,6,(.9,0,1),50),b=arm(30,40,6,(.8,0,1),50),F=(4,0,-17,0,-14),f=(3,0,6,-24,-16)),
    K(.58,pos=(-1,-21.5,-11),S=(-27,11,0),C=(-28,18,-5),A=dig(17,1.45)),
    K(.74,pos=(0,-20,-8),S=(-25,7,0),C=(-24,10,2),gaze=(-10,0,6),A=dig(18,1.4),roar=.9),
    K(.96,pos=(3,-5,2),P=(5,-10,0),S=(8,-8,0),C=(13,-13,7),gaze=(4,3,3),roar=.8,A=air(32,92,4,1.3),B=arm(31,54,0,(.9,-.1,.9),60),b=arm(26,44,-8,(.8,-.2,.8),55),a=arm(27,44,-6,(.8,-.1,.9),60),F=(3,0,-2,0,-12),f=(2,0,2,-8,-14)),
    K(1.3,**ONE)]
def block_hold():return .8,[
    K(0,**ONE),K(.4,**one(pos=(2,-8.8,2),A=air(33,84,2),gaze=(-7,1,-2),C=(-2,-10,3),roar=.45)),K(.8,**ONE)]
def block_throw():return 1.7,[
    K(0,**ONE),
    K(.22,**one(pos=(4,-10,9),P=(5,-24,0),S=(5,-18,0),C=(9,-32,10),gaze=(-9,10,5),A=air(34,82,22,1.3,clav=(0,-20,14)),B=arm(9,57,-31,(1,-.5,.2),40),b=arm(10,43,-29,(1,-.3,.4),45),F=(2,0,11,-22,-14),f=(1,0,-10))),
    K(.32,pos=(4.5,-11,10.5),P=(6,-27,0),S=(6,-20,0),C=(11,-36,12),A=air(33,82,26,1.36,clav=(0,-22,15)),roar=.6),
    K(.46,1,jolt=1.4,pos=(-3,-14,-17),P=(-12,24,0),S=(-15,20,0),C=(-15,32,-8),gaze=(-8,-4,-5),roar=1,A=fist(-2,52,-95,k=1.55,grip=6,spread=14),a=BL,B=BU,b=arm(23,42,-15,(.8,-.3,.8),55),F=(1,0,-25),f=(2,0,8,-30,-18)),
    K(.58,pos=(-4,-17,-20),P=(-14,29,0),S=(-20,24,0),C=(-21,39,-12),A=fist(-16,18,-88,(.9,-.4,0),k=1.42,grip=14,spread=12)),
    K(.80,pos=(-3.5,-16,-18),P=(-12,27,0),S=(-18,22,0),C=(-19,36,-10),A=fist(-20,18,-76,(.9,-.3,-.1),k=1.22,grip=26,spread=9),roar=.5),
    K(1.18,pos=(0,-9,-8),P=(-5,9,0),S=(-12,7,0),C=(-13,9,-1),gaze=(-8,0,0),roar=0,A=arm(28,50,-13,(.8,-.2,.7),55),a=HI,B=GU,b=GL,F=(1,0,-14),f=(1,0,2)),
    K(1.7,end=1)]
def block_crush():
    face=lambda k=1.4,**kw:fist(12,62,-60,(.9,-.8,.2),k=k,**{'clav':(0,8,8),**carry,**kw})
    return 1.9,[
    K(0,**ONE),
    K(.30,**one(pos=(1,-8,-2),P=(-2,6,0),S=(-4,6,0),C=(-4,10,0),gaze=(-4,-7,6),A=face(),B=arm(33,54,2,(.9,0,1),60),b=arm(28,40,2,(.8,0,1),60),a=arm(28,40,2,(.8,0,1),60))),
    K(.48,**one(pos=(1,-10,-3),P=(-4,8,0),S=(-8,8,0),C=(-9,13,0),gaze=(-7,-8,8),roar=.8,A=face(1.46,grip=36),B=arm(33,52,2,(.9,0,1),80),b=arm(28,38,2,(.8,0,1),80),a=arm(28,39,2,(.8,0,1),80))),
    K(.62,1,jolt=1.5,pos=(0,-13,-10),P=(-8,14,0),S=(-13,12,0),C=(-15,20,-3),gaze=(-7,-6,3),roar=1,A=fist(6,54,-84,(.9,-.8,.2),k=1.55,grip=80,spread=2,clav=(0,16,4)),F=(2,0,-18),f=(2,0,6,-20,-14)),
    K(.76,pos=(1,-12.5,-10.5),P=(-7,4,0),S=(-11,2,0),C=(-11,3,2),gaze=(-7,2,-4),A=fist(48,56,-72,(.4,-1,.4),k=1.48,grip=14,spread=14,clav=(0,2,6)),B=arm(35,58,0,(1,-.2,.9),40)),
    K(1.0,pos=(1.5,-12,-9),P=(-6,-2,0),S=(-10,-4,0),C=(-10,-6,3),A=fist(62,56,-56,(.3,-1,.5),k=1.28,grip=20,spread=12,clav=(0,-4,6)),roar=.6),
    K(1.36,pos=(0,-9,-6),P=(-5,2,0),S=(-12,2,0),C=(-13,3,0),gaze=(-8,0,0),roar=0,A=arm(32,52,-7,(.9,-.2,.8),50),a=GL,B=GU,b=GL,F=(1,0,-11),f=(1,0,2)),
    K(1.9,end=1)]
def block_pickup_quad():
    up=both(air(28,98,6,1.18,grip=12,spread=14),arm(36,62,6,(.9,-.1,.8),12,spread=14,k=1.12,clav=(0,-10,10)))
    dig=lambda y=18,k=1.5,**kw:both(fist(30,y,-46,(1,.1,.1),k=k,**{'clav':(0,12,-6),**carry,**kw}),fist(11,y-1,-46,(1,.1,.3),k=k-.08,**{'clav':(0,12,-6),**carry,**kw}))
    return 1.6,[
    K(.34,pos=(0,-3,4),P=(6,0,0),S=(12,0,0),C=(17,0,0),gaze=(6,0,0),roar=.6,**up,F=(4,0,4,-10,-12),f=(4,0,-5,-4,-12)),
    K(.56,1,jolt=2.2,pos=(0,-21,-11),P=(-19,0,0),S=(-27,0,0),C=(-29,0,0),gaze=(-16,0,0),roar=.8,**dig(grip=10,spread=12),F=(6,0,-17,0,-16),f=(6,0,6,-24,-16)),
    K(.68,pos=(0,-22.5,-11),S=(-29,0,0),C=(-31,0,0),**dig(17,1.45)),
    K(.88,pos=(0,-21,-7),S=(-27,0,0),C=(-27,0,0),gaze=(-10,0,0),roar=1,**dig(18,1.4)),
    K(1.12,pos=(0,-4,1),P=(5,0,0),S=(11,0,0),C=(17,0,0),gaze=(14,0,0),roar=1,**both(air(34,92,4,1.3),side(41,56,-6,1.25)),F=(4,0,-8,0,-14),f=(4,0,5,-8,-14)),
    K(1.6,**FOUR)]
def block_hold_quad():return 1.,[
    K(0,**FOUR),
    K(.5,**four(pos=(0,-10,0),C=(-2,0,0),gaze=(-8,0,0),roar=.6,**both(air(33.5,83.5,2),side(38.5,48,-10)))),
    K(1.,**FOUR)]
def block_throw_barrage():
    """One block every half second: upper right, upper left, lower right, lower left."""
    keys=[K(0,**FOUR)];hands=dict(A=air(),B=air(),a=side(),b=side());spent=dict(A=arm(32,66,-4,(1,-.1,.9),50),B=arm(32,66,-4,(1,-.1,.9),50),a=arm(26,43,-9,(.8,-.2,.8),50),b=arm(26,43,-9,(.8,-.2,.8),50))
    for i,h in enumerate('ABab'):
        t=.4+.5*i;s=1 if h in 'Aa' else -1;up=h in 'AB'
        cock=air(33,80,22,1.3,clav=(0,-18,14)) if up else arm(33,52,20,(.8,.1,1),26,k=1.25,spread=9,clav=(0,-14,4))
        out=fist(-2,50,-95,k=1.55,grip=6,spread=14) if up else fist(2,34,-92,k=1.48,grip=6,spread=14)
        keys.append(K(t-.17,pos=(3*s,-10,4),P=(1,-17*s,0),S=(0,-13*s,0),C=(3,-24*s,7*s),gaze=(-8,7*s,3*s),roar=.5,F=(3,0,-8,0,-12),f=(3,0,6,-12,-12),**{**hands,h:cock}))
        keys.append(K(t,1,jolt=1.,pos=(-2.5*s,-14,-12),P=(-9,17*s,0),S=(-13,14*s,0),C=(-13,25*s,-6*s),gaze=(-8,-3*s,-3*s),roar=1,F=(3,0,-14,0,-12),f=(3,0,7,-20,-14),**{**hands,h:out}))
        keys.append(K(t+.1,pos=(-3*s,-15,-13.5),C=(-16,29*s,-7*s),roar=.8,**{**hands,h:{**out,'at':(-8,out['at'][1]-14,-88),'k':1.4}}))
        hands[h]=spent[h]
    return 2.8,keys+[
    K(2.32,pos=(0,-10,-7),P=(-5,-5,0),S=(-13,-4,0),C=(-13,-6,0),gaze=(-8,0,0),roar=0,A=GU,B=GU,a=GL,b=arm(17,42,-21,(.6,-.5,.7),50),F=(2,0,-11),f=(2,0,2)),
    K(2.8,end=1)]
def block_throw_all():
    back=lambda k=1.25,z=20:both(air(34,84,z,k,clav=(0,-20,14)),arm(38,50,z-4,(.8,0,1),26,k=k-.05,spread=9,clav=(0,-14,4)))
    return 2.2,[
    K(0,**FOUR),
    K(.36,**four(pos=(0,-9,10),P=(9,0,0),S=(12,0,0),C=(16,0,0),gaze=(3,0,0),roar=.5,F=(4,0,7,-14,-12),f=(4,0,-8,0,-12),**back())),
    K(.52,pos=(0,-10,12),P=(11,0,0),S=(15,0,0),C=(20,0,0),gaze=(5,0,0),roar=.7,**back(1.32,24)),
    K(.68,1,jolt=2.,pos=(0,-15,-17),P=(-13,0,0),S=(-17,0,0),C=(-18,0,0),gaze=(-4,0,0),roar=1,**both(fist(20,56,-95,k=1.55,grip=6,spread=14),fist(20,32,-90,k=1.48,grip=6,spread=14)),F=(4,0,-24,0,-12),f=(4,0,7,-30,-14)),
    K(.80,pos=(0,-18,-20),P=(-16,0,0),S=(-23,0,0),C=(-25,0,0),**both(fist(26,26,-88,k=1.42,grip=14,spread=13),fist(23,15,-80,k=1.36,grip=14,spread=13))),
    K(1.06,pos=(0,-17,-18),P=(-15,0,0),S=(-21,0,0),C=(-23,0,0),**both(fist(30,24,-74,k=1.22,grip=24,spread=10),fist(26,16,-68,k=1.18,grip=24,spread=10)),roar=.6),
    K(1.55,pos=(0,-10,-8),P=(-6,0,0),S=(-14,0,0),C=(-14,0,0),gaze=(-8,0,0),roar=0,**both(arm(30,46,-9,(.7,-.1,.9),60),GL),F=(2,0,-14),f=(2,0,2)),
    K(2.2,end=1)]
def block_shield():
    wall=lambda z=-50,k=1.3:both(fist(15,66,z,(1,-.2,.2),k=k,**{**carry,'clav':(0,12,4)}),fist(15,38,z+2,(1,-.3,.3),k=k,**{**carry,'clav':(0,12,0)}))
    set_=dict(pos=(0,-15,-3),P=(-8,0,0),S=(-13,0,0),C=(-12,0,0),gaze=(-8,0,0),roar=0,F=(4,0,-12,0,-14),f=(4,0,7,-16,-14))
    return 1.8,[
    K(0,**FOUR),
    K(.20,1,jolt=.8,**set_,**wall()),
    K(.60,**{**set_,'pos':(0,-15.8,-2.5)},**wall(-49)),
    K(1.05,**{**set_,'pos':(0,-15,-3),'roar':.36},**wall(-50)),
    K(1.26,1,jolt=.9,**{**set_,'pos':(0,-13,-11),'S':(-9,0,0),'C':(-7,0,0),'roar':1,'F':(4,0,-18,0,-14)},**wall(-70,1.45)),
    K(1.8,**FOUR)]
def block_release():return 1.5,[
    K(0,**FOUR),
    K(.14,1,jolt=1.4,pos=(1,-10,5),P=(5,-4,2),S=(8,-3,2),C=(12,-5,5),gaze=(14,5,-9),roar=.9,**both(air(41,78,0,1.2,grip=2,spread=16),side(45,44,-6,1.15,grip=2,spread=16)),F=(4,0,-3,0,-12),f=(3,0,8,-10,-12)),
    K(.34,pos=(1.5,-12,7),P=(3,-5,2),S=(2,-4,2),C=(3,-6,6),gaze=(4,6,-12),**both(arm(40,58,2,(.9,-.1,.8),18,spread=12),arm(35,38,-2,(.9,-.1,.8),18,spread=12)),roar=.5),
    K(.70,pos=(1,-14,3),P=(-6,-3,0),S=(-16,-3,1),C=(-18,-4,2),gaze=(-18,3,8),roar=.36,**both(arm(29,46,-15,(.9,-.2,.6),30,spread=9),arm(20,41,-22,(.8,-.3,.6),30,spread=9))),
    K(1.05,pos=(0,-10,0),P=(-4,0,0),S=(-12,0,0),C=(-12,0,0),gaze=(-10,0,-3),roar=0,**both(GU,GL),F=(2,0,-2),f=(2,0,3)),
    K(1.5,end=1)]

CLIPS_=[block_pickup,block_hold,block_throw,block_pickup_quad,block_hold_quad,block_throw_barrage,block_throw_all,block_crush,block_shield,block_release]
NAMES=[f.__name__ for f in CLIPS_]
melee.CLIPS.update({f.__name__:(f,1) for f in CLIPS_})
H1,H4=('block_hold',0),('block_hold_quad',0)
melee.SETUP.update(block_pickup=dict(open='z',join=dict(z=H1)),block_pickup_quad=dict(open='z',join=dict(z=H4)),
    block_hold=dict(open='az',loop=1),block_hold_quad=dict(open='az',loop=1),block_shield=dict(open='az',join=dict(a=H4,z=H4)),
    **{n:dict(open='a',join=dict(a=H1)) for n in ('block_throw','block_crush')},
    **{n:dict(open='a',join=dict(a=H4)) for n in ('block_throw_barrage','block_throw_all','block_release')})
def make(name):return melee.make(name)      # importing this module in a worker registers the clips

if __name__=='__main__':
    melee.make=make
    melee.main(NAMES)
