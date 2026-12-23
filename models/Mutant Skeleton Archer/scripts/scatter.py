"""Scatter (burst into a bone pile, reassemble) and the Marrow snap."""
from kit import *
# --- Scatter: every piece drops into a heap at its feet; the same pieces fly back up.
PIECES=dict(Skull=(3,-9,(-24,38,12)),Mandible=(0,0,0),UpperArm_R=(9,2,(88,24,30)),UpperArm_L=(-8,6,(84,-38,-24)),Thigh_R=(4,8,(80,30,8)),Thigh_L=(-5,-5,(84,-24,-6)),QuiverMount=(-3,10,(74,20,14)),Armor_R=(5,-4,(30,60,40)),Armor_L=(-6,-2,(24,-70,-36)),Crossbow=(6,-3,0))
def heap(f,hop=0,spin=0):
 """f=1 lies in a pile, 0 stands. `hop` throws the pieces apart on the way."""
 p=solve(ready)
 p=plus(p,body(26*f,0,0,(-26*f,18*f,0)),torso(-46*f,0,8*f))
 for i,(b,(x,z,r)) in enumerate(PIECES.items()):
  r=np.array(V(r),float);d=1 if x>=0 else -1
  p['@'+b]=tuple(A(p,'@'+b)+[x*f+d*(7+i%3*3)*hop,(5+i%4*3)*hop,z*f*.6+(i%3-1)*8*hop])
  p[b]=tuple(A(p,b)+r*f+np.array([26+i*7,(-1)**i*70,40*d])*spin)
 return p|string(1)|ammo(False)|size('Eyes',1-.6*f)
from floor import floor
def under(b):
 r={b}
 for _ in range(12):r|={n for n in parents if parents[n] in r}
 return r
def lowest(p,bones):
 f=floor({k:np.array(V(v),float) for k,v in p.items()});return min(v for k,v in f.items() if k in bones)
# Bone: (right, forward) spot on the ground and a tumble; each piece comes to rest on the floor.
LIE=dict(UpperArm_R=(15,1,(20,30,70)),UpperArm_L=(-15,-2,(10,-40,-74)),Thigh_R=(9,-10,(86,24,0)),Thigh_L=(-8,-12,(88,-30,0)),QuiverMount=(3,-14,(-10,40,20)),Armor_R=(11,-9,(10,40,30)),Armor_L=(-13,9,(-14,-50,-24)),Crossbow=(8,12,(0,0,0)),Skull=(-2,15,(50,24,12)))
def lying():
 p=solve(ready)|torso(-24,0,6)|{'Pelvis':(-62,14,0),'Mandible':-14}|size('Eyes',.45)|string(1)|ammo(False)
 moved=set().union(*(under(b) for b in LIE))
 trunk=under('Pelvis')-moved
 p=place(p,'Pelvis',np.array([0,14,8.]))
 p=place(p,'Pelvis',np.array([0,14-lowest(p,trunk),8.]))
 for b,(x,f,r) in LIE.items():
  p[b]=tuple(A(p,b)+r)
  if b=='Crossbow':p[b]=tuple(euler(fk(p,'Hand_R')[0].T@mat([90,0,-28]))-REST[b])
  sub=under(b)-set().union(*(under(c) for c in LIE if c!=b and c in under(b)))
  p=place(p,b,np.array([x,14,-f],float))
  p=place(p,b,np.array([x,14-lowest(p,sub),-f],float))
 return p
pile=lying()
fly=heap(.4,.8,.8)|shift('Root',0,5,0)
act('scatter_burst',.6,(0,ready),(.05,plus(ready,torso(12),body(1,0,1.5))|face(30)),(.15,fly,'out'),(.33,pile,'in'),(.42,plus(pile,dict(Skull=(0,14,8),UpperArm_L=(0,0,5)))),(.51,plus(pile,dict(Skull=(0,-14,-8),UpperArm_R=(0,0,-5)))),(.6,pile,'io'),mode='hold')
act('scatter_form',.7,(0,pile),(.08,plus(pile,dict(Skull=(10,-20,0)))|size('Eyes',1.3)),(.26,heap(.55,.75,-.7)|shift('Root',0,5,0)|size('Eyes',1.4),'out'),(.44,plus(solve(ready),body(-2.2),torso(10))|face(30,0,0)|size('Eyes',1.4),'in'),(.52,plus(ready,body(2.6),torso(-9))|face(20,4,0)),(.7,ready,'io'),mode='hold')

# --- Marrow Marks: it holds up a hand, snaps its fingers and yanks every lodged bolt back out.
raise_=ready|low(3.6,0,.8,(2,-16,0),SPLIT)|torso(4,-10,2)|left(118,34,-14,-20)|right(12,34,18,6)|grip(.55)|face(10,10,-14)
snap=raise_|low(5.2,0,2,(3,2,0),SPLIT)|torso(10,14,-3)|left(66,92,-30,20)|grip(1.05)|face(32,14,8)|dict(Shoulder_L=(-5,0,0))
act('marrow_snap',.95,(0,ready),(.2,raise_,'out'),(.32,plus(raise_,torso(-2,-2),dict(Skull=(3,-4,6)))|grip(.8)),(.4,plus(raise_,torso(-3),dict(UpperArm_L=(6,0,0)))|grip(.85)),(.45,snap,'in'),(.52,plus(snap,torso(5,4),dict(Skull=(5,3,0))),'out'),(.68,plus(snap,torso(-3),body(.6))),(.95,ready),mode='hold')
save(63)
