"""Author the 16 basic melee clips. Run with --save after animate.py.

Key poses are written as body offsets plus wrist targets, solved to joint
rotations, then splined. Feet are solved every frame so they stay planted.
Every clip starts and ends on combat_idle phase zero.

Units: model units, front is -Z. "Lead" clips are written for the R side (+X)
and mirrored. Arm x is measured outward from the arm's own side.
"""
import sys, json
from functools import lru_cache
from animate import *
from flicker import rot

parent={}
def _walk(items,up=None):
    names={g['uuid']:g['name'] for g in model['groups']}
    for o in items:
        if isinstance(o,dict):
            parent[names[o['uuid']]]=up
            _walk(o['children'],names[o['uuid']])
_walk(model['outliner'])
ORIGIN={n:np.array(g['origin'],float) for n,g in groups.items()}
REST={n:np.array(g['rotation'],float) for n,g in groups.items()}
ARMS={'A':('Upper',1),'a':('Lower',1),'B':('Upper',-1),'b':('Lower',-1)}
P0=pose('combat_idle',0)
unit=lambda v:np.array(v,float)/max(1e-9,np.linalg.norm(v))

def quat(R):return Rotation.from_matrix(R).as_quat()
def matrix(q):return Rotation.from_quat(q).as_matrix()
def euler(R,near):
    """Pose euler (Rz Ry Rx) closest to the previous frame's."""
    y=np.arcsin(np.clip(-R[2,0],-1,1))
    a=np.degrees([np.arctan2(R[2,1],R[2,2]),y,np.arctan2(R[1,0],R[0,0])])
    best=[]
    for c in (a,np.array([a[0]+180,180-a[1],a[2]+180])):
        c=c+360*np.round((near-c)/360)
        best.append((np.abs(c-near).sum(),tuple(c)))
    return np.array(min(best)[1])

class Rig:
    """Joint rotations (with rest included), offsets and uniform scales."""
    def __init__(s,p=None):
        p=p or {}
        s.R={n:rot(REST[n]+p.get(n,[0,0,0])) for n in groups}
        s.pos={n:np.array(p.get(n+'.position',[0,0,0]),float) for n in groups}
        s.k={n:1. for n in groups}
    def world(s,n):
        """Matrix and pivot of bone n in root space."""
        chain=[]
        while n:chain.append(n);n=parent[n]
        M=np.eye(3);t=np.zeros(3)
        for b in reversed(chain):
            t=M@(ORIGIN[b]+s.pos[b])+t
            M=M@s.R[b]*s.k[b]
            t=t-M@ORIGIN[b]
            last=b
        return M,M@ORIGIN[last]+t
    def up(s,n):return s.world(parent[n])
    def solve(s,a,b,c,target,pole,sign):
        """Two-bone IK. pole is where the middle joint points. Returns miss."""
        M,_=s.up(a);S=s.world(a)[1]
        base=np.cbrt(np.linalg.det(M));Q=M/base
        ka,kb=s.k[a],s.k[b]
        u=(ORIGIN[b]-ORIGIN[a])*ka*base
        w=(ORIGIN[c]-ORIGIN[b])*ka*kb*base
        e0=REST[b]+s.fix.get(b,np.zeros(3))
        lo,hi=(2.,150.)
        d=np.linalg.norm(target-S)
        def end(x):return u+rot([sign*x,e0[1],e0[2]])@w
        far=np.linalg.norm(end(lo));goal=min(d,far)
        for _ in range(40):
            mid=(lo+hi)/2
            if np.linalg.norm(end(mid))>goal:lo=mid
            else:hi=mid
        s.R[b]=rot([sign*lo,e0[1],e0[2]])
        v=end(lo)
        def frame(axis,side):
            y=unit(axis);z=unit(side-y*(side@y));return np.column_stack([np.cross(y,z),y,z])
        W=frame(target-S,np.array(pole,float))@frame(v,u).T
        s.R[a]=Q.T@W
        return d-goal

start=Rig(P0)
def bodyof(r):
    return dict(pos=r.pos['Pelvis'].copy())
BALL,HEEL=np.array([0,-6.4,-6.]),np.array([0,-6.4,3.])
foot0={}
for L in 'LR':
    M,t=start.world('Foot'+L)
    knee=start.world('Shin'+L)[1];hip=start.world('Thigh'+L)[1]
    axis=unit(t-hip);side=knee-hip
    foot0[L]=dict(at=t,pitch=0.,yaw=0.,k=1.,pole=unit(side-axis*(side@axis)))

def arm(x,y,z,pole,grip=75,wrist=(0,0,0),k=1.,clav=(0,0,0),world=False,spread=0):
    return dict(at=(x,y,z),pole=pole,grip=grip,wrist=wrist,k=k,clav=clav,world=world,spread=spread)
def fist(x,y,z,pole=(.2,-1,.2),k=1.45,**kw):
    """A strike aimed in root space. The arm straightens if it is out of reach."""
    return arm(x,y,z,pole,k=k,world=True,**{'clav':(0,22,0),**kw})
GU=arm(27,46,-11,(.6,-.1,.9));GL=arm(15.5,41,-24,(.5,-.6,.7),45)
HI=arm(19,51,-23,(.7,-.6,.5),50)      # lower guard held clear of the knees
CU=arm(31,72,19,(.7,.5,1),82,clav=(0,-16,8));CL=arm(24,46,19,(.6,0,1),70)
BU=arm(33,48,19,(.7,.2,1),80);BL=arm(29,34,14,(.8,0,1),60)      # flung back
def K(t,hit=0,**kw):return dict(t=t,hit=hit,**kw)
END=object()

