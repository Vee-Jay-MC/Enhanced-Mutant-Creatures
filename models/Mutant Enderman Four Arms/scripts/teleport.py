"""Author the 10 teleport clips. Run with --save after melee.py.

Same key format and solver as melee.py. Vanishing squeezes the Root bone into a thin streak that
closes on the chest. teleport_out and teleport_dodge end invisible; teleport_in, _behind, _strike,
_uppercut, _slam and _chain begin invisible. Move the entity only while it is invisible.
"""
import melee
from melee import *
from combos import both,OPEN

# clip -> (time, how gone it is); 0 is solid, 1 is invisible
GONE=dict(teleport_out=[(.27,0),(.5,1)],teleport_dodge=[(.13,0),(.3,1)],teleport_in=[(.07,1),(.23,0)],
    teleport_behind=[(.07,1),(.27,0)],teleport_strike=[(.07,1),(.18,0)],teleport_uppercut=[(.07,1),(.2,0)],
    teleport_slam=[(.07,1),(.2,0)],
    teleport_chain=[(.07,1),(.17,0),(.5,0),(.62,1),(.74,1),(.84,0),(1.17,0),(1.29,1),(1.41,1),(1.52,0)],
    teleport_recover=[(.5,0),(.55,.3),(.6,0),(.95,0),(.99,.42),(1.05,0),(1.12,0),(1.16,.2),(1.21,0)],
    teleport_fakeout=[(.27,0),(.42,.62),(.52,.62),(.57,0)])
DROP=[(0,86),(.3,90),(.4,88),(.6,0)]      # teleport_slam: height above the landing spot
def streak(name):
    T,U=zip(*GONE[name])
    def extra(t):
        u=float(np.interp(t,T,U));thin=1-.98*ease(u/.8);tall=(1+.45*ease(u/.6))*(1-ease((u-.55)/.45))+.02*ease(u)
        y=max(0,40*(1-tall))
        if name=='teleport_slam':
            a,b=zip(*DROP);y+=float(np.interp(t,a,b)) if t<.4 else 88*max(0,1-((t-.4)/.2)**1.7) if t<.6 else 0
        return {'Root.scale':[thin,tall,thin],'Root.position':[0,y,0]}
    return extra

FOLD=dict(A=arm(-3,66,-27,(1,.1,-.1),70,clav=(0,20,2)),B=arm(-3,57,-23,(1,-.1,-.1),70,clav=(0,20,2)),
    a=arm(-2,51,-33,(1,-.2,0),70,clav=(0,14,0)),b=arm(-2,43,-29,(1,-.4,0),70,clav=(0,14,0)))
BALL=dict(pos=(0,-13,0),P=(-9,0,0),S=(-17,0,0),C=(-17,0,0),gaze=(-20,0,0),**FOLD)

def teleport_out():return .5,[
    K(.14,pos=(0,-5,1),P=(-1,0,0),S=(-3,0,0),C=(1,0,0),gaze=(4,0,0),roar=.5,**both(arm(36,60,-6,(1,-.1,.8),**OPEN),arm(30,46,-10,(1,-.2,.8),**OPEN))),
    K(.30,roar=.2,**BALL),K(.5,**{**BALL,'pos':(0,-14,0)})]
def teleport_dodge():return .3,[
    K(.13,pos=(-5,-9,5),P=(2,14,5),S=(4,10,4),C=(6,16,6),gaze=(-4,-8,-4),roar=.3,A=arm(14,60,-24,(1,-.1,.1),60),a=arm(9,48,-29,(1,-.3,.2),60),B=arm(30,58,4,(1,0,.8),60),b=arm(26,44,2,(1,0,.8),60)),
    K(.3,pos=(-9,-12,7),P=(0,24,7),S=(0,16,5),C=(0,24,8))]
