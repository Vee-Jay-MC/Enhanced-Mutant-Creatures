"""46 base clips. Run first, then storm, harpoon, moving and deadeye with `save`."""
from kit import *

# --- locomotion: hips lead, shoulders counter, feet planted in world space
def gait(name,length,stride,lift,lean,drop,bob,hip,twist,swing,lateral=0,turn=0,knee=0):
 fast=name=='run'
 def pose(phase):
  u=phase/(2*pi);sn=sin(phase);cs=cos(phase)
  side=0 if lateral else 1
  p=body(drop+bob*cos(2*phase-.55),(1.5 if lateral else 1.15)*sn,(.9 if fast else .55)*sin(2*phase),
   (lean*.22+1.6*cos(2*phase),hip*cs*side-turn*.35*cs,(5.5 if fast else 4.2)*sn+(lateral*-.5)))
  p|=torso(lean+2.6*cos(2*phase-.3),-(twist+hip)*cs*side+turn*.7*sin(phase+.5)+(lateral*1.2),-4.5*sn-lateral*.6)
  p|=face(8+4*cos(2*phase-.8),-lean*.85,twist*.45*cs*side+turn*.6,2.5*sn)
  p|=right(-swing*.4*cs*side+abs(lean)*.95+8,14+8*sn+(8 if fast else 0),11+3*sn,0,4*cs)
  p|=left(swing*cs*side+6,(44 if fast else 20)+18*cs*side,-11-5*sn-abs(lateral)*2,-6*cs)
  p|={'QuiverMount':(4.5*sin(phase*2-.6),0,3.5*cs),'Shoulder_L':(3*cs,3*sn,0),'Shoulder_R':(-3*cs,-3*sn,0)}
  for s,off,d in [('R',0,1),('L',.5,-1)]:
   v=(u+off)%1;support=v<.5;r=(v%.5)*2
   along=1-2*r if support else -cos(pi*r)
   heel=26*max(0,(r-.6)/.4)**1.5 if support else 26*(1-r)**2-14*sin(pi*r)*r
   if stride<0:heel=0 if support else 16*sin(pi*r)
   if lateral or turn:heel*=.35
   height=0 if support else lift*sin(pi*r)**1.25
   dz=-stride*along+turn*d*along*.3-(knee*sin(pi*r) if not support else 0)
   p['#'+s]=(lateral*along+(.5*d if fast else 0),height,dz,heel if stride<0 or not (r==0 and support) else 0,-turn*along*d*1.2,-heel*.35*sin(pi*r) if not support else 0)
  return p
 wave(name,length,pose)
gait('walk',1.2,6.6,4.8,-8,2.7,1.0,8,13,32,knee=1.5)
gait('run',.8,9.6,8.2,-23,4,1.45,10,17,54,knee=4)
gait('walk_backward',1.35,-5.8,4.2,5,2.9,.95,-7,-12,-26)
for sign,direction in [(1,'right'),(-1,'left')]:
 gait('strafe_'+direction,1,0,4.2,-10,3,1.0,0,0,0,sign*4.4)
 gait('turn_'+direction,.9,0,3.8,-5,2.4,.85,0,0,0,0,sign*15)
def idle(t):
 a=sin(t);b=sin(t-.72)
 return low(1.15-.85*a,1.5*b,.25*a,(1.2*a,2.5*b,-2.6*b))|torso(4.6*a-1.5,3.5*b,3.4*b)|face(5-3*b,-2.6*a,5*sin(t-1.1),-2*a)|right(4*b+5,7+4.5*a,5+2.6*a,0,-3*b)|left(-4*a+3,10+5*b,-6-3*a)|{'QuiverMount':(2.2*a,0,2*b),'Shoulder_L':(1.5*a,0,-2.6*a),'Shoulder_R':(1.5*a,0,2.6*a)}|ribs(1.15*a)
wave('idle',4,idle)

