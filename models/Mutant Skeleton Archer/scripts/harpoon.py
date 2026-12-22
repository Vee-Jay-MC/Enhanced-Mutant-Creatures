"""Harpoon Chain: shot, tug-of-war reel, overhead yank into slam, wall zip."""
from kit import *
heavy=size('Bolt',1.6,1,1.4)
fire=hold(low(7,0,1,(-3,-10,0),BRACED)|torso(-10,6,0)|right(46,14,1,16,-2)|face(18,7,2)|dict(Shoulder_R=(5,0,2)),1,.82)|ammo(False)
lift=ready|low(3.2,0,1.2,(3,-15,0),SPLIT)|torso(10,-8,4)|right(17,34,14,12)|left(112,78,-20,-18)|face(24,8,18)|heavy
seat=hold(low(8.2,0,.4,(-5,-9,0),BRACED)|torso(-22,2,0)|right(34,34,3,24,2)|face(14,-8,6),4,.94,rise=-14)|heavy
def haul(t):
 """Lean out against the line, then heave it back past the hip (peak at 0.25 s)."""
 f=(1-cos(t))/2;f=f**.8;a=sin(t)
 p=low(6.6+1.9*f,.9*a,-.6+5.8*f,(-3+7*f,-8-10*f,1.6*a),BRACED)|torso(-9+37*f,8-22*f,-4*a)|right(48-24*f,18+34*f,3+2*a,18,0)
 p|=face(16+20*f,4-12*f,2+16*f,-5*a)|string(1)|ammo(False)|dict(QuiverMount=(-6*a,0,3*cos(t)),Shoulder_R=(-2,0,3))
 return hold(p,-1+7*f,.82+.18*f,rise=10*f,elbow=34+36*f)
base=haul(0)
kick=plus(recoil(fire,1.7),body(.6,0,.6))|string(1.1)
act('harpoon_shot',1,(0,ready),(.17,lift,'out'),(.33,seat,'in'),(.38,plus(seat,body(.8),torso(-4))|dict(Latch=-13),'out'),(.56,plus(fire,torso(2),body(0,0,.6))|heavy,'io'),(.64,fire|heavy),(.65,fire|string(.6)),(.69,kick,'out'),(.74,plus(recoil(fire,1.3),torso(-2))|string(.94)),(.87,plus(mix(fire,base,.7),torso(-4),body(1))|string(1)),(1,base),mode='hold')
wave('harpoon_reel',.5,haul,16)
def arm(p,*a,**k):return p|right(*a,**k)
high=base|low(4.6,0,1.6,(9,-10,0),BRACED|{'#L':(-2.6,0,-7,24,8,0)})|torso(27,4,4)|right(80,14,8,-6,2)|left(122,34,-18,-14)|face(42,10,-4)|ribs(2.5)|dict(Crossbow=0,Shoulder_L=(0,0,0),Shoulder_R=(4,0,4))
slam=base|low(10,0,-3,(-12,-6,0),BRACED)|torso(-42,-4,4)|right(66,16,7,4,8)|left(44,30,0,-18)|face(36,18,4)|dict(Crossbow=0,QuiverMount=9)|{'@Shoulder_L':(0,0,0)}
act('harpoon_yank',.8,(0,base),(.12,plus(haul(pi),body(1.6),torso(-3)),'io'),(.32,high,'snap'),(.4,plus(high,torso(4),body(-.3),dict(UpperArm_R=4,UpperArm_L=6))),(.55,slam,'in'),(.59,plus(slam,body(1,0,-.4),torso(-3)),'out'),(.65,plus(slam,body(-2.4),torso(12)),'out'),(.71,plus(slam,body(-2.2),torso(8))),(.8,empty),mode='hold')
fly=base|body(0,0,-4,(-20,-8,4))|torso(-28,4,6)|right(104,10,4,-6,2)|left(-48,26,-52)|face(38,34,0)|limbs(L=((-28,0,-5),-34,-30),R=((26,0,4),-88,-20))|dict(Crossbow=0,QuiverMount=-12)|{'@Shoulder_L':(0,0,0)}
act('harpoon_zip',.9,(0,base),(.12,plus(haul(pi),body(2),torso(-4)),'io'),(.17,plus(mix(grounded(solve(haul(pi))),grounded(fly),.45),body(-5))|limbs(L=(38,-92,-4),R=(48,-104,0)),'in'),(.27,fly,'snap'),(.48,plus(fly,torso(-5,4,-4),dict(UpperArm_R=6,UpperArm_L=(-12,0,-8),Thigh_L=-6,Thigh_R=8,Shin_L=-8))),(.65,plus(fly,torso(26),body(-1,0,3,(14,0,0)))|limbs(L=(44,-40,-4),R=(34,-54,-6))|left(20,34,-50)),(.75,slam|low(9.4,0,0,(-9,-6,0),BRACED),'in'),(.8,plus(slam|low(9.4,0,0,(-9,-6,0),BRACED),body(.7),torso(-2)),'out'),(.9,empty),mode='hold')
rail=lambda p:(muzzle(p)*[1,1,-1]).round(2).tolist()
for n,p in dict(fire=fire,reel=base,reel1=haul(pi/2),reel2=haul(pi),reel3=haul(3*pi/2),slam=slam,zip=fly).items():print(n,'rail (right, up, forward)',rail(p),'elbow',round(A(p,'Forearm_L')[0],1))
save(49)
