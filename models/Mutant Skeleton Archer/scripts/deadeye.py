"""Deadeye Execution: backflip escape, kneeling charge, execution shot, point-blank thrust."""
from kit import *
def knee(phi,z=0,turn=-8):
 """Right knee on the ground, left foot planted ahead. A larger phi sits back and lower;
 the hip swings about the planted knee."""
 a=O['Shin_R']-O['Thigh_R']
 d=mat([30,0,0])@a-mat([phi,0,0])@a
 return shift('Pelvis',0,-13.6+d[1],d[2]+z)|{'Pelvis':(0,0,0),'Thigh_R':(phi,0,0),'Shin_R':-85-phi,'Foot_R':-53,'#L':(-2.6,0,-10,0,8,0)}
def kneeling(p,phi):return {k:v for k,v in p.items() if k!='#R'}|knee(phi)
start=hold(kneeling(aim|torso(-3,4,-2)|right(38,18,3,14,-4)|face(12,7,2),30),2,.52)
draw=hold(kneeling(aim|torso(-12,3,-1)|right(46,20,2,16,-4)|face(10,8,2),34),1,.8)
lock=hold(kneeling(aim|torso(-26,2,-2)|right(60,22,0,18,-4)|face(9,17,0)|dict(Shoulder_R=(5,0,2),QuiverMount=(-3,0,0)),41),0,.97)
def tense(k,q):
 """Tension builds: sink, swell, draw the limbs, tremble harder."""
 return plus(mix(draw,lock,k),torso(1.2*q,.9*q,.5*q),ribs(3.2*k),dict(Hand_R=1.1*q,Mandible=-9*k,Skull=(.6*q,-.8*q,0)))|string(0,13*k)|size('Eyes',1+.4*k)
full=lock|ribs(3.2)|string(0,13)|size('Eyes',1.4)|dict(Mandible=-18)
act('deadeye_aim',2,(0,start),(.3,plus(start,torso(5,-4),body(-.5))),(.62,draw,'io'),(.85,tense(.35,.4)),(1,tense(.45,-.5)),(1.14,tense(.58,.7)),(1.27,tense(.7,-.9)),(1.39,tense(.8,1)),(1.5,tense(.88,-1.2)),(1.6,tense(.95,1.3)),(1.69,tense(1,-1.4)),(1.77,tense(1,1.4)),(1.86,full),(2,full),mode='hold')
def rocked(k,phi,s):return {k_:v for k_,v in recoil(lock,k,0).items() if k_ not in ('@Pelvis','Pelvis')}|knee(phi)|string(s)|ammo(False)
# Toes tucked under, knee just off the floor: the way in and out of the kneel.
TUCK={'#R':(1,2.6,9,60,-8,0)}
rise=low(8.4,0,-1.6,(-9,-10,2),SPLIT)|torso(-28,12,2)|right(32,34,12,2)|left(20,44,-26)|face(22,16,-4)|ammo(False)|string(1)
act('deadeye_fire',.65,(0,full),(.03,lock|string(.2)|ammo(True,1.2)|ribs(2)),(.05,lock|string(.88)|ammo(False),'lin'),(.09,rocked(2.1,60,1.1),'out'),(.15,rocked(2.3,64,.94),'out'),(.24,rocked(1.2,52,1)),(.36,plus(kneeling(start,34),torso(-15),body(-2.2))|ammo(False)|string(1)|face(22,10,0),'io'),(.43,{k:v for k,v in plus(kneeling(start,34),torso(-20),body(-2)).items() if k not in ('Thigh_R','Shin_R','Foot_R')}|TUCK|ammo(False)|string(1)|face(22,12,-2)),(.53,rise,'in'),(.65,empty,'snap'),mode='hold')
prep=low(9.4,0,1.8,(-9,-8,0),SPLIT)|torso(-31,12,0)|right(24,50,16,0)|left(-34,40,-34)|face(18,18,-4)
TOE={'#L':(-1.8,0,-5.2,40,7,0),'#R':(2,0,5.2,40,-17,0)}
push=low(3.2,0,1,(12,-6,0),TOE)|torso(24,6,-3)|right(70,10,26,-4)|left(74,16,-54)|face(30,6,0)
flip=align(aim|body(0,0,0,(12,-6,0))|torso(12,16,-4)|right(46,14,10,-5)|left(20,44,-62)|limbs(L=(70,-108,6),R=(56,-96,2))|face(22,-12,-8)|dict(QuiverMount=8))
fallin=align(aim|body(0,0,0,(-4,-6,0))|torso(-8,14,0)|right(48,14,6,-5)|left(30,40,-56)|limbs(L=(56,-42,-6),R=(16,-66,-16))|face(16,-4,-8)|dict(QuiverMount=-5))
land=low(10.4,0,1.4,(-10,-8,0),{'#L':(-2.6,0,-10,0,8,0),'#R':(1.6,0,7,30,-10,0)})|torso(-34,8,0)|right(56,26,7,-5)|left(-20,40,-46)|face(26,24,-3)
act('deadeye_escape',1.1,(0,ready),(.15,prep,'out'),(.19,plus(prep,body(.5),torso(-3))),(.26,push,'in'),(.45,flip,'out'),(.56,plus(flip,torso(-5))),(.7,fallin),(.8,land,'in'),(.86,plus(land,body(1),torso(-5)),'out'),(.93,plus(land,body(1.2,0,.6),torso(2))|TUCK),(1.02,plus(kneeling(start,34),torso(-9),body(-2))|face(17,8,-2),'io'),(1.1,start),mode='hold')
wind=low(7,.8,4,(3,-22,2),SPLIT)|torso(10,-16,4)|right(-6,78,26,16,-7)|left(60,40,-20)|face(24,2,32)
THRUST={'#L':(-1.6,0,-13,0,5,0),'#R':(2.4,0,7,36,-14,0)}
jab=align(aim|low(7.6,0,-6.6,(-8,4,0),THRUST)|torso(-24,20,-2)|right(96,-10,3,3,-5)|left(-34,24,-50)|face(34,26,-16)|dict(Shoulder_R=(7,0,2)))
hit=recoil(jab,2,1.5)
act('deadeye_point',.9,(0,ready),(.17,wind,'out'),(.22,plus(wind,body(.5),torso(2,-3))),(.33,jab,'in'),(.345,jab|string(.5)|ammo(True,5)),(.35,jab|string(.88)|ammo(False),'lin'),(.39,hit|string(1.1)|ammo(False),'out'),(.46,plus(hit,torso(3,-3),body(.6,0,.8))|string(.95)|ammo(False),'out'),(.68,rise|low(7,0,.4,(-6,-9,0),SPLIT),'io'),(.9,empty,'snap'),mode='hold')
for n,p in [('fire',lock),('point',jab)]:print(n,'rail (right, up, forward)',(muzzle(p)*[1,1,-1]).round(3).tolist(),'barrel',barrel(solve(p)).round(4),'elbow',round(A(p,'Forearm_L')[0],1))
save(59)