def breathe(base,t,k):
 a,b=sin(t),sin(t-.7)
 z=1-cos(t)
 return plus(base,body(.75*k*z,.7*k*a,.3*k*(b+sin(.7)),(-1.2*k*z,2*k*a,-1.8*k*a)),torso(4.4*k*a,2.6*k*b*0+2*k*a,1.2*k*a),ribs(1.1*k*a),
  dict(Skull=(-3*k*a,2*k*a,0),UpperArm_R=(3.6*k*a,0,1.4*k*a),Armor_R=(-2.2*k*a,0,-.7*k*a),Forearm_R=3*k*z*.5,UpperArm_L=(-3.4*k*a,0,-2.6*k*a),Armor_L=(2*k*a,0,1.1*k*a),Forearm_L=5*k*a,Mandible=-3.5*k*a,QuiverMount=(-2.8*k*a,0,2*k*a)))
wave('combat_idle',2.5,lambda t:breathe(ready,t,1))
wave('aim_hold',1,lambda t:align(breathe(aim,t,.3)) if sin(t) else aim)
track={n:(f'-math.clamp(query.target_x_rotation, -42, 42) * {f}',f'-math.clamp(query.target_y_rotation, -65, 65) * {f}',0) for n,f in [('Skull',.58),('Neck',.25),('Chest',.17)]}
library['look_at_target']=(1,'loop',{k:[(0,v),(1,v)] for k,v in track.items()})

# --- expressive full-body poses
def howl(f,feet=WIDE):
 return low((3.6 if feet is SPLIT else 1.6)*f,0,1.2*f,(8*f,0,2*f),feet)|torso(26*f,0,3*f)|face(46*f,20*f,0,-6*f)|left(18*f,30*f,-84*f,0,-12*f)|right(80*f,14*f,52*f,-34*f,4*f)|grip(-.3*f)|ribs(4.2*f)|size('Eyes',1+.18*f)|dict(Shoulder_R=(0,0,9*f),Shoulder_L=(0,0,-9*f),QuiverMount=(-6*f,0,0))
def bellow(f,feet=WIDE,side=1):
 """A shudder within the roar."""
 return plus(howl(f,feet),torso(-4,7*side,3*side),dict(Skull=(3,9*side,4*side),UpperArm_R=(5*side,0,3),UpperArm_L=(-5*side,0,-3)),body(.6,.9*side,0,(-1,3*side,-2*side)))
act('aggro',1.2,(0,{}),(.24,crouch(WIDE,8.5),'io'),(.42,howl(1),'snap'),(.55,bellow(.97)),(.68,bellow(.97,side=-1)),(.8,howl(.85)),(.98,ready|body(6,0,.4,(-6,-9,0))|torso(-22,16,1)|face(24,12,-6),'in'),(1.2,ready,'snap'),mode='hold')
act('aim',.7,(0,ready),(.16,plus(ready,body(1.2,0,1.2,(2,-4,0)),torso(5,-6,0))|right(8,34,14)|face(5,3,-14)),(.42,plus(aim,torso(-3,3),dict(UpperArm_R=5)),'snap'),(.55,plus(aim,torso(1,0))),(.7,aim),mode='hold')