# pos: pelvis offset. P/S/C: pelvis, spine, chest rotation (-X leans forward,
# +Y brings the lead shoulder forward). gaze: head rotation in root space.
# F/f: lead and other foot as (x, y, z, pitch, yaw, scale), offset from rest.
def punch_upper():return 1.7,[
    K(.20,pos=(1.5,-5,3),P=(-2,-8,0),S=(-6,-8,0),C=(-4,-14,3),gaze=(-6,4,0),A=arm(28,58,8,(1,.1,1),70),a=GL,B=arm(13,54,-27,(1,-.6,.3)),b=GL),
    K(.46,pos=(4,-9,9),P=(5,-24,0),S=(4,-18,0),C=(6,-32,9),gaze=(-9,10,5),A=CU,a=BL,B=arm(9,56,-31,(1,-.5,.2),50),b=arm(10,42,-29,(1,-.3,.4),45),F=(2,0,12,-20,-14),f=(1,0,-9)),
    K(.60,pos=(4.5,-10,10.5),P=(6,-27,0),S=(5,-20,0),C=(8,-35,11),A=arm(31,75,21,(.7,.5,1),86,k=1.1,clav=(0,-20,10)),roar=.36),
    K(.70,1,pos=(-3,-14,-15),P=(-12,24,0),S=(-15,20,0),C=(-15,32,-8),gaze=(-10,-4,-5),roar=.8,A=fist(-6,20,-95,k=1.5),a=BL,B=BU,b=arm(23,40,-15,(.8,-.3,.8),55),F=(1,0,-23),f=(2,0,8,-28,-18)),
    K(.80,pos=(-3.5,-16,-18),P=(-13,27,0),S=(-18,22,0),C=(-18,36,-10),A=fist(-9,17,-95,k=1.42),f=(2,0,8,-32,-18)),
    K(.96,pos=(-3,-15,-16.5),P=(-12,25,0),S=(-17,20,0),C=(-17,33,-8),A=fist(-8,20,-90,k=1.25),roar=.5),
    K(1.24,pos=(0,-9,-7),P=(-5,9,0),S=(-12,6,0),C=(-13,8,0),gaze=(-8,0,0),roar=0,A=arm(30,48,-7,(.7,-.1,.9),65),a=HI,B=GU,b=GL,F=(1,0,-14),f=(1,0,2)),
    K(1.7,end=1)]
def jab_lower():return .95,[
    K(.20,pos=(2,-7,4),P=(0,-14,0),S=(-5,-10,0),C=(-5,-20,4),gaze=(-7,3,0),A=arm(24,58,-12,(1,-.4,.7)),a=arm(23,44,20,(.6,.1,1),82,clav=(0,-12,0)),B=GU,b=GL,F=(1,0,5,-10)),
    K(.31,1,pos=(-1,-11,-11),P=(-8,18,0),S=(-13,16,0),C=(-12,26,-5),gaze=(-9,-3,0),roar=.35,a=fist(-3,23,-95,k=1.4),A=arm(28,54,10,(1,.1,1)),B=arm(29,51,2,(1,-.2,1)),b=HI,F=(0,0,-16),f=(1,0,5,-18)),
    K(.39,pos=(-1,-12,-12.5),C=(-14,29,-6),a=fist(-5,21,-95,k=1.33)),
    K(.56,pos=(0,-8,-6),P=(-4,5,0),S=(-9,4,0),C=(-10,6,0),gaze=(-7,0,0),roar=0,A=arm(30,49,-7,(.7,-.1,.9),70),a=arm(17,41,-19,(.6,-.5,.7),65),B=GU,b=GL,F=(1,0,-8),f=(1,0,2)),
    K(.95,end=1)]
def double_punch():
    c=arm(29,68,21,(.8,.3,1),86,clav=(0,-20,8))
    return 1.9,[
    K(.26,pos=(0,-7,3),P=(-3,0,0),S=(-9,0,0),C=(-9,0,0),gaze=(-7,0,0),A=arm(27,54,6,(1,0,1)),B=arm(27,54,6,(1,0,1)),a=GL,b=GL),
    K(.58,pos=(0,-9,11),P=(9,0,0),S=(12,0,0),C=(15,0,0),gaze=(3,0,0),roar=.36,A=c,B=c,a=arm(20,38,-22,(1,-.2,.6),35),b=arm(20,38,-22,(1,-.2,.6),35),F=(3,0,9,-14,-12),f=(3,0,-8,0,-12)),
    K(.72,pos=(0,-10,12.5),P=(10,0,0),S=(14,0,0),C=(18,0,0),roar=.4,A={**c,'k':1.12},B={**c,'k':1.12}),
    K(.83,1,pos=(0,-16,-17),P=(-14,0,0),S=(-19,0,0),C=(-21,0,0),gaze=(-2,0,0),roar=1,A=fist(14,21,-95,k=1.5),B=fist(14,21,-95,k=1.5),a=BL,b=BL,F=(3,0,-24),f=(3,0,7,-30,-14)),
    K(.94,pos=(0,-18,-20),P=(-16,0,0),S=(-22,0,0),C=(-25,0,0),A=fist(14,16,-95,k=1.42),B=fist(14,16,-95,k=1.42)),
    K(1.12,pos=(0,-17,-18),S=(-21,0,0),C=(-23,0,0),A=fist(14,18,-90,k=1.25),B=fist(14,18,-90,k=1.25),roar=.6),
    K(1.45,pos=(0,-10,-8),P=(-6,0,0),S=(-14,0,0),C=(-14,0,0),roar=0,A=arm(30,45,-9,(.7,-.1,.9),60),B=arm(30,45,-9,(.7,-.1,.9),60),a=GL,b=GL,F=(2,0,-14),f=(1,0,2)),
    K(1.9,end=1)]