def teleport_in():return 1.2,[
    K(0,roar=0,**BALL),K(.10,**BALL),
    K(.27,1,jolt=.8,pos=(0,-7,-1),P=(4,0,0),S=(7,0,0),C=(11,0,0),gaze=(8,0,0),roar=1,**both(fist(92,84,6,(0,-1,.5),k=1.2,clav=(0,-14,12),grip=14,spread=13),fist(88,26,2,(.1,-1,.6),k=1.2,clav=(0,-10,0),grip=14,spread=13)),F=(4,0,-4,0,-14),f=(4,0,4,0,-14)),
    K(.45,pos=(0,-6,-1),C=(13,0,0)),
    K(.82,pos=(0,-7,-2),P=(-4,0,0),S=(-10,0,0),C=(-10,0,0),gaze=(-7,0,0),roar=.2,**both(arm(34,52,-6,(1,-.2,.8),50),arm(24,43,-18,(.8,-.4,.6),45)),F=(2,0,-2),f=(2,0,2)),
    K(1.2,end=1)]
def teleport_behind():
    c=dict(grip=26,spread=12)
    loom=both(arm(27,84,-20,(1,.2,.4),wrist=(18,0,0),clav=(0,4,16),**c),arm(33,54,-22,(1,-.3,.6),wrist=(10,0,0),**c))
    return 1.3,[
    K(0,**BALL),K(.10,**BALL),
    K(.30,pos=(0,-15,-5),P=(-12,0,0),S=(-20,0,0),C=(-19,0,0),gaze=(-14,0,0),roar=.46,**loom,F=(4,0,-10,0,-12),f=(4,0,5,-14,-12)),
    K(.62,pos=(0,-13.5,-6),S=(-18,0,0),C=(-15,0,0),gaze=(-12,0,13),roar=.6),
    K(.84,pos=(0,-14,-6.5),S=(-19,0,0),C=(-17,0,0),gaze=(-13,0,-9),roar=.75),
    K(1.3,end=1)]
def teleport_strike():
    cu=dict(pos=(4.5,-13,8),P=(3,-28,0),S=(1,-21,0),C=(3,-36,11),gaze=(-9,10,5),A=arm(31,75,21,(.7,.5,1),86,k=1.2,clav=(0,-20,10)),a=arm(30,50,20,(.7,0,1),82),B=arm(9,56,-31,(1,-.5,.2),50),b=arm(9,45,-30,(1,-.3,.4),45),F=(2,0,8,-20,-14),f=(1,0,-9))
    return 1.5,[
    K(0,roar=.3,**cu),K(.24,roar=.7,**{**cu,'pos':(5,-14,10)}),
    K(.37,1,jolt=1.3,pos=(-3,-15,-19),P=(-13,26,0),S=(-15,21,0),C=(-15,33,-8),gaze=(-10,-4,-5),roar=1,A=fist(-6,24,-95,k=1.6),a=BL,B=BU,b=arm(23,42,-15,(.8,-.3,.8),55),F=(1,0,-27),f=(2,0,8,-30,-18)),
    K(.47,pos=(-3.5,-17,-22),P=(-14,29,0),S=(-18,23,0),C=(-18,37,-10),A=fist(-9,20,-95,k=1.5)),
    K(.68,pos=(-3,-16,-20),P=(-13,27,0),S=(-17,21,0),C=(-17,34,-8),A=fist(-8,21,-90,k=1.27),roar=.5),
    K(1.02,pos=(0,-9,-8),P=(-5,9,0),S=(-12,6,0),C=(-13,8,0),gaze=(-8,0,0),roar=0,A=arm(30,48,-7,(.7,-.1,.9),65),a=HI,B=GU,b=GL,F=(1,0,-15),f=(1,0,2)),
    K(1.5,end=1)]