# --- ranged attacks
act('shoot',.4,(0,aim),*release(aim,.1,1.15,settle=.13),(.31,plus(mix(aim,ready,.55),torso(-3))|string(1)|ammo(False)),(.4,empty),mode='hold')
act('reload',1.8,(0,empty),(.25,mix(ready,fetching,.54)|SPLIT|ammo(False)|string(1)),(.49,fetch(fetching,.08,2,(-12,0,14))),(.68,fetch(pulled,1,12,(-20,0,23))),(.86,fetch(handoff,1,0,(-40,0,34))),(.879,fetch(handoff,1,0,(-40,0,34))),(.88,seat(handoff,0)),(1.12,seat(plus(load,body(1.2,0,0,(-3,0,0)),torso(-5)),.58)),(1.31,seat(load,1),'in'),(1.36,plus(load,body(1.3,0,-.3),torso(-5))|grip(.4)|dict(Latch=-5),'out'),(1.5,plus(load,torso(5),body(-.8))|grip(.01)),(1.8,ready),mode='hold')
def burst(n,d,shots,base,k,rise,last):
 frames=[(0,ready),(rise*.42,plus(mix(ready,base,.25),body(2.2,0,1.6,(3,-5,0)),torso(6,-8)),'io'),(rise,plus(base,torso(-2,2),dict(UpperArm_R=4)),'snap'),(round(shots[0]-.09,3),base)]
 for i,t in enumerate(shots):
  # Each kick lands harder and twists the body to alternate sides.
  j=k*(1+.12*i);side=1 if i%2 else -1
  hit=release(base,t,j)
  hit[3]=(hit[3][0],plus(hit[3][1],body(0,.8*side,0,(0,0,2.5*side))),'out')
  frames+=hit
  if i<len(shots)-1:
   u=shots[i+1]
   frames+=[(round(t+.17,4),plus(base,torso(-2))|string(.5)|ammo(False)),(round(t+.21,4),base|string(0)|ammo(True),'io')]
 frames+=[(round(min(d-.12,shots[-1]+.24),4),plus(last,torso(-4),body(1))|string(1)|ammo(False)),(d,empty)]
 act(n,d,*frames,mode='hold')
burst('multi_shot',1.5,[.54,.85,1.16],aim,1.1,.34,mix(aim,ready,.8)|SPLIT)
sky=low(6.2,0,2,(9,-9,0),BRACED)|torso(17,10,-4)|right(88,10,13,0,-4)|face(16,24,0)|left(42,34,-46)|grip(.4)|dict(Shoulder_R=(6,0,0),Armor_R=(-64,0,-8))
sky=align(sky,80)
burst('arrow_rain',3,[1.14,1.48,1.82,2.16,2.5],sky,.72,.72,mix(sky,ready,.7)|SPLIT)
# Sink back over the rear leg and haul the limbs far past their normal draw.
coil=align(low(8.2,.8,3.6,(5,-21,2),BRACED)|torso(9,-3,-4)|right(38,40,9,12,-3)|left(26,66,-26,-22,6)|grip(.9)|face(24,-3,16)|dict(Shoulder_R=(4,0,6),Shoulder_L=(3,0,-3),QuiverMount=6))|string(0,11)|size('Eyes',1.3)|ribs(2)
def strain(k):return plus(coil,torso(1.6*k,1.4*k,k),body(.35*k,.35*k,0),dict(Hand_R=1.6*k,UpperArm_L=(2*k,0,k),Skull=(k,2*k,0)))
drive=align(low(5.6,0,-1.6,(-3,-6,0),BRACED)|torso(-10,20,0)|right(50,9,4,0,-3)|left(30,36,-22,-16,6)|grip(.6)|face(26,8,-13)|dict(Shoulder_R=(6,0,3),Shoulder_L=(3,0,-3)))
ev=release(drive,1.97,2)
act('charged_shot',2.5,(0,ready),(.36,plus(aim,body(-.5))|BRACED|string(0),'io'),(1.05,coil,'io'),(1.2,strain(1)),(1.32,strain(-.8)),(1.43,strain(1.2)),(1.53,strain(-1.1)),(1.62,strain(1.5)),(1.7,strain(-1.4)),(1.77,strain(1.7)),(1.84,strain(-1.2)|string(0,14)),(1.9,plus(coil,body(.8,0,.8),torso(3))|string(0,14)),
 (1.96,drive|string(.35)|ammo(True,3),'in'),*ev[2:5],(2.14,plus(recoil(drive,1.15),body(1.6,0,1.5))|string(1)|ammo(False)),(2.29,plus(mix(drive,ready,.7),torso(-6),body(1.8))|SPLIT|string(1)|ammo(False)),(2.5,empty),mode='hold')