def backhand():return 1.75,[
    K(.24,pos=(-2,-6,1),P=(-3,12,0),S=(-8,10,0),C=(-8,16,0),gaze=(-7,2,0),A=arm(9,62,-27,(1,-.1,-.3),60),a=GL,B=arm(24,48,-6,(1,-.2,.8)),b=BL),
    K(.52,pos=(-5,-10,4),P=(-2,30,0),S=(-6,24,0),C=(-4,38,-8),gaze=(-7,14,-6),A=arm(-10,63,-24,(.8,.2,-1),70,clav=(0,24,4)),a=arm(3,42,-28,(1,-.2,-.2),60),B=BU,b=BL,F=(0,0,-6),f=(3,0,7,-10,-16)),
    K(.62,pos=(-5.5,-11,5),P=(-2,33,0),S=(-6,26,0),C=(-4,42,-10),A=arm(-12,65,-23,(.8,.2,-1),78,k=1.1,clav=(0,26,4)),roar=.36),
    K(.73,1,pos=(2,-14,-10),P=(-8,-2,0),S=(-14,-4,0),C=(-13,-8,4),gaze=(-9,0,0),roar=.8,A=fist(20,26,-90,(-.3,-1,0),k=1.5,clav=(0,8,0)),a=arm(28,38,-16,(1,-.2,.5),55),B=BU,b=BL,F=(4,0,-19,0,-16),f=(2,0,8,-22,-16)),
    K(.83,pos=(5,-14,-11),P=(-7,-26,0),S=(-11,-24,0),C=(-9,-38,9),A=fist(95,42,-14,(0,-1,.4),k=1.4,clav=(0,-14,0)),a=arm(36,42,4,(.5,-.4,1),50),B=arm(29,52,-8,(1,-.3,.6)),b=HI),
    K(1.0,pos=(5.5,-13,-10),P=(-6,-29,0),S=(-10,-27,0),C=(-8,-42,10),A=fist(90,50,10,(0,-1,.4),k=1.2,clav=(0,-18,0)),roar=.4),
    K(1.32,pos=(1,-9,-5),P=(-4,-8,0),S=(-11,-7,0),C=(-12,-10,2),gaze=(-7,0,0),roar=0,A=arm(32,49,-4,(1,-.2,.8),60),a=HI,B=GU,b=GL,F=(1,0,-11),f=(1,0,2)),
    K(1.75,end=1)]
def uppercut():return 1.8,[
    K(.26,pos=(2,-10,2),P=(-8,-10,0),S=(-12,-10,0),C=(-12,-14,8),gaze=(-2,3,0),A=arm(31,44,8,(.8,0,1),75),a=HI,B=arm(28,54,-9,(1,-.2,.8)),b=arm(20,52,-23,(.8,-.5,.5),50),F=(2,0,5,-8,-10),f=(1,0,-6)),
    K(.54,pos=(4,-19,3),P=(-14,-24,0),S=(-18,-18,0),C=(-17,-26,16),gaze=(5,6,6),A=arm(25,37,13,(.8,.3,1),86,clav=(0,-14,-6)),a=HI,B=arm(22,68,-20,(1,-.4,.3)),b=arm(22,56,-21,(1,-.3,.4),55),F=(3,0,9,-24,-14),f=(2,0,-10)),
    K(.66,pos=(4.5,-20.5,3),C=(-19,-29,18),A=arm(25,36,16,(.8,.3,1),88,k=1.08,clav=(0,-16,-8)),roar=.36),
    K(.71,pos=(3,-18,-1),P=(-11,-8,0),S=(-15,-4,0),C=(-14,-6,8),A=arm(24,28,-14,(.8,.1,1),88,k=1.2,world=True)),
    K(.76,1,pos=(-1,-10,-11),P=(-4,14,0),S=(-6,14,0),C=(-4,24,-6),gaze=(4,0,0),roar=.8,A=fist(0,44,-60,(.4,-1,.1),k=1.5),a=arm(33,42,2,(.8,-.1,1)),B=BU,b=BL,F=(1,0,-15),f=(2,0,6,-22,-14)),
    K(.86,pos=(-2,-1.2,-10),P=(6,26,0),S=(12,18,0),C=(15,34,-14),gaze=(24,4,-6),roar=1,A=fist(6,140,-34,(.7,-.5,-.5),k=1.4,clav=(0,16,16)),a=BL,F=(1,0,-13,-20),f=(2,0,2,-32,-12)),
    K(1.04,pos=(-2,-1.8,-9),P=(7,28,0),S=(13,19,0),C=(17,36,-15),A=fist(10,140,-26,(.7,-.5,-.5),k=1.22,clav=(0,16,18)),roar=.7),
    K(1.38,pos=(0,-9,-4),P=(-2,8,0),S=(-6,6,0),C=(-8,8,0),gaze=(-6,0,0),roar=0,A=arm(28,54,-13,(1,-.3,.6),65),a=GL,B=GU,b=GL,F=(1,0,-9),f=(1,0,2)),
    K(1.8,end=1)]