def teleport_uppercut():
    low=dict(pos=(4,-23,1),P=(-14,-24,0),S=(-19,-18,0),C=(-18,-26,16),gaze=(5,6,6),A=arm(26,38,13,(.8,.3,1),88,k=1.12,clav=(0,-14,-6)),a=arm(31,38,6,(.9,.2,1),86,k=1.1),B=arm(22,68,-20,(1,-.4,.3)),b=arm(25,64,-21,(1,-.3,.4),55),F=(4,0,4,-24,-14),f=(3,0,-8))
    return 1.75,[
    K(0,roar=.2,**low),K(.28,**{**low,'pos':(4.5,-24,1)}),
    K(.36,pos=(3,-19,-6),P=(-11,-8,0),S=(-15,-4,0),C=(-14,-6,8),A=arm(22,30,-17,(.8,.1,1),88,k=1.2,world=True),a=arm(38,32,-4,(.9,.1,1),86,k=1.2,world=True)),
    K(.43,1,jolt=1.1,pos=(-1,-10,-14),P=(-4,14,0),S=(-6,14,0),C=(-4,24,-6),gaze=(4,0,0),roar=.8,A=fist(2,46,-60,(.4,-1,.1),k=1.55),a=fist(18,34,-62,(.7,-1,.1),k=1.45),B=BU,b=BL,F=(1,0,-17),f=(2,0,4,-22,-14)),
    K(.53,pos=(-2,5,-13),P=(6,24,0),S=(12,17,0),C=(15,32,-13),gaze=(24,4,-6),roar=1,A=fist(6,140,-34,(.7,-.5,-.5),k=1.45,clav=(0,16,16)),a=fist(40,130,-40,(.9,-.5,-.3),k=1.35,clav=(0,8,14)),F=(1,8,-15,-24),f=(2,6,0,-34,-12)),
    K(.70,pos=(-2,4,-12),P=(7,26,0),S=(13,18,0),C=(17,34,-14),A=fist(10,140,-26,(.7,-.5,-.5),k=1.26,clav=(0,16,18)),a=fist(42,130,-32,(.9,-.5,-.3),k=1.2,clav=(0,8,14)),F=(1,7,-15,-24),f=(2,5,0,-34,-12),roar=.7),
    K(.92,pos=(0,-13,-8),P=(-6,6,0),S=(-12,5,0),C=(-13,7,0),gaze=(-7,0,0),roar=.36,A=arm(33,62,-8,(1,-.3,.7),65),a=arm(29,46,-8,(.8,-.3,.8),55),B=GU,b=HI,F=(1,0,-13),f=(1,0,1)),
    K(1.26,pos=(0,-9,-5),P=(-4,2,0),S=(-10,2,0),C=(-11,2,0),roar=0,A=GU,a=GL,B=GU,b=GL,F=(1,0,-9),f=(1,0,2)),
    K(1.75,end=1)]
def teleport_slam():
    up=arm(15,100,8,(1,.2,.2),86,(-10,0,0),clav=(0,0,20),k=1.18);wide=arm(37,60,8,(.9,-.2,.8),20,spread=12)
    air=dict(pos=(0,3,2),P=(6,0,0),S=(14,0,0),C=(20,0,0),gaze=(-4,0,0),**both(up,wide),F=(5,17,-4,-22,-14),f=(5,12,5,-40,-14))
    hit=dict(clav=(0,14,-6),pole=(1,.1,.1))
    return 2.3,[
    K(0,roar=.4,**air),K(.40,roar=1,**{**air,'C':(24,0,0)}),
    K(.60,1,jolt=2.6,pos=(0,-23,-9),P=(-19,0,0),S=(-27,0,0),C=(-27,0,0),gaze=(-4,0,0),roar=.6,**both(fist(12,20,-50,k=1.62,**hit),arm(39,58,4,(.8,.1,1),20,spread=12)),F=(7,0,-13,0,-18),f=(7,0,6,-26,-18)),
    K(.70,pos=(0,-24.5,-9.5),S=(-29,0,0),C=(-29,0,0),**both(fist(12.5,19.5,-50,k=1.56,**hit),arm(39,56,4,(.8,.1,1),20,spread=12))),
    K(1.10,pos=(0,-23,-9),S=(-27,0,0),C=(-27,0,0),**both(fist(12.5,18,-49,k=1.32,**hit),arm(37,52,0,(.8,.1,1),40)),roar=.4),
    K(1.66,pos=(0,-12,-5),P=(-8,0,0),S=(-18,0,0),C=(-18,0,0),gaze=(-8,0,0),roar=0,**both(arm(30,47,-9,(.8,-.1,.9),65),arm(22,42,-19,(.8,-.4,.6),50)),F=(3,0,-9),f=(3,0,3)),
    K(2.3,end=1)]