act('crossbow_string',.65,(0,{}),(.055,string(1.1),'in'),(.1,string(.88)),(.145,string(1.06)),(.19,string(.97)),(.235,string(1)),(.33,string(1)),(.6,string(0),'io'),(.65,{}))

# --- melee: coil over the back foot, step through the hit, overshoot, recover
wind=low(6.5,.4,3.4,(2,14,2),SPLIT)|torso(4,30,7)|left(-34,88,-34,-14)|right(30,26,16)|grip(1)|face(18,2,-36)
LUNGE={'#L':(-1.4,0,-13,0,5,0),'#R':(2.4,0,6.8,34,-14,0)}
punch=low(7.4,-.6,-6,(-7,-20,-2),LUNGE)|torso(-20,-23,-5)|left(112,-2,4,8,4)|right(12,60,34)|grip(1)|face(32,20,32)|shift('Shoulder_L',0,0,-2)
act('melee_punch',.7,(0,ready),(.18,wind,'out'),(.225,plus(wind,body(.5,0,.4),torso(1,3))),(.31,punch,'in'),(.36,plus(punch,body(1,0,-1.2,(-2,-7,0)),torso(-4,-11,-2),dict(UpperArm_L=(4,-9,6))),'out'),(.45,plus(punch,body(.2,0,.2),torso(1,2))),(.7,ready))
swing=low(6.6,-.4,3,(3,16,-2),SPLIT)|torso(6,30,5)|right(-14,48,42,20)|face(16,3,-34)|left(34,44,-26)|grip(.8)
STEP={'#L':(-2.6,0,-7,14,10,0),'#R':(1.2,0,-9,0,-6,0)}
bash=low(7,.6,-6,(-6,-20,3),{'#L':(-2.6,0,3.4,32,10,0),'#R':(1.4,0,-12.4,0,-6,0)})|torso(-19,-24,-6)|right(76,-6,8,22,-9)|left(-34,34,-38)|grip(.6)|face(30,14,28)|dict(Twist_R=(0,46,0))
act('crossbow_bash',.9,(0,ready),(.25,swing,'out'),(.33,plus(swing,body(.7,0,.5),torso(1,5))),(.45,bash,'in'),(.51,plus(bash,body(1,0,-.9,(-2,-7,0)),torso(-6,-13,-3),dict(UpperArm_R=(-8,-12,-10))),'out'),(.62,plus(bash,torso(0,-4))),(.9,ready))
HOP={'#R':(1,0,1.6,0,-20,0)}
def kicking(p):return {k:v for k,v in p.items() if k!='#L'}
prep=kicking(low(4.4,1.8,1.4,(-4,8,-3),HOP)|torso(-14,12,4)|limbs(L=((82,0,-6),-118,18))|left(34,62,-26)|right(20,40,18)|face(18,14,-8))
kick=kicking(low(2.6,1.2,-2.6,(15,-17,-4),HOP|{'#R':(1,0,1.6,14,-20,0)})|torso(27,6,7)|limbs(L=((76,0,-3),-7,-6))|left(-44,34,-60)|right(8,22,58)|grip(-.1)|face(38,-26,8)|dict(QuiverMount=-8))
act('kick',.8,(0,ready),(.2,prep,'out'),(.26,plus(prep,torso(-3),body(.6))),(.36,kick,'in'),(.41,plus(kick,body(0,0,-1.2,(3,-4,0)),torso(4),dict(UpperArm_L=(-8,0,-8),UpperArm_R=(-4,0,8),Mandible=-6)),'out'),(.5,plus(mix(kick,prep,.45),torso(-2))),(.63,plus(ready,body(2.4,0,-1.2,(-4,0,0)),torso(-10)),'io'),(.8,ready))