def claw_swipe():
    c=dict(grip=20,spread=11)
    return 1.6,[
    K(.22,pos=(1,-6,2),P=(-2,-10,0),S=(-6,-8,0),C=(-5,-14,3),gaze=(-7,3,0),A=arm(33,66,-2,(1,-.4,.8),**c),a=arm(29,48,2,(1,-.3,.8),**c),B=GU,b=GL),
    K(.48,pos=(5,-8,7),P=(4,-24,0),S=(3,-20,0),C=(6,-34,14),gaze=(-7,8,7),A=arm(33,86,13,(.5,-.4,1),12,(28,0,0),clav=(0,-16,16),spread=11),a=arm(38,58,12,(.5,-.4,1),12,(24,0,0),clav=(0,-12,6),spread=11),B=arm(14,50,-25,(1,-.5,.4),50),b=GL,F=(3,0,9,-16,-14),f=(1,0,-8)),
    K(.58,pos=(5.5,-8.5,8),C=(8,-37,16),A=arm(32,88,15,(.5,-.4,1),8,(34,0,0),k=1.12,clav=(0,-18,18),spread=22),a=arm(38,59,14,(.5,-.4,1),8,(30,0,0),k=1.12,clav=(0,-14,6),spread=22),roar=.36),
    K(.69,1,pos=(-1,-13,-13),P=(-9,12,0),S=(-15,12,0),C=(-15,20,-6),gaze=(-10,0,0),roar=.9,A=fist(4,30,-90,(1,-.4,.3),k=1.5,grip=26,wrist=(-8,0,0),spread=11),a=fist(26,30,-80,(1,-.3,.4),k=1.4,grip=24,wrist=(6,0,0),clav=(0,10,0),spread=11),B=BU,b=BL,F=(1,0,-21),f=(2,0,7,-24,-16)),
    K(.79,pos=(-5,-15,-15),P=(-10,32,0),S=(-18,26,0),C=(-19,42,-14),gaze=(-10,-2,-6),A=fist(-52,14,-46,(.8,.2,-.5),k=1.4,grip=42,wrist=(-20,0,0),spread=10),a=fist(-24,18,-62,(.8,-.1,-.4),k=1.35,grip=38,wrist=(-16,0,0),spread=10)),
    K(.95,pos=(-5.5,-15,-14.5),P=(-10,35,0),S=(-18,28,0),C=(-20,46,-16),A=fist(-56,18,-36,(.8,.2,-.6),k=1.2,grip=48,wrist=(-22,0,0),spread=8),a=fist(-32,18,-54,(.8,-.1,-.4),k=1.2,grip=42,wrist=(-18,0,0),spread=8),roar=.5),
    K(1.08,pos=(-3,-12,-11),P=(-7,22,0),S=(-15,18,0),C=(-16,29,-9),A=arm(13,62,-26,(1,-.2,.2),45),a=arm(9,43,-29,(1,-.5,.2),42),roar=.36),
    K(1.22,pos=(-1,-9,-7),P=(-5,10,0),S=(-12,8,0),C=(-13,12,-2),gaze=(-7,0,0),roar=0,A=arm(33,56,-5,(.8,-.2,.8),40),a=arm(18,46,-25,(.8,-.5,.5),40),B=GU,b=GL,F=(1,0,-13),f=(1,0,2)),
    K(1.6,end=1)]
def hammer_fist():
    up=arm(17,99,5,(1,.2,.2),86,(-10,0,0),clav=(0,0,20));low=arm(30,46,8,(.9,-.2,.8),25,spread=11)
    hit=dict(clav=(0,14,-6),pole=(1,.1,.1))
    return 2.2,[
    K(.30,pos=(0,-11,2),P=(-6,0,0),S=(-14,0,0),C=(-14,0,0),gaze=(-4,0,0),A=arm(18,52,-26,(1,0,.2)),B=arm(18,52,-26,(1,0,.2)),a=GL,b=GL),
    K(.68,pos=(0,-2.5,5),P=(6,0,0),S=(14,0,0),C=(19,0,0),gaze=(16,0,0),roar=.5,A=up,B=up,a=low,b=low,F=(4,0,6,-16,-12),f=(4,0,-6,-6,-12)),
    K(.88,pos=(0,-2,6),P=(8,0,0),S=(16,0,0),C=(23,0,0),gaze=(18,0,0),roar=.7,A={**up,'at':(17,99,11),'k':1.15},B={**up,'at':(17,99,11),'k':1.15}),
    K(1.0,1,pos=(0,-20,-12),P=(-20,0,0),S=(-28,0,0),C=(-31,0,0),gaze=(-20,0,0),roar=1,A=fist(11,18,-50,k=1.5,**hit),B=fist(11,18,-50,k=1.5,**hit),a=arm(38,48,6,(.8,0,1),20,spread=11),b=arm(38,48,6,(.8,0,1),20,spread=11),F=(5,0,-19,0,-16),f=(5,0,6,-26,-16)),
    K(1.10,pos=(0,-21.5,-12.5),S=(-30,0,0),C=(-34,0,0),A=fist(11.5,18,-50,k=1.45,**hit),B=fist(11.5,18,-50,k=1.45,**hit)),
    K(1.32,pos=(0,-20.5,-12),S=(-28,0,0),C=(-31,0,0),A=fist(11.5,17,-49,k=1.3,**hit),B=fist(11.5,17,-49,k=1.3,**hit),roar=.5),
    K(1.70,pos=(0,-12,-6),P=(-8,0,0),S=(-18,0,0),C=(-18,0,0),gaze=(-8,0,0),roar=0,A=arm(29,46,-10,(.7,-.1,.9),65),B=arm(29,46,-10,(.7,-.1,.9),65),a=GL,b=GL,F=(2,0,-13),f=(2,0,2)),
    K(2.2,end=1)]
def stomp():
    wide=arm(34,60,-2,(.6,-.5,1),30,spread=12,clav=(0,0,10));low=arm(32,42,0,(.7,-.4,1),30,spread=12)
    return 1.7,[
    K(.22,pos=(1,-8,1),P=(-4,0,0),S=(-10,0,0),C=(-10,-4,0),gaze=(-10,0,0),A=GU,B=GU,a=GL,b=GL,F=(1,0,2)),
    K(.56,pos=(-5,-2.2,3),P=(8,-6,9),S=(7,-5,-3),C=(9,-8,-6),gaze=(-8,2,-4),roar=.35,A=wide,B=wide,a=low,b=low,F=(1,31,-15,16,-6,1.2),f=(-3,0,0)),
    K(.70,pos=(-5.5,-1.8,4),P=(10,-7,11),S=(8,-6,-4),C=(11,-9,-7),roar=.5,F=(1,35,-15,20,-6,1.3)),
    K(.80,1,pos=(1,-15,-8),P=(-12,6,-3),S=(-20,4,0),C=(-20,6,0),gaze=(-16,0,0),roar=1,A=arm(39,50,-2,(.8,.4,1),70),B=arm(39,50,-2,(.8,.4,1),70),a=arm(32,32,-6,(.9,.3,.8),70),b=arm(32,32,-6,(.9,.3,.8),70),F=(2,0,-17,0,-8,1.3),f=(2,0,4,-16,-14)),
    K(.90,pos=(1.5,-17,-9),S=(-23,4,0),C=(-24,6,0),F=(2,0,-17,0,-8,1.22)),
    K(1.08,pos=(1.2,-15.5,-8.5),S=(-21,4,0),C=(-21,5,0),F=(2,0,-17,0,-8,1.08),roar=.5),
    K(1.32,pos=(0,-9,-4),P=(-4,0,0),S=(-13,0,0),C=(-13,0,0),gaze=(-8,0,0),roar=0,A=GU,B=GU,a=GL,b=GL,F=(1,0,-10),f=(1,0,2)),
    K(1.7,end=1)]