def teleport_chain():
    """Punch, vanish, punch from the other side, vanish, both-handed hammer."""
    def wind(s):
        q=dict(zip('AaBb' if s>0 else 'BbAa',(arm(31,74,20,(.7,.5,1),86,k=1.15,clav=(0,-19,10)),arm(30,50,18,(.7,0,1),80),arm(12,56,-28,(1,-.5,.2),50),arm(11,45,-29,(1,-.3,.4),45))))
        return dict(pos=(4*s,-13,6),P=(2,-24*s,0),S=(0,-19*s,0),C=(2,-32*s,9*s),gaze=(-9,8*s,4*s),F=(3,0,2 if s>0 else -8,0,-10),f=(3,0,-8 if s>0 else 2,0,-10),**q)
    def blow(s):
        q=dict(zip('AaBb' if s>0 else 'BbAa',(fist(-4,26,-95,k=1.55),BL,BU,arm(24,43,-14,(.8,-.3,.8),55))))
        step=dict(F=(1,0,-22),f=(2,0,6,-26,-16)) if s>0 else dict(f=(1,0,-22),F=(2,0,6,-26,-16))
        return dict(pos=(-3*s,-15,-16),P=(-12,22*s,0),S=(-14,19*s,0),C=(-14,30*s,-7*s),gaze=(-10,-4*s,-4*s),roar=1,**step,**q)
    def after(s,k=1.46):
        q=blow(s);q['A' if s>0 else 'B']=fist(-7,22,-95,k=k);return {**q,'pos':(-3.5*s,-17,-18)}
    up=arm(16,99,8,(1,.2,.2),86,(-10,0,0),clav=(0,0,20),k=1.18);lo=arm(34,88,6,(1,-.1,.4),84,clav=(0,0,12),k=1.1)
    air=dict(pos=(0,-3,4),P=(6,0,0),S=(13,0,0),C=(19,0,0),gaze=(8,0,0),**both(up,lo),F=(5,0,2,-12,-14),f=(5,0,-4,-10,-14))
    hu=dict(clav=(0,14,-6),pole=(1,.1,.1));hl=dict(clav=(0,8,-4),pole=(1,.3,.3))
    return 2.9,[
    K(0,roar=.4,**wind(1)),K(.20,**wind(1)),K(.33,1,jolt=1.,**blow(1)),K(.43,**after(1)),K(.62,roar=.5,**{k:v for k,v in after(1,1.3).items() if k!='roar'}),
    K(.70,roar=.4,**wind(-1)),K(.87,**wind(-1)),K(1.0,1,jolt=1.,**blow(-1)),K(1.10,**after(-1)),K(1.29,roar=.5,**{k:v for k,v in after(-1,1.3).items() if k!='roar'}),
    K(1.37,roar=.7,**air),K(1.58,roar=1,**{**air,'C':(23,0,0)}),
    K(1.70,1,jolt=2.2,pos=(0,-21,-11),P=(-19,0,0),S=(-27,0,0),C=(-26,0,0),gaze=(-3,0,0),roar=.55,**both(fist(11,20.5,-52,k=1.58,**hu),fist(33,18,-40,k=1.46,**hl)),F=(6,0,-16,0,-16),f=(6,0,4,-24,-16)),
    K(1.80,pos=(0,-22.5,-11.5),S=(-29,0,0),C=(-28,0,0),**both(fist(11.5,20,-52,k=1.52,**hu),fist(33.5,17.5,-40,k=1.42,**hl))),
    K(2.08,pos=(0,-21,-10),S=(-27,0,0),C=(-26,0,0),**both(fist(11.5,18,-51,k=1.3,**hu),fist(33.5,16,-39,k=1.26,**hl)),roar=.4),
    K(2.44,pos=(0,-12,-6),P=(-8,0,0),S=(-18,0,0),C=(-18,0,0),gaze=(-8,0,0),roar=0,**both(arm(30,46,-9,(.8,-.1,.9),65),arm(21,42,-20,(.8,-.4,.6),50)),F=(2,0,-10),f=(2,0,2)),
    K(2.9,end=1)]