# --- reactions
act('hurt',.35,(0,{}),(.05,hurt,'out'),(.11,plus(hurt,torso(4,-4,2),dict(Skull=(5,5,-5))),'out'),(.23,low(2.2,-.4,-.6,(-4,3,-1))|torso(-11,8,-3)|face(12,-8,-6)|left(12,20,-10)|right(10,8,6),'io'),(.35,{}))
REEL={'#L':(-1.8,0,2.6,0,9,0),'#R':(2,0,10,16,-22,0)}
act('stagger',1.5,(0,ready),(.09,hurtS,'out'),(.2,plus(hurtS,torso(7,-8,4),body(.8,.5,1.4,(3,-3,2)),dict(Skull=(6,6,-8))),'out'),(.45,hurt|low(6.5,1.6,6.4,(7,-15,7),REEL)|torso(23,-14,19)|left(-36,28,-58)|right(-6,24,44)),(.74,plus(stunned,body(1.6,-1.4,.6,(-4,0,-9)),torso(-9,8,-10),dict(Skull=(-6,8,-16))),'io'),(1.02,plus(stunned,torso(3,-7,4),dict(Skull=(0,-9,6)),body(-.6,.6))),(1.27,plus(stunned,torso(-4,3,-4),body(.7,-.4))),(1.5,stunned),mode='hold')
act('recover',.8,(0,stunned),(.22,plus(stunned,body(1.6),torso(-7))|left(36,30,-24)|face(10,-8,6),'io'),(.42,plus(ready,torso(17,-4),body(-1.3,0,.6,(6,0,0)))|face(26,14,2)|left(-12,40,-40)|right(8,22,30),'snap'),(.58,plus(ready,torso(-4),body(1))),(.8,ready))
def falling(t):
 a,b=sin(t),cos(t)
 return plus(fall,torso(4.5*a,7*b,4*a),body(.5*a,0,0,(2*a,3*b,4*b)),dict(Mandible=5*a,QuiverMount=(6*a,0,3*b),UpperArm_L=(15*b,0,-9*a),Forearm_L=9*a,UpperArm_R=(-9*b,0,9*a),Forearm_R=7*b,Thigh_L=(11*a,0,0),Shin_L=-10+9*b,Thigh_R=(-11*a,0,0),Shin_R=-10-9*b,Foot_L=5*b,Foot_R=-5*b,Skull=(4*b,-5*a,0)))
launch=low(-.4,0,.2,(4,0,0),{'#L':(0,0,0,38,0,0),'#R':(0,0,0,38,0,0)})|torso(15)|right(46,8,38)|left(38,10,-60)|face(18,16)
act('jump',.6,(0,{}),(.17,crouch(),'io'),(.21,crouch(h=9.6)),(.31,launch,'in'),(.41,plus(air,torso(4)),'out'),(.6,falling(0),'io'),mode='hold')
wave('fall',.85,falling)
act('land',.58,(0,falling(0)),(.085,crouch(h=7)|dict(QuiverMount=9),'in'),(.15,plus(crouch(h=10.4),torso(-6))|left(-34,30,-44),'out'),(.24,crouch(h=9.2)),(.44,low(.2,0,0,(2,0,0))|torso(6)|face(5,7),'io'),(.58,{}))
TOES={'#L':(-1.8,0,-5.2,40,7,0),'#R':(2,0,5.2,40,-17,0)}
def tuck(t,arch,jaw):return body(0,0,0,(8,0,0))|torso(arch,-6,0)|right(48,34,26)|left(24,52,-46)|limbs(L=(t,-112,8),R=(t-13,-100,4))|face(jaw,12,-6)|dict(QuiverMount=8)
act('leap_backward',1.05,(0,ready),(.15,crouch(SPLIT,9.8),'out'),(.185,plus(crouch(SPLIT,9.8),body(.5),torso(-3))),(.25,low(1,0,2,(11,-6,0),TOES)|torso(23)|right(66,12,34)|left(58,14,-58)|face(28,8),'in'),(.42,tuck(72,-16,20),'out'),(.56,tuck(64,-8,14)),(.72,fall|torso(12)|right(36,16,44)|limbs(L=(38,-30,-6),R=(14,-22,-12))|face(24,-8)),(.8,crouch(SPLIT,7.4)|dict(QuiverMount=10),'in'),(.86,plus(crouch(SPLIT,10.2),torso(-7),body(0,0,1.4))|left(-34,32,-44),'out'),(1.05,ready,'io'))
act('knockback',.75,(0,{}),(.07,hurt,'out'),(.22,fall|body(0,0,0,(14,0,4))|torso(28,-8,4)|face(30,10)|left(58,20,-52)|right(62,18,40)|limbs(L=(56,-40,-6),R=(44,-58,-4)),'out'),(.4,crouch(WIDE,8),'in'),(.47,plus(crouch(WIDE,10),torso(-6)),'out'),(.75,{},'io'))
def swim(t):
 a,b=sin(t),cos(t)
 return body(0,0,0,(-9,6*a,7*b))|torso(-42,12*a,9*b)|face(9,33,-9*a)|right(70+15*a,12,22)|left(66+52*b,30-26*a,-38-24*a)|limbs(L=(-10+27*a,-30-22*b,-18),R=(-10-27*a,-30+22*b,-18))|dict(QuiverMount=5*a)