def kick():
    wide=arm(33,58,2,(.7,-.4,1),70,clav=(0,0,8))
    return 1.7,[
    K(.20,pos=(-1,-8,3),P=(-3,-8,0),S=(-9,-4,0),C=(-9,-6,0),gaze=(-8,2,0),A=GU,B=GU,a=GL,b=GL,F=(1,0,6,-14)),
    K(.48,pos=(-5,-5,5),P=(6,-12,6),S=(-8,-4,-2),C=(-10,-6,-4),gaze=(-10,4,0),roar=.36,A=arm(20,54,-20,(1,-.4,.6)),B=arm(20,54,-20,(1,-.4,.6)),a=GL,b=GL,F=(1,26,-12,10,0,1.1),f=(-3,0,-2)),
    K(.58,pos=(-5.5,-5.5,6),P=(8,-14,7),C=(-13,-8,-5),F=(1,28,-9,16,0,1.15)),
    K(.68,1,pos=(-5,-7,-6),P=(22,12,4),S=(6,4,-2),C=(7,6,-3),gaze=(-10,2,0),roar=.9,A=wide,B=wide,a=BL,b=BL,F=(-4,22,-70,72,0,1.42),f=(-3,0,0,-8,-22)),
    K(.80,pos=(-5,-7.5,-8),P=(24,14,4),S=(7,4,-2),C=(8,8,-3),F=(-4,23,-70,76,0,1.35)),
    K(.92,pos=(-4.5,-7.5,-7),P=(20,12,4),F=(-3,21,-64,66,0,1.2),roar=.5),
    K(1.14,pos=(0,-12,-9),P=(-7,6,0),S=(-15,4,0),C=(-15,6,0),gaze=(-9,0,0),roar=0,A=arm(31,48,-8,(.8,-.1,.8)),B=arm(31,48,-8,(.8,-.1,.8)),a=HI,b=HI,F=(1,0,-19),f=(0,0,3,-10,-8)),
    K(1.26,pos=(0,-13,-9.5)),
    K(1.7,end=1)]
def melee_recover():
    hang=arm(31,38,-8,(.8,.1,.8),28,(-8,0,0));low=arm(17,31,-23,(.7,-.2,.7),24,(-8,0,0))
    big=arm(33,41,-6,(.8,.1,.8),32,(-8,0,0));bl=arm(18,34,-22,(.7,-.2,.7),28,(-8,0,0))
    return 2.4,[
    K(.34,pos=(1.5,-10,-3),P=(-9,3,-2),S=(-19,2,-2),C=(-19,3,-2),gaze=(-26,-4,5),roar=.36,A=hang,B=hang,a=low,b=low,F=(2,0,-4),f=(2,0,3)),
    K(.74,pos=(1.8,-7.5,-2),P=(-6,2,-2),S=(-13,1,-1),C=(-10,2,-1),gaze=(-14,-3,3),roar=.4,A=big,B=big,a=bl,b=bl),
    K(1.16,pos=(.5,-10.5,-3),P=(-9,-2,1),S=(-19,-2,1),C=(-20,-3,2),gaze=(-25,3,-4),roar=.36,A=hang,B=hang,a=low,b=low),
    K(1.56,pos=(0,-6.5,-1),P=(-4,0,0),S=(-9,0,0),C=(-5,0,0),gaze=(-4,0,0),roar=.45,A=arm(36,48,-2,(.9,-.1,.8),20,spread=12),B=arm(36,48,-2,(.9,-.1,.8),20,spread=12),a=arm(22,38,-19,(.8,-.3,.7),20,spread=12),b=arm(22,38,-19,(.8,-.3,.7),20,spread=12)),
    K(1.86,pos=(0,-7,-2),P=(-4,0,0),S=(-12,0,0),C=(-13,0,0),gaze=(-9,0,0),roar=0,A={**GU,'grip':80},B={**GU,'grip':80},a={**GL,'grip':78},b={**GL,'grip':78}),
    K(2.4,end=1)]

CLIPS={}
for name,make in dict(punch_upper=punch_upper,jab_lower=jab_lower,backhand=backhand,uppercut=uppercut,claw_swipe=claw_swipe,stomp=stomp).items():
    CLIPS[name+'_left']=(make,-1);CLIPS[name+'_right']=(make,1)
for name,make in dict(double_punch=double_punch,hammer_fist=hammer_fist,kick=kick,melee_recover=melee_recover).items():CLIPS[name]=(make,1)
SHAKE=dict(jab_lower=.45,punch_upper=.8,double_punch=1.1,backhand=.6,uppercut=.55,claw_swipe=.6,hammer_fist=1.9,stomp=1.7,kick=.6,melee_recover=0)

def hand(r,tag,L,s,grip,spread):
    grip=min(grip,80)      # finger rings meet edge to edge past this
    for i in (1,2,3):
        for part,k in (('',1),('Mid',1.13),('Tip',.8)):
            n='Finger'+tag+L+str(i)+part
            r.R[n]=rot(REST[n]+[-grip*k,0,s*(i-2)*spread if not part else 0])
    r.R['Thumb'+tag+L]=rot(REST['Thumb'+tag+L]+[-grip*.56,0,s*5])
    r.R['Thumb'+tag+L+'Tip']=rot(REST['Thumb'+tag+L+'Tip']+[-grip*.62,0,0])