def teleport_recover():
    hang=both(arm(33,44,-6,(.9,.1,.8),34),arm(24,40,-19,(.8,-.2,.7),34));clutch=arm(4,68,-22,(1,-.2,-.1),24,clav=(0,14,0),spread=8)
    return 2.4,[
    K(.30,pos=(3,-11,-3),P=(-8,4,-4),S=(-16,4,-4),C=(-16,6,-6),gaze=(-20,-6,10),roar=.4,**{**hang,'a':arm(13,62,-26,(1,-.3,.1),30,spread=9)},F=(4,0,-6),f=(3,0,4,-8)),
    K(.62,pos=(-3,-12,-2),P=(-6,-5,4),S=(-14,-5,4),C=(-14,-8,7),gaze=(-14,8,-14),roar=.6,B=clutch),
    K(1.04,pos=(3.5,-10,-3),P=(-7,5,-4),S=(-15,4,-3),C=(-14,7,-6),gaze=(-17,-9,12),roar=.45),
    K(1.44,pos=(-1,-9,-2),P=(-5,-2,1),S=(-12,-2,1),C=(-11,-3,2),gaze=(-10,3,-5),roar=.4,**hang),
    K(1.86,pos=(0,-6,-1),P=(-3,0,0),S=(-9,0,0),C=(-7,0,0),gaze=(-6,0,0),roar=0,A={**GU,'grip':80},B={**GU,'grip':80},a={**GL,'grip':76},b={**GL,'grip':76},F=(2,0,-3),f=(2,0,3)),
    K(2.4,end=1)]
def teleport_fakeout():
    c=dict(grip=24,spread=11)
    return 1.9,[
    K(.14,pos=(0,-5,1),P=(-1,0,0),S=(-3,0,0),C=(1,0,0),gaze=(4,0,0),roar=.5,**both(arm(36,60,-6,(1,-.1,.8),**OPEN),arm(30,46,-10,(1,-.2,.8),**OPEN))),
    K(.30,roar=0,**BALL),K(.50,**{**BALL,'pos':(0,-15,2)}),
    K(.66,1,jolt=1.2,pos=(0,-13,-16),P=(-9,0,0),S=(-12,0,0),C=(-10,0,0),gaze=(-8,0,0),roar=1,**both(fist(20,48,-92,(1,-.6,.2),k=1.52,clav=(0,8,0),**c),fist(20,22,-86,(1,-.3,.3),k=1.42,clav=(0,8,0),**c)),F=(4,0,-24,0,-12),f=(3,0,6,-28,-16)),
    K(.77,pos=(0,-12,-18),P=(-5,0,0),S=(-4,0,0),C=(1,0,0),gaze=(-4,0,0),**both(fist(80,58,-44,(.2,-1,.5),k=1.44,clav=(0,-8,6),**c),fist(76,22,-42,(.2,-.6,.7),k=1.36,clav=(0,-4,0),**c))),
    K(1.0,pos=(0,-12,-16),C=(3,0,0),**both(fist(84,60,-30,(.2,-1,.5),k=1.24,clav=(0,-10,6),**c),fist(78,24,-30,(.2,-.6,.7),k=1.2,clav=(0,-5,0),**c)),roar=.7),
    K(1.42,pos=(0,-9,-7),P=(-4,0,0),S=(-11,0,0),C=(-11,0,0),gaze=(-7,0,0),roar=0,**both(arm(33,50,-5,(1,-.2,.8),60),arm(24,43,-18,(.8,-.5,.6),45)),F=(1,0,-13),f=(1,0,2)),
    K(1.9,end=1)]

CLIPS_=[teleport_out,teleport_in,teleport_dodge,teleport_behind,teleport_strike,teleport_uppercut,teleport_slam,teleport_chain,teleport_recover,teleport_fakeout]
NAMES=[f.__name__ for f in CLIPS_]
ENDS=dict(teleport_out='z',teleport_dodge='z',teleport_recover='',teleport_fakeout='')
melee.CLIPS.update({f.__name__:(f,1) for f in CLIPS_})
melee.SETUP.update({n:dict(open=ENDS.get(n,'a'),extra=streak(n)) for n in NAMES})
def make(name):return melee.make(name)      # importing this module in a worker registers the clips

if __name__=='__main__':
    melee.make=make
    melee.main(NAMES)