wave('swim',1.55,swim)

# --- displays
act('roar',1.85,(0,{}),(.3,crouch(WIDE,9.5),'io'),(.37,plus(crouch(WIDE,10.2),torso(-3))),(.52,howl(1),'snap'),(.66,bellow(1)),(.8,bellow(1,side=-1)),(.94,bellow(1.02)),(1.08,bellow(1,side=-1)),(1.24,howl(.95)),(1.5,plus(howl(.35),torso(-14),body(1.6))),(1.85,{},'io'))
act('enrage',2.25,(0,ready),(.32,crouch(SPLIT,8)|grip(1),'io'),(.42,plus(crouch(SPLIT,8.6),torso(-2,7,3))|grip(1)),(.51,plus(crouch(SPLIT,9.3),torso(-3,-7,-3))|grip(1)),(.6,plus(crouch(SPLIT,10),torso(-6))|grip(1)),(.76,howl(1.06)|size('Eyes',1.4),'snap'),(.91,bellow(1.05)|size('Eyes',1.4)),(1.06,bellow(1.05,side=-1)|size('Eyes',1.35)),(1.21,bellow(1.03)|size('Eyes',1.35)),(1.42,howl(.9)),(1.7,plus(ready,body(4,0,-1,(-6,0,0)),torso(-20))|face(30,14,-4)|left(-16,58,-40)|right(46,50,26)|grip(1),'in'),(1.9,plus(ready,body(2.4),torso(-9))|face(18,10,-4)|grip(.8)),(2.25,ready))
act('victory',2.6,(0,ready),(.3,plus(ready,body(3.4,0,.8,(-5,0,0)),torso(-14))|face(8,-6,-2)|right(34,40,22),'io'),(.62,howl(.9,SPLIT)|right(118,8,30),'snap'),(.9,plus(howl(.7,SPLIT),body(2),torso(-8))|right(96,30,34)),(1.18,howl(1,SPLIT)|right(128,4,34),'snap'),(1.4,bellow(.95,SPLIT)|right(122,8,36)),(1.62,bellow(.95,SPLIT,-1)|right(128,4,32)),(2.03,plus(ready,torso(9,6))|right(37,18,20)|face(14,4,-20)),(2.6,{},'io'))
act('idle_look_around',4.8,(0,{}),(.66,low(1.2,1.5,0,(0,7,-3))|face(6,-7,34,6)|torso(-3,15,3)|left(8,14,-8)),(1.62,low(1.5,1.6,0,(0,8,-3))|face(3,-2,33,9)|torso(-2,16,3)|left(6,18,-8)),(2.19,low(.4)|face(8,6,1)|torso(3)),(2.68,low(1.3,-1.5,0,(0,-7,3))|face(5,9,-39,-7)|torso(0,-15,-3)|right(8,14,8)),(3.55,low(1.5,-1.6,0,(0,-8,3))|face(9,-7,-31,-3)|torso(-3,-14,-3)|right(12,16,8)),(4.8,{}))
rest=grounded(load)|low(2.6,.8,.6,(-2,-6,-2))
act('idle_adjust_crossbow',2.7,(0,{}),(.45,low(1.6,.8,.3,(0,-4,-2))|torso(-5,-6)|right(20,24,6,17)|face(5,-22,15)|left(12,24,-10)),(.97,rest|grip(.21)),(1.22,plus(rest,torso(-3),body(.5))|grip(.8)|dict(Hand_L=16,Latch=-8)),(1.53,plus(rest,torso(1))|grip(.16)),(1.87,rest|face(3,-14,9,-14)),(2.7,{}))
act('idle_bone_crack',2.3,(0,{}),(.44,low(1.4,.9,0,(0,5,-3))|torso(-9,18,5)|face(10,-12,-8,20)|left(-8,22,-18)),(.55,low(1,1.1,0,(2,7,-4))|torso(4,24,9)|face(24,4,3,34)|left(-20,30,-30)|ribs(2),'snap'),(.98,low(.6)|face(6,-8)|torso(-3)),(1.36,low(1.4,-.9,0,(0,-5,3))|torso(-6,-17,-6)|face(12,-9,8,-18)|right(-6,16,16)),(1.46,low(1,-1.1,0,(2,-7,4))|torso(6,-22,-9)|face(26,5,-3,-32)|right(-14,24,26)|ribs(2),'snap'),(1.82,low(.8)|face(6,12)|torso(4)),(2.3,{}))
act('spawn',3,(0,crouch()|shift('Root',0,-64,0)),(.42,crouch()|shift('Root',0,-51,0)),(1.1,plus(crouch(),torso(4,14,5))|shift('Root',0,-23,0)|left(72,34,-20)),(1.68,crouch(h=9.6)),(1.85,crouch(h=10.2)),(2.1,plus(howl(.62,NEUTRAL),torso(3)),'snap'),(2.3,bellow(.6,NEUTRAL)),(2.62,low(1.4,0,.3,(-3,0,0))|torso(-9)|face(8,4,13)|left(6,18,-10)|right(9,12,9)),(3,{}))