FIX={'Forearm'+T+L:np.array([0,P0['Forearm'+T+L][1],P0['Forearm'+T+L][2]]) for T in ('Upper','Lower') for L in 'LR'}
def keypose(st,m):
    r=Rig(P0);r.fix=FIX
    flip=np.array([1,m,m])
    r.pos['Pelvis']=np.array(st['pos'])*[m,1,1]
    for bone,k in (('Pelvis','P'),('Spine','S'),('Chest','C')):r.R[bone]=rot(st[k]*flip)
    # Share the head correction between neck and head.
    M,_=r.world('Chest')
    turn=Rotation.from_matrix(M.T@rot(st['gaze']*flip)).as_rotvec()
    r.R['Neck']=Rotation.from_rotvec(turn*.42).as_matrix();r.R['Head']=Rotation.from_rotvec(turn*.58).as_matrix()
    for key,(tag,side) in ARMS.items():
        s=side*m;L='R' if s>0 else 'L';a=st[key];n=tag+L
        sm=np.array([1,s,s])
        r.R['Clavicle'+n]=rot(np.array(a['clav'])*sm)
        r.k['Forearm'+n]=a['k']
        at,pole=np.array(a['at'],float)*[s,1,1],np.array(a['pole'],float)*[s,1,1]
        if not a['world']:
            M,t=r.world('Chest');at=M@(at-ORIGIN['Chest'])+t;pole=M@pole
        r.solve('Arm'+n,'Forearm'+n,'Hand'+n,at,pole,1)
        r.R['Hand'+n]=rot(REST['Hand'+n]+np.array(a['wrist'])*sm)
        hand(r,tag,L,s,a['grip'],a['spread'])
    return r

def spline(T,V,hits,t):
    """Hermite spline. Monotone at soft keys; strikes accelerate into the hit."""
    V=np.asarray(V,float);h=np.diff(T);d=np.diff(V,axis=0)/h[:,None]
    m=np.zeros_like(V)
    for i in range(1,len(T)-1):
        a,b=d[i-1],d[i];w1,w2=2*h[i]+h[i-1],h[i]+2*h[i-1]
        ok=a*b>0
        m[i][ok]=(w1+w2)/(w1/a[ok]+w2/b[ok])
    i=min(np.searchsorted(T,t,side='right')-1,len(h)-1);u=(t-T[i])/h[i]
    m0,m1=m[i],m[i+1]
    if hits[i+1]:m0,m1=0*m0,2*d[i]
    if hits[i]:m0=1.6*d[i]      # carry the momentum past the impact
    return ((2*u**3-3*u*u+1)*V[i]+(u**3-2*u*u+u)*h[i]*m0+(3*u*u-2*u**3)*V[i+1]+(u**3-u*u)*h[i]*m1)

