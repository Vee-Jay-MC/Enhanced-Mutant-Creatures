"""Bolt Storm: brace, two releases per 0.3 s loop, shuddering recovery."""
from kit import *
def glow(v):return size('Eyes',1+.12*v)|size('Quiver',1+.06*v,1+.025*v,1+.06*v)
stance=low(6.4,0,1.2,(-2,-10,0),BRACED)
fire=stance|torso(-10,20,0)|right(52,7,2,-5,-3)|left(52,55,-7,-41,5)|face(16,4,-10)|grip(.65)|ammo(False)|dict(Shoulder_R=(5,0,2),QuiverMount=(2,0,0),Twist_L=(0,14,0))
fire=align(fire)
wind=ready|low(8.6,0,2.6,(-6,-14,0),BRACED)|torso(-22,2,6)|face(26,9,4)|right(14,44,24)|left(-20,58,-46)|glow(.45)
raised=plus(fire,torso(20,-10,-4),body(-1.6,0,1.4,(6,0,0)))|left(177,71,-42,46)|glow(1)|ammo(True)|face(34,14,-6)|dict(QuiverMount=(-7,0,-4))
act('bolt_storm_start',.9,(0,ready),(.22,wind,'out'),(.3,plus(wind,body(.6),torso(-3))),(.52,raised,'snap'),(.67,plus(raised,torso(2))),(.8,plus(fire,torso(-5),body(1.2))|ammo(True),'in'),(.875,fire|ammo(True)),(.9,fire),mode='hold')
def shot(k,s,f,side):
 """Recoil k over the firing pose while the left hand feeds bolts (f). Lumbar stays free for the sway layer."""
 p=recoil(fire,k*.62)
 lumbar=A(p,'Lumbar')-A(fire,'Lumbar')
 p=plus(p,dict(Chest=lumbar,Spine=(0,0,3*side*k)),body(0,.7*side*k,0,(0,0,-2.5*side*k)))
 p['Lumbar']=fire['Lumbar']
 p|=string(s)|left(52+125*f,55+16*f,-7-35*f,-41+87*f,5-14*f)|grip(.65-.44*f)
 p['Armor_L']=A(fire,'Armor_L')+np.array([-81,-57,39])*f
 return plus(p,dict(QuiverMount=(-6*f,0,2*f*side),Arrow_3=(3*f,0,4*f*side),Twist_L=(0,11*f,0)))
frames=[]
for i in (0,.15):
 for t,k,s,f in [(0,0,0,0),(.015,.55,1.06,.12),(.035,1,.97,.46),(.065,.62,.7,1),(.105,-.16,.18,.38),(.135,-.1,0,.05)]:
  time=round(t+i,3)
  frames.append((time,shot(k,s,sin(pi*time/.3)**2,1 if i==0 else -1)))
frames.append((.3,frames[0][1]))
clip('bolt_storm_loop',.3,'loop',frames)
finish=plus(shot(2.4,1,.45,1),body(1,0,1.4),torso(4))|face(38,0,-9)
lower=empty|low(8.4,0,1.4,(-6,-9,0),BRACED)|right(29,30,14,3,1)|torso(-27,12,2)|left(20,40,-24)|face(26,0,-8)
def shudder(k):return plus(lower,torso(2.2*k,3*k,2*k),dict(Hand_R=4*k,QuiverMount=-3*k,Skull=(2*k,-3*k,0)),body(.3*k))
act('bolt_storm_end',1,(0,shot(0,0,0,1)),(.05,finish,'out'),(.13,plus(finish,torso(-3))|string(.93)|ammo(False)),(.33,lower,'io'),(.39,shudder(-1)),(.45,shudder(1)),(.51,shudder(-.7)),(.57,shudder(.5)),(.74,plus(lower,torso(5),body(-1))),(1,empty),mode='hold')
print('barrel',barrel(solve(fire)).round(4),'rail',muzzle(fire).round(3),'at .15',muzzle(shot(0,0,1,-1)).round(3))
# Sway follows an independent clock. Gate it to zero at the two release points.
sway='0.65 * math.sin(query.life_time * 165) * math.sin(query.anim_time * 1200) * math.sin(query.anim_time * 1200)'
track=library['bolt_storm_loop'][2]['Lumbar']
assert len(track)==1
library['bolt_storm_loop'][2]['Lumbar']=[(0,(*track[0][1][:2],sway))]
save(46)