# --- two terminal variants. Fold the body onto the knees before the forward fall.
from floor import floor
legsDown=body(13.6,0,-3)|dict(Thigh_R=31,Thigh_L=29,Shin_R=-115,Shin_L=-114,Foot_R=-52,Foot_L=-53)
kneel=legsDown|torso(-15,7,-4)|face(23,-9,1)|right(21,13,18)|left(24,3,-18)
dead=legsDown|torso(-90,3,-4)|face(16,7,21,-12)|right(12,-36,53)|left(14,-15,-52)|size('Eyes',0)|dict(Armor_R=(0,0,-20),Armor_L=(0,0,21))
down=dead|torso(-85,3,-4)|face(14,4,22,-9)
weapon={'Stock','Prod_L','Prod_R','Latch','Cord_L','Cord_R','Bolt'}
def norm(p):return {k:np.array(V(v),float) for k,v in p.items()}
def ground(p,ignore=()):
 p=solve(p)
 y=min(v for b,v in floor(norm(p)).items() if b not in ignore)
 return p|shift('Root',0,-y,0)
# Bake a world-space weapon drop into local transforms under Hand_R.
start=ground(kneel)
ori=Rotation.from_matrix(fk(start,'Crossbow')[0])
hand=point(start,'Crossbow')
def drop(p,a):
 p=ground(p,weapon)
 end=Rotation.from_euler('xyz',[90,27,0],degrees=True)
 world=Rotation.from_rotvec(a*(end*ori.inv()).as_rotvec())*ori
 b='Crossbow'
 p[b]=euler(fk(p,'Hand_R')[0].T@world.as_matrix())-REST[b]
 target=hand*(1-a)+np.array([29,1,-8])*a
 place(p,b,target)
 y=min(v for b,v in floor(norm(p)).items() if b in weapon)
 target[1]+=max(-y,0) if a<1 else -y+.03
 place(p,b,target)
 return p