# Extras for clips in combos.py. open: ends that join another clip instead of the stance,
# keys may then lie outside the clip. seam: clip whose first frame those ends must match.
# spin: t -> (root yaw in degrees, step height). extra: t -> tracks laid over the solved pose.
# join: end -> (clip, frame) whose exact pose that open end must meet.
SETUP={}
@lru_cache(None)
def build(name):
    make,m=CLIPS[name];d,keys=make();o=SETUP.get(name,{});opened=o.get('open','');spin=o.get('spin')
    for k in keys:k['t']=round(k['t']*30)/30
    base=make.__name__
    state=dict(F=(0,)*6,f=(0,)*6,roar=0);rigs=[start];states=[dict(state)]
    T=[0]+[k['t'] for k in keys];hits=[0]+[k['hit'] for k in keys]
    if 'a' in opened:rigs,states,T,hits=[],[],T[1:],hits[1:]
    for k in keys:
        if k.get('end'):rigs.append(start);states.append(dict(F=(0,)*6,f=(0,)*6,roar=0));break
        state.update({a:b for a,b in k.items() if a not in ('t','hit')})
        for f in 'Ff':
            v=tuple(state[f]);state[f]=v+(0,0,0,0,0,1)[len(v):]
        rigs.append(keypose(state,m));states.append(dict(state))
    d=round(d*30)/30 if opened else T[-1];n=round(d*FPS);bones=[b for b in groups if not b.startswith(('Thigh','Shin','Foot','Toe','Knee','Tasset','Fauld','Apron','Eye','Jaw','Mouth','Pauldron','Root'))]
    Q={}
    for b in bones:
        q=np.array([quat(r.R[b]) for r in rigs])
        for i in range(1,len(q)):
            if q[i]@q[i-1]<0:q[i]*=-1
        Q[b]=q
    blows=[(k['t'],k.get('jolt',SHAKE.get(base,0))) for k in keys if k['hit']]
    hit=[round(t,2) for t,_ in blows if 0<=t<=d]
    frames=[];prev={};miss=0
    for fr in range(n+1):
        t=fr/FPS;r=Rig(P0);r.fix={}
        val=lambda V:spline(T,V,hits,min(t,d))
        for b in bones:r.R[b]=matrix(val(Q[b]))
        r.pos['Pelvis']=val([x.pos['Pelvis'] for x in rigs])
        for b in r.k:
            ks=[[x.k[b]] for x in rigs]
            if np.ptp(ks):r.k[b]=val(ks)[0]
        roar=float(val([[s['roar']] for s in states])[0])
        past=[x for x in blows if x[0]<=t+1e-6]
        if past:
            tau_=t-past[-1][0];q=past[-1][1]*np.exp(-9*tau_)*cos(52*tau_)*(1-ease(tau_/.6))
            r.pos['Pelvis'][1]-=.55*abs(q)
            r.R['Chest']=r.R['Chest']@rot([-1.5*q,0,1.2*q*m])
            r.R['Head']=r.R['Head']@rot([-2.6*q,0,-2*q*m])
        p={}
        thigh=[]
        for key,side in (('F',1),('f',-1)):
            s=side*m;L='R' if s>0 else 'L';f0=foot0[L]
            V=np.array([[*x[key][:5],x[key][5] or 1] for x in states],float)
            v=val(V)
            # Lift a foot that is stepping between two grounded keys.
            i=min(np.searchsorted(T,t,side='right')-1,len(T)-2)
            step=V[i+1,[0,2]]-V[i,[0,2]];dist=np.linalg.norm(step)
            if dist>1.5 and V[i,1]==V[i+1,1]==0:
                prog=np.clip((v[[0,2]]-V[i,[0,2]])@step/dist**2,0,1)
                v[1]+=min(7,.8+.28*dist)*sin(pi*prog)
            yaw=v[4]*s;W=rot([v[3],yaw,0])
            W=rot([0,yaw,0])@rot([v[3],0,0])
            piv=(BALL if v[3]<0 else HEEL)*v[5]
            grounded=1-ease(v[1]/8)
            flat=np.array([0,0,0]);Y=rot([0,yaw,0])
            sole=6.4*(v[5]-1)
            at=f0['at']+[v[0]*s,v[1]+sole,v[2]]+Y@(piv-rot([v[3],0,0])@piv)
            weight=ease(min(1 if 'a' in opened else t/.2,1 if 'z' in opened else (d-t)/.25))
            if spin:
                # Each foot stays put for half a cycle while the body turns over it, then steps round.
                turned,high=spin(t);u=(turned/180+(.25 if s>0 else .75))%1;w=max(0,2*u-1)
                rel=45-180*u if u<.5 else -45+90*ease(w)
                Y=rot([0,rel,0])@Y;W=rot([0,rel,0])@W;at=rot([0,rel,0])@at+[0,high*sin(pi*w)**2,0]
            pole=f0['pole']*(1-weight)+weight*(r.world('Pelvis')[0]@np.array([.12*s,0,-1])*.5+Y@np.array([.1*s,0,-1])*.5)
            r.k['Shin'+L]=v[5]
            gap=r.solve('Thigh'+L,'Shin'+L,'Foot'+L,at,pole,-1)
            if v[1]<.5:miss=max(miss,gap)
            M=r.world('Shin'+L)[0];r.R['Foot'+L]=(M/np.cbrt(np.linalg.det(M))).T@W
            bend=-v[3]*(1 if v[3]<0 else .3)
            r.R['Toe'+L]=rot([bend,0,0])
        for b in bones+[x+L for x in ('Thigh','Shin','Foot','Toe') for L in 'LR']:
            e=euler(r.R[b],prev.get(b,np.array(P0.get(b,[0,0,0]),float)+REST[b]));prev[b]=e;p[b]=e-REST[b]
        p['Pelvis.position']=r.pos['Pelvis']
        for b,k in r.k.items():p[b+'.scale']=np.array([k]*3)
        hips=[p['Thigh'+L][0] for L in 'LR']
        crouch=max(0,-r.pos['Pelvis'][1]-4.3)
        p['ApronFront']=np.array([max(hips)*.84,0,-r.pos['Pelvis'][0]*.6])
        p['ApronBack']=np.array([min(0,min(hips))*.9-7-min(8,crouch*.5),0,r.pos['Pelvis'][0]*.5])
        for s,L in ((1,'R'),(-1,'L')):
            hip,kn=p['Thigh'+L][0],p['Shin'+L][0]
            p['Kneeguard'+L]=np.array([-kn*.24,0,0]);p['Tasset'+L]=np.array([hip*.12,0,s*2.]);p['Fauld'+L]=np.array([hip*.17,0,s*1.])
            # Shoulder plate follows part of the arm's swing, seen from the chest.
            A=r.R['ArmUpper'+L]@rot(REST['ArmUpper'+L]).T
            v=Rotation.from_matrix(A).as_rotvec(degrees=True)
            PL='PauldronUpper'+L
            follow=Rotation.from_rotvec(v*PLATE,degrees=True).as_matrix()
            R=(r.R['ArmUpper'+L].T@follow@rot(REST['ArmUpper'+L])@rot(REST[PL])) if parent[PL].startswith('Arm') else follow@rot(REST[PL])
            e=euler(R,prev.get(PL,REST[PL]));prev[PL]=e;p[PL]=e-REST[PL]
        p['Jaw']=np.array([-26*roar,0,0]);p.update({k:np.array(x) for k,x in offsets(roar).items()})
        # Slide the glow clear of the throat early, so the two never share a plane for long.
        p['MouthInterior.position'][2]=-.85*ease(roar*5)
        frames.append(p)
    raw=[{k:np.array(v,float).copy() for k,v in p.items()} for p in frames]
    # Loose armor trails the body, then every channel settles exactly on the stance.
    for b in ('ApronFront','ApronBack','TassetL','TassetR','FauldL','FauldR'):
        x=frames[0][b].copy();vel=0*x
        for p in frames:
            goal=p[b].copy()
            for _ in range(240//FPS):
                vel+=((goal-x)*520-vel*26)/240;x=x+vel/240
            p[b]=x.copy()
            if b=='ApronFront':p[b][0]=max(x[0],goal[0])
    jumps={}
    seam=raw[0] if opened and 'seam' not in o else build(o['seam'])[1][0] if opened else None
    join=lambda end:build(o['join'][end][0])[1][o['join'][end][1]]
    if 'a' in o.get('join',{}):seam=join('a')
    last=join('z') if 'z' in o.get('join',{}) else raw[-1] if opened and 'seam' not in o and not o.get('loop') else seam
    for k in frames[0]:
        want=np.array(P0.get(k,[1,1,1] if k.endswith('.scale') else [0,0,0]),float)
        vals=np.array([p[k] for p in frames]);want0=want
        if 'a' in opened:want0=seam[k]
        if 'z' in opened:want=last[k]
        if k.startswith(('Arm','Pauldron')) and '.' not in k:vals,jumps[k]=unwind(vals+REST[k],want+REST[k],want0+REST[k]);vals-=REST[k]
        a,b=want0-vals[0],want-vals[-1]
        t=np.arange(len(vals))[:,None]/FPS
        E=lambda x:np.clip(x,0,1)**2*(3-2*np.clip(x,0,1))
        shift=a*(1-E(t/.2))+b*E((t-d+.3)/.3)
        for i,p in enumerate(frames):p[k]=vals[i]+shift[i]
        for i in jumps.get(k,{}):jumps[k][i]=jumps[k][i]-REST[k]+shift[i]
        if np.abs(b).max()>30:print('  large settle',name,k,b.round(1))
    if 'extra' in o:
        for i,p in enumerate(frames):p.update({k:np.array(v,float) for k,v in o['extra'](i/FPS).items()})
    if spin:
        # Whole turns end in a split key back to zero, so leaving the clip never unwinds them.
        full=next(i for i in range(n+1) if spin(i/FPS)[0]>=spin(d)[0]-1e-6)
        for i,p in enumerate(frames):p['Root']=np.array([0,spin(i/FPS)[0] if i<=full else 0,0.])
        jumps['Root']={full:np.zeros(3)}
    if miss>.15:print('  planted foot out of reach',name,round(miss,2))
    return d,frames,hit,jumps
PLATE=.3
FPS=60   # strikes move too fast for 30 samples a second

def unwind(vals,want,want0):
    """Pick equivalent eulers so a big swing starts and ends on the stance.

    When the swing circles the gimbal point one step has to change notation.
    That step becomes a split keyframe, so nothing spins between frames.
    """
    def forms(v):
        return np.array([c+[x,0,z] for c in (v,np.array([v[0]+180,180-v[1],v[2]+180])) for x in (-720,-360,0,360,720) for z in (-720,-360,0,360,720)])
    F=[forms(v) for v in vals];F=[np.concatenate([f,f+[0,360,0],f-[0,360,0]]) for f in F]
    cost=np.where(np.abs(F[0]-want0).max(1)<30,0,1e9);back=[]
    for f,g in zip(F,F[1:]):
        c=cost[:,None]+np.minimum(np.abs(f[:,None]-g[None]).max(2),130)**1.5
        back.append(c.argmin(0));cost=c.min(0)
    cost=cost+np.where(np.abs(F[-1]-want).max(1)<30,0,1e9)
    j=int(cost.argmin());path=[j]
    for b in reversed(back):j=int(b[j]);path.append(j)
    path=path[::-1];out=np.array([f[j] for f,j in zip(F,path)]);jump={}
    for i in range(len(out)-1):
        if np.abs(out[i+1]-out[i]).max()>75:
            near=F[i][np.abs(F[i]-out[i+1]).max(1).argmin()]
            if np.abs(near-out[i]).max()>1:jump[i]=near
    return out,jump

def encode(name,d,frames,jumps):
    animators={};off=0
    for key in frames[0]:
        bone,_,ch=key.partition('.');ch=ch or 'rotation'
        vals=np.array([f[key] for f in frames])
        if np.max(abs(vals-(ch=='scale')))<.0001:continue
        tr=animators.setdefault(groups[bone]['uuid'],dict(name=bone,type='bone',keyframes=[]))
        tol=dict(position=.006,scale=.002).get(ch,.025 if bone.startswith(('Foot','Shin','Thigh')) else .13)
        points={};cuts=jumps.get(key,{});edges=[0,*sorted(c for c in cuts if c>0),len(vals)-1]
        if key in jumps:
            post=np.array([cuts.get(i,v) for i,v in enumerate(vals)])
            for i in range(len(vals)-1):
                A,B,C=[Rotation.from_matrix(rot(REST[bone]+v)) for v in (post[i],vals[i+1],(post[i]+vals[i+1])/2)]
                half=A*Rotation.from_rotvec((A.inv()*B).as_rotvec()/2)
                off=max(off,np.degrees((half.inv()*C).magnitude()))
        for a,b in zip(edges,edges[1:]):
            seg=vals[a:b+1].copy()
            if a in cuts:seg[0]=cuts[a]
            for i in ([0] if np.ptp(vals,axis=0).max()<1e-6 else reduce_keys(seg,tol)):
                if i==0 and a in cuts:
                    if a:points[a].append(seg[0])
                    else:points[a]=[seg[0]]
                else:points.setdefault(a+i,[seg[i]])
        for i,vs in sorted(points.items()):
            tr['keyframes'].append(dict(channel=ch,time=round(i/FPS,7),uuid=uid(f'{name}/{key}/{i}'),interpolation='linear',
                data_points=[{a:str(round(float(v),4)) for a,v in zip('xyz',q)} for q in vs]))
    return dict(name=prefix+name,uuid=uid(name),loop='loop' if SETUP.get(name,{}).get('loop') else 'hold',length=d,override=False,snapping=FPS,animators=animators),off

def make(name):
    d,frames,hit,jumps=build(name);c,off=encode(name,d,frames,jumps)
    return c,f"{name} {d:.2f}s hit {hit} keys {sum(len(b['keyframes']) for b in c['animators'].values())} between-frame error {off:.1f} split {({k:list(v) for k,v in jumps.items() if v})}"

def main(names):
    from concurrent.futures import ProcessPoolExecutor
    out=[]
    with ProcessPoolExecutor(8) as pool:
        for c,note in pool.map(make,names):out.append(c);print(note)
    done={c['name'] for c in out}
    model['animations']=[a for a in model['animations'] if a['name'] not in done]+out
    if '--save' in sys.argv:
        temp=path.with_suffix('.tmp');temp.write_text(json.dumps(model,separators=(',',':')));temp.replace(path)
    return out

if __name__=='__main__':main(list(CLIPS))