stun0=stunned|NEUTRAL|body(7,2,1.2,(-7,0,5))
collapse=[(0,{},'io'),(.11,hurt,'out'),(.24,plus(hurt,torso(7,-6,5),body(1.4,.6,1)),'io'),(.48,stun0,'io'),(.83,kneel,'in'),(1.07,plus(kneel,torso(9,-4,3))|face(34,6,8),'io'),(1.46,dead,'in'),(1.58,down,'out'),(1.7,dead,'in'),(1.82,dead,'io'),(2.5,dead,'io')]
frames=[]
for (t,p,_),(u,q,e) in zip(collapse,collapse[1:]):
 steps=1 if t>=1.82 else ceil((u-t)/.03)
 if any(lifted(x,'L') for x in (p,q)):p,q=solve(p),solve(q)
 for i in range(steps):
  time=round(t+(u-t)*i/steps,4)
  pose=mix(p,q,EASE[e](i/steps))
  frames.append((time,ground(pose) if time<.83 else drop(pose,min(1,(time-.83)/.39)),'lin'))
frames.append((2.5,frames[-1][1],'lin'))
clip('death',2.5,'hold',frames)
scatter=[]
for t,f in [(.58,0),(.79,.48),(1.06,.84),(1.47,1),(1.68,1),(2.05,1)]:
 p=solve(howl(.72))
 for i,b in enumerate(['Skull','UpperArm_R','UpperArm_L','Thigh_R','Thigh_L','QuiverMount','Armor_L','Armor_R','Mandible','Crossbow']+['Rib_'+s+str(j) for s in ['R','L'] for j in range(1,5)]):
  d=1 if b.endswith('R') or '_R' in b or b in ['QuiverMount','Crossbow'] else -1
  p['@'+b]=(d*(10+i%5*4)*f,(13+i%4*4)*sin(pi*f)-min(26,O[b][1]*.76)*f*f,(i%3-1)*15*f)
  p[b]=A(p,b)+np.array([39+i*5,(-1)**i*113,64*d])*f
 if f>=1:
  p|=size('Root',.86 if t==1.47 else (.44 if t<2 else 0))
  p|=shift('Root',0,-4 if t==1.47 else (-3 if t<2 else 0),0)
 elif f>0:p|=shift('Root',0,3,0)
 scatter.append((t,p,'out' if t==.79 else 'lin'))
scatter[0]=scatter[0][:2]+('snap',)
act('death_explode',2.05,(0,{}),(.3,crouch(WIDE,9.6),'io'),(.42,plus(crouch(WIDE,10.4),torso(-5))),*scatter,mode='hold')

# --- optional layers
wave('quiver_sway',1.2,lambda t:{'QuiverMount':(1.6*sin(t*2),.8*sin(t),2*cos(t)),**{'Arrow_'+str(j+1):(sin(t*2+j*.3),0,1.25*sin(t+j*.38)) for j in range(3)}})
wave('armor_sway',1.2,lambda t:{**{'Armor_'+s:(2.3*d*sin(t),0,d*1.8*cos(2*t)) for s,d in [('L',1),('R',-1)]},**{'Skirt_'+s:(3.8*d*sin(t-.45),0,1.6*cos(2*t-.5)) for s,d in [('L',1),('R',-1)]}})
wave('rib_movement',3.6,lambda t:ribs(sin(t)))
wave('jaw_movement',1.4,lambda t:{'Mandible':-6+4*cos(t)+2*sin(3*t)})
wave('finger_movement',3.2,lambda t:grip(.21-.15*cos(t)+.06*sin(2*t)))
wave('weapon_sway',3,lambda t:{'Hand_R':(1.4*sin(t),1.1*cos(t),.7*sin(2*t)),'Crossbow':(.7*sin(t-.48),.95*cos(t-.35),.35*sin(t))})
assert len(library)==46,len(library)
save(0,write='dry' not in sys.argv)
