"""Builds Mutant Iron Golem.bbmodel and its texture atlas.

-Z is forward, +X is the golem's right. Bones are declared with world pivots and world
rotations. Cubes are placed relative to their bone's pivot, along the bone's own axes.
Texture density is one texel per unit everywhere.
"""
from pathlib import Path
from math import tan,pi,ceil,sin,cos,radians
import base64,io,json,random,uuid
import numpy as np
from PIL import Image
from scipy.spatial.transform import Rotation
D=Path(__file__).resolve().parents[1]
NAME='Mutant Iron Golem'
SIZE=512
rng=random.Random(41)
count=0
def uid(s):return str(uuid.uuid5(uuid.NAMESPACE_URL,'mutant_iron_golem.'+s))
def rot(r):return Rotation.from_euler('xyz',r,degrees=True).as_matrix()
def num(v):return [round(float(x),4)+0. for x in v]

# --- texture
PAL={k:[tuple(bytes.fromhex(c)) for c in v.split()] for k,v in dict(
 cream='dfcebc dccab6 e4d6c7 d9c6b2 e0d2c3 d3c8ba cec8bd dbc4ad e8ddcf',
 cap='e4e0d8 dcd8d0 ebe8e2 d2cec6 e0d6ca',
 rust='b98262 a96f4e c4937a 9c6345',
 metal='59585a 545355 5e5c5d 505054 5a5451 615e5c',
 stain='5d5049 64544c 554a45 60524c',
 dark='333437 2e2f32 38393d 313235',
 steel='77777a 707175 808085 737377',
 void='151417 100f12 1b191c',
 olive='68702f 5b642a 757c38 505824',
 brass='c9982f a87a22 e0b445',
 tooth='a4674a 8d5138 b98a72 7a4a37',
 blade='7d7b7b 726f70 8a8887 6f6260 827873',
 coil='e0691f f08a30 c9501a',
 nose='a08679 947a6e ab9184',
 eye='c3122f a30d28 dd2440',
 vine='66822a 4c6920 849b36 435b19',
 bud='d8b71d e0cd23',
 glow='ff5a1c ff7a24 ffb347 e83312').items()}
atlas=np.zeros((SIZE,SIZE,4),np.uint8)
X=Y=H=0
def slot(w,h):
 global X,Y,H
 if X+w>SIZE:X=0;Y+=H;H=0
 assert Y+h<=SIZE,'atlas full'
 x,y=X,Y;X+=w;H=max(H,h);return x,y
def shade(c,d):return tuple(max(0,min(255,round(v+d))) for v in c)
def vines(w,h,spec):
 """Creeping stems: starts down the face, drifting and branching, with a few buds."""
 out={}
 r=random.Random(spec['seed']);lo,hi=spec.get('span',(0,1))
 for _ in range(spec.get('n',2)):
  x=round((lo+(hi-lo)*r.random())*(w-1));y=round(spec.get('top',0)*h)
  end=h*spec.get('drop',.9)*r.uniform(.75,1)
  while y<end:
   run=r.randint(2,4)
   for _ in range(run):
    out[x,y]=r.choice(PAL['vine']);
    if r.random()<.22:out[x+1,y]=r.choice(PAL['vine'])
    y+=1
   step=r.choice([-1,1]);k=r.randint(1,3)
   if r.random()<.55:
    for i in range(1,r.randint(3,5)):out[x-step*i,y-1-(i>2)]=r.choice(PAL['vine'])
   for _ in range(k):
    x=max(round(lo*(w-1)),min(round(hi*(w-1)),x+step));out[x,y-1]=r.choice(PAL['vine'])
   if r.random()<.3:out[x,y-1]=r.choice(PAL['bud'])
 return out
# Painted bands and oxidation follow the edges of each casting.
def finish(img,w,h,mat,f,name,b_current):
 side=f not in ('up','down')
 def put(x,y,c):
  if 0<=x<w and 0<=y<h:img[y][x]=c
 def mix(c,d,t):
  return tuple(round(a+(b-a)*t) for a,b in zip(c,d))
 if mat=='cream' and name!='Skull' and min(w,h)>=4:
  for y,row in enumerate(img):
   for x,c in enumerate(row):
    edge=min(x,w-1-x)
    stain=max(0,1-min(edge+.6,h-1-y)/3)
    c=mix(c,(157,95,62),stain*rng.uniform(.22,.49))
    if side:
     shade_top={'Shin':4,'Thigh':2,'Upper arm':10,'Forearm':2,'Palm':2}.get(name,0)
     shadow=max(0,min(1,(shade_top-y)/3))
     if name=='Torso':
      if f=='north':
       shadow=max(0,min(1,(13-abs(x-w//2))/3,(12-y)/3))
       if 10<=x<=22 and 10<=y<=22:shadow=max(shadow,.65)
      if f=='south' and (x<11 or abs(x-w//2)<4):shadow=.6
      if f in ('east','west'):shadow=.45
     if name=='Upper arm' and f=='north':shadow*=.55
     c=shade(c,12-42*shadow-6*(edge==0)-12*(y==h-1))
    row[x]=c
 if mat in ('metal','steel','dark','blade') and min(w,h)>=2:
  for y,row in enumerate(img):
   for x,c in enumerate(row):
    edge=min(x,w-1-x,y,h-1-y)
    d=0
    if min(w,h)>=4:
     d=14 if y==0 else -19 if y==h-1 else -7 if edge==0 else 0
     if y==1 and edge>0:d+=7
    row[x]=shade(mix(c,(84,72,64),.13),d)
 if f=='north' and name=='Skull':
  for y in range(h):
   for x in range(w):
    base=[(224,222,213),(217,214,205),(214,210,203),(204,186,169),(183,147,125),(153,121,107),
          (82,67,59),(99,76,65),(127,93,78),(200,168,150),(225,205,183),(226,209,190),(207,186,166),(213,191,171),(194,170,150),(164,141,121)]
    put(x,y,shade(base[min(y,15)],rng.randint(-4,4)-17*(x in (0,w-1))))
 if name=='Eye' and f=='north':
  for j in range(h):
   for i in range(w):put(i,j,shade((153,4,29),j*16))
 if name=='Nose' and f=='north':
  for j in range(h):
   for i in range(w):put(i,j,shade((161,136,123),[20,19,-20,-12,1,4,-7,-9,-13][j]-4*i))
 if name=='Furnace bed' and f=='north':
  for j in range(h):
   for i in range(w):put(i,j,shade((101,17,18),-10*abs(j-h//2)))
 if name=='Heat coil' and f=='north':
  for j in range(h):
   for i in range(w):put(i,j,[(175,54,20),(255,156,66),(194,62,18)][i])
 # Reference-specific paths in face UV coordinates. Each step is one texel.
 paths={
  ('Torso','north'):[(5,0,'ddlldddrrddldddddddldddddd'),(1,0,'rrrrddrddllldd'),(0,10,'rrrdd'),(3,17,'rrruurruuddldddlddd'),(7,18,'ddrdd')],
  ('Torso','south'):[(28,0,'lldldddrddlddlddlllddrrddrrddlddddd'),(30,0,'lllddd'),(23,9,'rrrdrddrddlldddl'),(21,10,'dddrdddrr'),(26,14,'dddrddrrdddrdd'),(27,5,'llldddl')],
  ('Thigh','north'):[(3,0,'ddrrddrddlddddlddd'),(1,5,'rrrdlddd'),(5,9,'rrrdr')],
  ('Shin','north'):[(4,0,'dddrddldddldddddd'),(5,6,'rurr'),(4,9,'rrdr')],
  ('Shin','south'):[(7,0,'dlllddrddrrd'),(5,2,'lddd')],
  ('Upper arm','north'):[(4,0,'ddrrddrdddlddddlllddldd'),(7,9,'rrddd'),(2,15,'rrrurr')],
  ('Upper arm','south'):[(5,4,'ddrddlldddrddd'),(5,10,'rrrd')],
 }
 if (name,f) in paths and (name not in ('Thigh','Shin') or b_current.endswith('_R')):
  for x,y,steps in paths[name,f]:
   for step in steps:
    put(x,y,rng.choice(PAL['vine']))
    if rng.random()<.15:put(x+1,y,rng.choice(PAL['vine']))
    if rng.random()<.055:put(x,y,rng.choice(PAL['bud']))
    x+=(step=='r')-(step=='l');y+=(step=='d')-(step=='u')
  if name=='Upper arm' and f=='north':
   # The inner edges emerge from under the pauldrons.
   for y in range(9):
    x=(8-y//4) if b_current.endswith('_R') else (1+y//4)
    for i in (x,x+1):put(i,y,rng.choice(PAL['vine']))
   put(5,13,PAL['bud'][1])
  flowers={('Torso','south'):[(24,9),(28,19)],('Torso','north'):[(4,5),(5,18),(6,18)],
           ('Thigh','north'):[(5,10),(4,10)],('Shin','north'):[(4,6)]}
  for x,y in flowers.get((name,f),[]):put(x,y,PAL['bud'][1])
  return True
 return False

def tile(w,h,mat,face,art,name,bone_name):
 """Paint one face and return its exact, possibly fractional, UV rectangle."""
 W,Hh=max(1,ceil(w-1e-6)),max(1,ceil(h-1e-6))
 x0,y0=slot(W,Hh)
 big=min(W,Hh)>=5
 img=[[None]*W for _ in range(Hh)]
 for y in range(Hh):
  x=0
  if y%2 and mat in('cream','cap') and rng.random()<.42:
   img[y]=[shade(c,rng.randint(-3,3)) for c in img[y-1]];x=W
  while x<W:                                  # horizontal streaks
   run=rng.randint(3,8) if mat in('cream','cap') else rng.randint(1,2)
   c=rng.choice(PAL[mat])
   for i in range(x,min(W,x+run)):img[y][i]=shade(c,rng.randint(-4,4)*.5)
   x+=run
 if mat=='cream' and min(W,Hh)>=4:
  for y in range(Hh):
   for x in range(W):
    e=min(x,W-1-x);b=Hh-1-y
    p=(.62 if e==0 else .16 if e==1 else 0)*.75+(.85 if b==0 else .35 if b==1 else 0)+(.12 if y==0 else 0)
    if rng.random()<p*.32:
     c=np.array(rng.choice(PAL['rust']));img[y][x]=tuple((c*.39+np.array(img[y][x])*.61).round().astype(int))
 if mat=='metal' and big:
  for _ in range(max(1,W*Hh//45)):            # rusted blotches toward the middle
   cx,cy=rng.randint(1,W-2),rng.randint(1,Hh-2);rx,ry=rng.randint(1,3),rng.randint(1,2)
   for y in range(max(1,cy-ry),min(Hh-1,cy+ry+1)):
    for x in range(max(1,cx-rx),min(W-1,cx+rx+1)):
     if rng.random()<.54:img[y][x]=shade(rng.choice(PAL['stain']),rng.randint(-4,4))
  for y in range(Hh):
   for x in range(W):
    if x in(0,W-1) or y in(0,Hh-1):img[y][x]=shade(rng.choice(PAL['steel']),-12 if y==Hh-1 else 0)
 if not finish(img,W,Hh,mat,face,name,bone_name) and art:art(img,W,Hh,face)
 # Wear follows the individual plates and their contact points.
 def wash(x,y,color,opacity):
  img[y][x]=tuple(round(a+(b-a)*opacity) for a,b in zip(img[y][x],color))
 for y in range(Hh):
  for x in range(W):
   edge=min(x,W-1-x,y,Hh-1-y)
   if name in ('Elbow drum','Knee axle') and face not in ('east','west'):
    if x in (0,W-1):wash(x,y,(32,30,29),.74)
    elif x in (1,W-2):wash(x,y,(175,171,162),.61)
    else:wash(x,y,(82,82,79),.45)
   if mat=='metal' and min(W,Hh)>=4:
    if edge==0:
     img[y][x]=shade(img[y][x],10 if y==0 or x==0 else -14)
    elif edge==1 and (x+3*y)%7==0:
     wash(x,y,(179,159,137),.26)
    if name in ('Pauldron','Boiler box','Knee plate','Housing','Gearbox','Muzzle'):
     # Streaks beneath fasteners and polished corners.
     if x in (1,W-2) and y in (2,3,Hh-2):wash(x,y,(111,67,44),.38)
     if (x,y) in ((2,1),(1,1),(W-2,Hh-3)):wash(x,y,(185,174,151),.42)
     if edge>=2 and (x+2*y)%11==3:wash(x,y,(102,86,77),.2)
   if mat=='cream' and min(W,Hh)>=4 and face not in ('up','down'):
    if name in ('Finger','Fingertip','Palm','Shin','Forearm','Thigh') and y<=1:
     wash(x,y,(81,52,37),.34 if y==0 else .13)
    if name=='Forearm' and abs(y-10)<3:wash(x,y,(83,53,39),.31)
    if name=='Torso' and face=='north' and x in (9,23) and y>=12:wash(x,y,(86,51,33),.34)
    if name=='Upper arm' and face in ('east','west') and abs(x-W//2)<3:
     wash(x,y,(75,54,39),.28)
    if name=='Torso' and face=='south' and x<13 and y<17:wash(x,y,(80,51,37),.27)
   if name=='Furnace ember' and face=='north':
    img[y][x]=tuple(bytes.fromhex(['94111c','d42717','ff5916','ffb933','ffdf74','ff8220','e02d16','9a1118'][y]))
 f={'up':9,'down':-24,'north':0,'south':-3,'east':-6,'west':-6}[face]
 for y in range(Hh):
  for x in range(W):
   k=0 if mat in('glow','eye','coil') else f-(6*y/max(1,Hh-1) if Hh>8 and face not in('up','down') else 0)
   atlas[y0+y,x0+x]=(*shade(img[y][x],k),255)
 return [x0,y0,round(x0+max(w,.05),4),round(y0+max(h,.05),4)]
def vined(**faces):
 def art(img,w,h,f):
  for (x,y),c in (vines(w,h,faces[f]) if f in faces else {}).items():
   if 0<=x<w and 0<=y<h:img[y][x]=c
 return art
def vents(*faces,x=(1,-1),y=(3,12)):
 def art(img,w,h,f):
  if f not in faces:return
  for j in range(y[0],min(h,y[1])):
   for i in range(x[0],w+x[1]):img[j][i]=rng.choice(PAL['void']) if (j-y[0])%2==0 else rng.choice(PAL['steel'])
 return art
def ribbed(every=3):
 def art(img,w,h,f):
  for j in range(h):
   for i in range(w):img[j][i]=shade(img[j][i],22 if j%every==0 else -8 if j%every==every-1 else 6)
 return art
def ribs_x(img,w,h,f):
 for j in range(h):
  for i in range(0,w,2):img[j][i]=rng.choice(PAL['steel'])
def hot(img,w,h,f):
 for j in range(h):
  t=abs(j-(h-1)/2)/(h/2)
  for i in range(w):img[j][i]=tuple(bytes.fromhex('ffce69' if t<.25 else 'ff6923' if t<.6 else 'bc1820'))
def crate(img,w,h,f):
 for j in range(h):
  for i in range(w):
   if i in(0,w-1) or j in(0,h-1):img[j][i]=PAL['olive'][3]
 if f in('east','west','north'):
  a,b=w//2,h//2
  for i,j in((a-1,b-1),(a+1,b-1),(a,b),(a-1,b+1),(a+1,b+1)):
   if 0<=i<w and 0<=j<h:img[j][i]=(205,166,52)
def belt(img,w,h,f):
 for j in range(h):
  for i in range(w):img[j][i]=rng.choice(PAL['brass']) if (i+j)%2 else (52,42,28)

# --- rig
groups=[];elements=[];roots=[];B={}
def bone(name,parent,pivot,r=None):
 """`pivot` and `r` are in world space. Rotation is inherited when omitted."""
 p=B.get(parent);pivot=np.array(pivot,float)
 R=rot(r) if r is not None else p['R'] if p else np.eye(3)
 o=p['o']+p['R'].T@(pivot-p['w']) if p else pivot
 q=(p['R'].T if p else np.eye(3))@R
 g=dict(name=name,uuid=uid(name),origin=num(o),rotation=num(Rotation.from_matrix(q).as_euler('xyz',degrees=True)))
 node=dict(uuid=g['uuid'],children=[])
 groups.append(g);(p['node']['children'] if p else roots).append(node)
 B[name]=dict(w=pivot,R=R,o=o,node=node)
def at(name,local):
 b=B[name];return b['w']+b['R']@np.array(local,float)
# Keep the original atlas islands so edits to the collar don't repack other parts.
chest_uv={'Bib plate':(21.6,9.4,2),'Bib recess':(13.6,5.2,.8),
 'Bib cheek':(4.2,8.6,2.2),'Bib corner':(5.2,3,1.8),'Collar rail':(4.2,3,10.4),
 'Furnace bed':(9,8.4,.7),'Furnace ember':(1.55,7.9,.7),'Furnace grate':(.55,8,.8),
 'Sliding leaf':(3,7.82,.36),'Louvre':(.52,7.72,.62)}
def cube(b,name,c,s,mat='metal',r=(0,0,0),art=None):
 global count
 count+=1
 o=B[b]['o']+np.array(c,float);h=np.array(s,float)/2;w,hh,d=chest_uv.get(name,s);faces={}
 if name=='Furnace frame':w,hh,d=(11.52,1.7,2) if s[0]>5 else (1.7,8,1.92)
 for f,a,q in(('north',w,hh),('south',w,hh),('east',d,hh),('west',d,hh),('up',w,d),('down',w,d)):
  faces[f]=dict(uv=tile(a,q,mat,f,art,name,b),texture=0)
 # Paint the recess, reflected firelight, and the two solid frame rails.
 if name.startswith('Furnace') or name in ('Louvre','Sliding leaf','Bib plate','Bib corner'):
  u,v,right,bottom=faces['north']['uv']
  patch=atlas[v:ceil(bottom),u:ceil(right),:3]
  def bands(colors):
   for row,color in zip(patch,colors.split()):row[:]=tuple(bytes.fromhex(color))
  if name=='Furnace frame':
   for face in ('up','down'):
    left,top,right,bottom=faces[face]['uv']
    atlas[top:ceil(bottom),left:ceil(right),:3]=(53,47,47)
  if name=='Furnace ember':
   if c[0]==0:bands('8d1420 d22823 ff7738 ffc76c ffe294 ff873d e33823 9f1420')
   else:bands('66121c bd171c f0351b ff692b ff862d f53b1b c61d20 73131b')
  elif name=='Furnace grate':bands('331e23 43202a 522529 612e29 69352c 572a29 451e21 301a1f')
  elif name=='Furnace bed':bands('33191c 5b1418 721117 88181a 941e1d 881519 761317 571419 321a1c')
  elif name=='Louvre':bands('30292a 372728 3d2928 442c29 442c29 3d2928 372728 30292a')
  elif name=='Furnace frame':
   if s[0]>5:
    bands('383435 767071' if c[1]>12 else '827974 3b3636')
    patch[:,:2]=patch[:,-2:]=(55,51,52)
   else:bands('453f3f 514745 4b4443 494140 443f3d 48403e 403a3b 393638')
  elif name=='Bib plate':
   patch[-2:]=(57,52,51)
   patch[-4:-2,3:-3]=(75,64,59)
  elif name=='Bib corner':patch[:]=(61,55,54)
  else:bands('393637 514847 4b4342 544a48 4c4342 4b4141 433b3a 383335')
 u=uid(f'{b}.{name}.{count}')
 elements.append(dict(name=name,type='cube',uuid=u,box_uv=False,origin=num(o),rotation=num(r),**{'from':num(o-h),'to':num(o+h)},faces=faces))
 B[b]['node']['children'].append(u)
AX=dict(x=0,y=1,z=2)
def spun(axis,a):
 r=[0,0,0];r[AX[axis]]=a;return r
def drum(b,name,c,R,length,axis='x',mat='dark',n=4,art=None):
 """Solid 2n-gon prism. Lengths are staggered so the crossing bars never share a plane."""
 t=2*R*tan(pi/(2*n))
 for i in range(n):
  s=[2*R,2*R,2*R];k=AX[axis];s[k]=length-i*.07;s[(k+1)%3]=t
  cube(b,name,c,s,mat,spun(axis,180/n*i),art)
def ring(b,name,c,R,length,thick,mat='metal',arts={}):
 """Hollow octagonal tube along Y."""
 w=2*R*tan(pi/8)
 for i in range(8):
  a=45*i;v=rot((0,a,0))@[0,0,-(R-thick/2)]
  cube(b,name,np.add(c,v),(w,length-(i%2)*.08,thick),mat,(0,a,0),arts.get(i))
def rivets(b,pts,s=1.,depth=.7,axis='z'):
 for p in pts:
  d=[s]*3;d[AX[axis]]=depth;cube(b,'Rivet',p,d,'steel')
def spike(b,p,axis,sign,size=3.18,length=3.62):
 k=AX[axis]
 for i,(f,g) in enumerate(((1,.27),(.76,.27),(.48,.27),(.21,.25))):
  c=np.array(p,float);c[k]+=sign*length*(.12+.25*i);d=[size*f]*3;d[k]=length*g
  cube(b,'Spike',c,d,'steel' if i else 'metal')

bone('Root',None,(0,0,0))
bone('Pelvis','Root',(0,38,1))
cube('Pelvis','Hip block',(0,-.7,0),(19,7.5,13.5),'cream',art=vined(north=dict(seed=4,n=2,span=(0,.3))))
cube('Pelvis','Crotch',(0,-4.2,0),(8.4,3.4,10),'cream')
cube('Pelvis','Buckle',(0,2.6,-7.5),(8.6,7,2),'metal')
cube('Pelvis','Buckle core',(0,2.6,-8.7),(4.4,3.6,.8),'dark')
rivets('Pelvis',[(x,y,-8.7) for x in(-3.4,3.4) for y in(.1,5.1)],.8)
bone('Spine','Pelvis',(0,41,1))
cube('Spine','Waist core',(0,3.2,.5),(15.6,8.4,11.5),'dark',art=ribbed())
for i in range(3):
 cube('Spine','Waist rib',(0,1.3+i*2.5,.5),(17,1.5,12.6),'metal',art=ribs_x)
 cube('Spine','Back vertebra',(0,1.3+i*2.5,7),(6.4,1.8,1.6),'steel')

# --- chest: one deep box, leaning so its top faces forward
LEAN=-23
bone('Chest','Spine',(0,43,1),(LEAN,0,0))
F,K,T=-8.05,12.95,27.5
cube('Chest','Torso',(0,16,2.45),(32.5,23,21),'cream',art=vined(
 north=dict(seed=7,n=4,span=(0,.33),drop=1),up=dict(seed=12,n=3,span=(.62,1),drop=.9),south=dict(seed=9,n=3,span=(.6,.95),drop=1),east=dict(seed=3,n=2),west=dict(seed=6,n=1)))
cube('Chest','Bib plate',(0,22.26,F-.74),(20.4,10.14,2),'metal')
cube('Chest','Bib recess',(0,24.85,F-1.69),(15.3,6.1,.8),'void')
for s in(1,-1):
 cube('Chest','Bib cheek',(s*9.23,23.04,F-1.52),(3.24,9.68,2.32),'metal')
 cube('Chest','Bib corner',(s*8.04,18.26,F-1.4),(2.95,2.32,2.16),'metal')
 cube('Chest','Collar rail',(s*9.26,T+.6,-3.4),(3.34,3,10.4),'metal')
 rivets('Chest',[(s*9.3,y,F-2.77) for y in(20.25,23.75,26.92)]+[(s*6.85,18.52,F-2.61)])
 rivets('Chest',[(s*9.26,T+2.2,z) for z in(-7,-3.4,.2)],axis='y')
cube('Chest','Collar back',(0,T+.5,1.6),(15,2.6,3.4),'dark',art=ribs_x)
cube('Chest','Neck well',(0,T+.2,-3.7),(14.6,1,8),'void')
# Recessed firebox. The two sliding leaves park behind the jambs.
cube('Chest','Furnace bed',(0,12.2,F-.04),(8.68,8.2,.66),'void')
for y in (7.76,16.64):
 cube('Chest','Furnace frame',(0,y,F-1.12),(10.7,1.48,2.38),'metal',art=ribs_x)
for s in(1,-1):cube('Chest','Furnace frame',(s*4.62,12.2,F-1.94),(1.34,7.48,.88),'metal')
for x in(-2.3,0,2.3):cube('Chest','Furnace ember',(x,12.2,F-.49),(1.28,7.76,.55),'glow',art=hot)
for side,L in ((1,'R'),(-1,'L')):
 n='Shutter_'+L
 bone(n,'Chest',at('Chest',(side*3.76,12.2,F-1.29)))
 cube(n,'Louvre',(0,0,0),(.32,7.45,.36),'dark')
 cube(n,'Sliding leaf',(side*.79,0,.02),(1.28,7.48,.29),'metal',art=ribbed(2))
for x in(-1.15,1.15):cube('Chest','Furnace grate',(x,12.2,F-.79),(1.04,7.7,.44),'dark')
# back
cube('Chest','Spine channel',(0,16.05,K+.35),(5,23.2,1.3),'dark',art=ribbed())
for i in range(8):cube('Chest','Spine plate',(0,6.1+i*2.85,K+1.1),(4.2,1.7,1.2),'metal')
cube('Chest','Spine crest',(0,T+.35,8.6),(4.9,1.3,9.6),'dark',art=ribs_x)
bone('Boiler','Chest',at('Chest',(-9.8,18,K)))
cube('Boiler','Boiler box',(0,0,2.4),(10.6,11.4,5.6),'metal')
rivets('Boiler',[(x,y,5.4) for x in(-4.1,4.1) for y in(-4.4,4.4)],1.2)
cube('Boiler','Boiler lip',(0,5.8,2.4),(11.2,1,6.2),'steel')
for i,x in enumerate((2.35,-2.35)):
 n='Exhaust_'+str(i+1);bone(n,'Boiler',at('Boiler',(x,6,2.2)),(-6,0,0))
 drum(n,'Exhaust foot',(0,2,0),1.55,5,'y','tooth')
 drum(n,'Exhaust elbow',(0,4.9,0),1.75,1.5,'y','steel')
 drum(n,'Pipe clamp',(0,1.02,0),1.79,1.26,'y','metal')
 for j in range(4):
  a=90*j;v=rot((0,a,0))@[0,0,-1.25]
  q=rot((33,0,0))@(np.array(v)+[0,2.6,0])
  cube(n,'Exhaust pipe',q+[0,5.2,0],(3.2-.03*(j%2),5.4-.05*(j%2),.8),'steel',Rotation.from_matrix(rot((33,0,0))@rot((0,a,0))).as_euler('xyz',degrees=True))
 cube(n,'Exhaust bore',rot((33,0,0))@[0,2.6,0]+[0,5.2,0],(1.8,3,1.8),'void',(33,0,0))
def hose(b,pts,w,mat='dark'):
 pts=np.array(pts,float)
 for i,(a,c) in enumerate(zip(pts,pts[1:])):
  v=c-a;l=np.linalg.norm(v);v/=l
  R=Rotation.align_vectors([v],[[0,1,0]])[0].as_euler('xyz',degrees=True)
  k=w+(.25 if i%2 else 0);cube(b,'Hose',(a+c)/2,(k,l+w*.45,k),'steel' if i%2 else mat,R)
hose('Boiler',[(2.3,-5.4,2.6),(2.3,-7.4,2.6),(3,-8.9,2.8),(4.6,-10.2,2.6),(6.6,-10.5,2),(7.6,-10.5,.3)],2.1)
hose('Boiler',[(-2.3,-5.4,2.6),(-2.3,-7.7,2.6),(-1.9,-9.1,2.5),(-.8,-10,1.8),(-.5,-10.1,-.4)],2.1)

# --- head
bone('Neck','Chest',(0,65,-12),(0,0,0))
cube('Neck','Neck',(0,1,-2),(9,7,8),'dark',art=ribbed())
bone('Head','Neck',(0,66,-13),(0,0,0))
def browline(img,w,h,f):
 if f in('up','down'):return
 for x in range(w):
  for y in range(h):
   if y<5+(x*7%3==0)+(x>w*.6):img[y][x]=rng.choice(PAL['cap'])
 if f in('east','west'):
  for i in range(w):
   x=i if f=='east' else w-1-i
   y=6+max(0,(i-4)//2)
   if y<h and i>2:img[y][x]=rng.choice(PAL['rust'])
 if f=='north':return
cube('Head','Skull',(0,3.6,-5),(12.5,16,14.5),'cream',art=browline)
cube('Head','Crown',(0,11.65,-5),(12.7,.5,14.7),'cap')
cube('Head','Brow',(0,4.35,-12.52),(13.8,2.55,2.24),'dark')
for s in(1,-1):
 cube('Head','Brow side',(s*6.5,4.35,-9.6),(.7,2.45,3.6),'dark')
 cube('Head','Eye socket',(s*3.7,1.9,-12.2),(4.1,2.9,.3),'void')
 cube('Head','Eye',(s*3.7,1.55,-12.4),(1.85,1.75,.3),'eye')
cube('Head','Nose',(0,-1.35,-13.75),(3.15,8.45,3.3),'nose')

cube('Head','Jaw',(0,-3.65,-10.2),(12.25,1.65,4.65),'cream')
for s in (-1,1):
 cube('Head','Cheek',(s*3.86,-1.23,-12.32),(4.4,3.38,.72),'cream')
 cube('Head','Temple',(s*5.98,1.7,-12.36),(.75,2.82,.74),'nose')
 cube('Head','Brow bevel',(s*3.4,5.52,-13.12),(6.72,.6,.86),'metal',(38,0,0))

# --- turret on the right shoulder
bone('TurretBase','Chest',(10.3,73,2),(0,0,0))
cube('TurretBase','Turret wedge',(0,-2,0),(9.6,4,12),'dark')
cube('TurretBase','Turret foot',(0,.9,0),(8.8,2,11.2),'metal',art=ribs_x)
cube('TurretBase','Turret step',(0,2.6,0),(7.2,1.6,8.4),'dark')
bone('TurretYaw','TurretBase',(10.3,76.4,2),(0,-16,0))
drum('TurretYaw','Swivel',(0,.4,0),2.9,1.4,'y','metal')
for s in(1,-1):
 cube('TurretYaw','Fork',(s*2.1,3.4,0),(1.5,6,3.4),'dark',(0,0,s*-6))
 cube('TurretYaw','Fork brace',(s*2.1,2,1.8),(1.2,4.4,1.4),'metal',(-28,0,0))
cube('TurretYaw','Fork bar',(0,3,0),(3.4,1.1,1.6),'steel')
bone('TurretPitch','TurretYaw',(10.3,82.6,2))
cube('TurretPitch','Receiver',(0,2.5,1.4),(7.4,6.8,12.6),'metal')
cube('TurretPitch','Receiver nose',(0,2.5,-5.4),(6,5.4,1.6),'steel')
cube('TurretPitch','Breech',(0,2.5,8.2),(4.4,4.4,1.4),'steel')
rivets('TurretPitch',[(3.9,y,z) for y in(0,5) for z in(-3.6,6.4)],1,.6,'x')
for z in(3.2,7):cube('TurretPitch','Top handle',(0,6.6,z),(1,1.8,1),'dark')
cube('TurretPitch','Top handle',(0,7.7,5.1),(1.1,.9,5),'steel')
for y in(1,4.6):cube('TurretPitch','Side handle',(4.4,y,6.4),(1.7,.9,.9),'dark')
cube('TurretPitch','Side handle',(5.5,2.8,6.4),(.9,4.6,1),'steel')
cube('TurretPitch','Ammo box',(-6.9,-.9,3),(6,5.6,7),'olive',art=crate)
cube('TurretPitch','Ammo lid',(-6.9,2.1,3),(6.4,.7,7.4),'olive')
bone('AmmoFeed','TurretPitch',at('TurretPitch',(-5,3.2,3)))
cube('AmmoFeed','Feed track',(0,0,0),(3.62,.85,3.75),'dark',(0,0,14))
for j in range(4):
 x=j*.86-1.29
 cube('AmmoFeed','Cartridge',(x,.32+x*.25,0),(.69,.71,4.1),'brass')
 cube('AmmoFeed','Case rim',(x,.32+x*.25,2.06),(.76,.8,.37),'tooth')
cube('TurretPitch','Ammo feed',(-3.7,3.9,3),(1.4,2,4.4),'brass',(0,0,0),belt)
bone('TurretBarrel','TurretPitch',at('TurretPitch',(0,2.5,-6)))
for x in(-1.3,1.3):
 for y in(-1.1,1.1):cube('TurretBarrel','Barrel rod',(x,y,-3.4),(1.1,1.1,7),'steel')
cube('TurretBarrel','Barrel core',(0,0,-3.4),(1.3,1.3,6.8),'dark')
for x,y,w,h in((0,2.2,5.6,1.2),(0,-2.2,5.6,1.2),(2.2,0,1.2,3.2),(-2.2,0,1.2,3.2)):
 cube('TurretBarrel','Muzzle shroud',(x,y,-9.6),(w,h,6),'metal',art=(lambda img,W,Hh,f:[img[j].__setitem__(i,rng.choice(PAL['void'])) for j in range(Hh) for i in range(W) if f in('east','west','up') and i in(2,4) and Hh>2]))
for z in(-8.3,-10.3):
 for s in(1,-1):cube('TurretBarrel','Muzzle slot',(s*2.72,0,z),(.38,3.6,.8),'void')
cube('TurretBarrel','Muzzle bore',(0,0,-7.6),(3.2,3.2,1.6),'void')

for s in (-1,1):
 cube('TurretBarrel','Bore lining',(s*1.52,0,-10.45),(.23,3.1,4.12),'void')
 cube('TurretBarrel','Bore lining',(0,s*1.52,-10.45),(2.84,.24,4.08),'dark')
# --- legs
for s,L in((1,'R'),(-1,'L')):
 hip=(s*8.55,37,1);k=(s*10.9,20.6,-3.4);a=(s*11,5.4,1.2)
 th,sh,ft='Thigh_'+L,'Shin_'+L,'Foot_'+L
 bone(th,'Pelvis',hip,(15,0,s*8))
 cube(th,'Thigh',(0,-6.6,0),(11.4,14.1,11.6),'cream',art=vined(north=dict(seed=21,n=2),east=dict(seed=22,n=2),south=dict(seed=23,n=2,span=(.5,1))) if s>0 else None)
 cube(th,'Hip joint',(-s*4,1.2,0),(5,4,7),'dark')
 bone(sh,th,k,(-15.5,0,s*1))
 drum(sh,'Knee axle',(0,0,1),2.9,12.6,'x','dark')
 for q in(1,-1):
  drum(sh,'Knee hub',(q*6.7,0,.6),3.06,1.52,'x','metal')
  cube(sh,'Knee bolt',(q*7.68,0,.6),(.85,2.12,2.12),'steel')
  cube(sh,'Knee flange',(q*4.7,-.4,-6.01),(1.08,6.12,2.55),'steel',(0,q*32,0))
 cube(sh,'Shin',(0,-8.8,.6),(11,13.4,11),'cream',art=vined(north=dict(seed=31,n=2),south=dict(seed=33,n=1),east=dict(seed=34,n=1)) if s>0 else vined(north=dict(seed=36,n=1,drop=.4,span=(.6,.9))))
 cube(sh,'Knee plate',(0,-.4,-6.2),(9.2,6.8,2.4),'metal')
 cube(sh,'Knee cap ridge',(0,3.1,-5),(7.2,1.4,3.4),'dark',art=ribs_x)
 rivets(sh,[(x,y,-7.6) for x in(-3.3,3.3) for y in(-2.3,1.6)])
 for x in(-2.4,2.4):cube(sh,'Knee hinge',(x,-.6,5.6),(2.2,4.6,3),'steel')
 bone(ft,sh,a,(0,0,0))
 cube(ft,'Ankle',(0,.9,.4),(9.6,3.4,9.6),'dark',art=ribs_x)
 cube(ft,'Boot',(0,-2.2,-1.4),(11.8,3.8,14.6),'metal')
 cube(ft,'Boot toe',(0,-1.2,-7.2),(10.4,2.4,4),'metal')
 for x in (-4.2,-2.1,0,2.1,4.2):
  cube(ft,'Toe cleat',(x,-3.04,-9.63),(1.84,1.23,1.12),'steel')
 cube(ft,'Toe brow',(0,-.31,-8.54),(10.25,1.24,1.54),'metal',(38,0,0))
 cube(ft,'Sole',(0,-4.5,-1.6),(13,1.8,17),'dark',art=ribs_x)
 for q in(1,-1):
  drum(ft,'Ankle hub',(q*6.1,0,.6),1.9,1.6,'x','steel')
  cube(ft,'Ankle bolt',(q*7,0,.6),(.6,1.2,1.2),'metal')

# --- arms
for s,L in((1,'R'),(-1,'L')):
 sh,ua,fa,pad='Shoulder_'+L,'UpperArm_'+L,'Forearm_'+L,'Pauldron_'+L
 bone(sh,'Chest',(s*16.5,66,-1))
 drum(sh,'Shoulder joint',(0,-1,0),4.4,9,'x','dark')
 bone(ua,sh,(s*22.9,66,-1),(-12,0,s*8.5))
 cube(ua,'Upper arm',(0,-9.8,0),(10.6,26.4,11.6),'cream',art=vined(north=dict(seed=41 if s>0 else 45,n=3,drop=.62),up=dict(seed=43,n=3),south=dict(seed=44,n=2 if s>0 else 1,drop=.7,top=.3),west=dict(seed=47,n=1,drop=.6),east=dict(seed=48,n=1,drop=.6)))
 # piston along the outside
 piston='Cylinder_'+L
 bone(piston,ua,at(ua,(s*6.2,-12,1)))
 cube(piston,'Piston head',(0,0,0),(2.4,4,5.4),'steel')
 cube(piston,'Piston sleeve',(0,-4.5,0),(2.6,7,3.8),'metal')
 cube(piston,'Gland',(0,-7.8,0),(2.76,1.1,3.98),'dark')
 rod='PistonRod_'+L
 bone(rod,piston,at(piston,(0,-8,0)))
 cube(rod,'Piston rod',(0,-.72,0),(1.8,7,2.4),'steel')
 cube(rod,'Clevis',(0,-3.92,0),(2.4,1.8,3.4),'metal')
 bone(pad,ua,at(ua,(s*2,2,0)))
 cube(pad,'Pauldron',(s*1.7,-2.6,0),(9,13.6,17.6),'metal')
 cube(pad,'Pauldron cap',(-s*2.2,3.2,0),(4.4,2.6,16),'metal')
 cube(pad,'Pauldron skirt',(s*3.4,-9.45,0),(5.8,1.2,14.4),'dark')
 for q in (-1,1):
  cube(pad,'Rolled edge',(s*5.8,-2.6,q*8.32),(1.74,13.46,1.76),'steel',(0,45,0))
  cube(pad,'Cap bevel',(s*1.7,3.82,q*8.34),(8.88,1.5,1.52),'metal',(45,0,0))
 for z in(-5.6,5.6):
  for y in(1.2,-5.8):spike(pad,(s*6.2,y,z),'x',s)
 cube(pad,'Pauldron boss',(s*6.9,-3,0),(1.8,4.85,4.85),'steel');cube(pad,'Pauldron boss bolt',(s*8,-3,0),(.85,2.65,2.65),'metal')
 rivets(pad,[(s*6.4,y,z) for y in(-8.2,2.9) for z in(-7.6,0,7.6)],1.1,.7,'x')
 for z in(-1,1):
  for y in(.6,-5.8):spike(pad,(s*1.4,y,z*8.8),'z',z,3.14,2.95)
 for z in(-4.4,4.4):spike(pad,(s*2,4.2,z),'y',1,3.22,4.14)
 e=at(ua,(0,-24.8,0))
 bone(fa,ua,e,(21,0,s*2))
 drum(fa,'Elbow drum',(0,.6,2.4),4.2,7.4,'x','steel')
 drum(fa,'Elbow core',(0,.6,2.4),2.8,12.2,'x','dark')
 drum(fa,'Elbow hub',(s*6.7,.6,2),3,1.8,'x','metal')
 cube(fa,'Elbow bolt',(s*7.9,.6,2),(.9,1.8,1.8),'steel')

# right: cannon
c='Forearm_R'
cube(c,'Elbow cuff',(0,-2.95,-.6),(10.6,2.9,10.8),'cream')
bone('Cannon',c,at(c,(0,-4,0)))
hs=vents('north',x=(1,-1),y=(3,12))
ring('Cannon','Housing',(0,-7.6,0),8,15.6,1.8,arts={0:hs})
# Recessed grille between two raised rails.
for x in (-2.77,2.77):
 cube('Cannon','Grille rim',(x,-7.6,-8.23),(.92,15.46,.72),'steel')
cube('Cannon','Air intake',(0,-7.55,-8.08),(4.88,10.7,.28),'void')
for i in range(6):
 cube('Cannon','Vent blade',(0,-3.27-1.73*i,-8.32),(4.8,.73,.76),'steel',(-18,0,0))
drum('Cannon','Housing cap',(0,-.6,0),7,1.4,'y','dark')
drum('Cannon','Housing floor',(0,-14.5,0),6.9,1.2,'y','dark')
for i in range(8):
 a=45*i;R=rot((0,a,0))
 for y in(-1.6,-13.7):cube('Cannon','Rivet',R@[0,0,-8.15]+[0,y,0],(1.1,1.1,.7),'steel',(0,a,0))
 if i in(2,6,4):cube('Cannon','Housing hatch',R@[0,0,-8.3]+[0,-7.6,0],(4.2,7,1),'steel',(0,a,0))
bone('CannonBarrel','Cannon',at('Cannon',(0,-15,0)))
g='CannonBarrel'
drum(g,'Barrel spindle',(0,-3.4,0),4.2,8.46,'y','dark')
for a in(0,90,180,270):
 R=rot((0,a,0));e=lambda v:R@np.array(v,float)
 for j in range(4):cube(g,'Heat coil',e([0,-1.3-j*1.6,-4.4]),(2.8,1.05,1.4),'coil',(0,a,0))
 for x in(-2.3,2.3):cube(g,'Strut',e([x,-3.6,-4.7]),(1.3,8.4-(a%180)/900,1.6),'steel',(0,a,0))
 cube(g,'Corner strut',rot((0,a+45,0))@[0,-3.6,-5.2],(2.6,8.24,1.6),'metal',(0,a+45,0))
mv=vents('north',x=(1,-1),y=(3,8))
ring(g,'Muzzle',(0,-12.1,0),7.9,10.2,1.9,arts={2:mv,6:mv})
drum(g,'Muzzle collar',(0,-7.65,0),6.6,1.04,'y','dark')
ring(g,'Muzzle liner',(0,-12.45,0),6.05,8.5,.7,'void')
drum(g,'Muzzle throat',(0,-9.31,0),5.48,1.48,'y','void')
ring(g,'Bore lip',(0,-16.98,0),7.78,.92,1.99,'steel')
for i in range(8):
 a=45*i
 cube(g,'Rifling',rot((0,a,0))@[0,-13,-5.35],(.94,7.2,.52),'dark',(0,a,0))
 if i in (2,6):
  for j in (-1.9,0,1.9):
   cube(g,'Cooling slot',rot((0,a,0))@[j,-12.1,-7.93],(.97,5,.21),'void',(0,a,0))

# left: forearm, fist and saw
f='Forearm_L'
cube(f,'Forearm',(0,-10.9,0),(11.4,17.6,11.8),'cream',art=vined(north=dict(seed=51,n=1,drop=.4,span=(.7,1)),west=dict(seed=53,n=1,drop=.5)))
cube(f,'Strap',(0,-12,0),(12.2,3.6,12.6),'dark')
for z in(1,-1):
 cube(f,'Strap plate',(-3.2,-12,z*6.7),(5.6,8.6,1.4),'metal');rivets(f,[(-3.2+x,-12+y,z*7.6) for x in(-1.8,1.8) for y in(-3.2,3.2)])
hd=at(f,(0,-20.4,0));bone('Hand_L',f,hd,(18,0,5))
cube('Hand_L','Palm',(0,-3.4,0),(10.8,7.2,11.4),'cream',art=vined(west=dict(seed=61,n=1)))
cube('Hand_L','Wrist',(0,.3,0),(8,2,8.6),'dark')
for i in range(4):
 z=-4.35+2.9*i;n=f'Finger{i+1}_L'
 bone(n,'Hand_L',at('Hand_L',(-3.4,-6.6,z)))
 bend=Rotation.from_matrix(B['Hand_L']['R']@rot((0,0,16))).as_euler('xyz',degrees=True)
 groups[-1]['rotation']=[0,0,16.];B[n]['R']=rot(bend)
 cube(n,'Finger',(0,-2.6,0),(3.96,6.18,2.82),'cream')
 bone(n.replace('_','Tip_'),n,at(n,(0,-5,0)),Rotation.from_matrix(B[n]['R']@rot((0,0,89+i*2))).as_euler('xyz',degrees=True))
 cube(n.replace('_','Tip_'),'Fingertip',(.1,-3.1,0),(3.72,6.8,2.72),'cream')
bone('Thumb_L','Hand_L',at('Hand_L',(5,-2.6,-3.4)),(14,0,36))
cube('Thumb_L','Thumb',(0,-2.4,0),(3.6,6,4),'cream')
bone('ThumbTip_L','Thumb_L',at('Thumb_L',(0,-5,0)),(14,0,-26))
cube('ThumbTip_L','Thumb tip',(0,-2.4,0),(3.3,5.4,3.7),'cream')
cube('Hand_L','Knuckle plate',(-2.2,-9,-6.9),(8,6.6,1.8),'metal')
cube('Hand_L','Knuckle guard',(-6,-9,-3),(1.6,6.4,8.8),'metal')
for x in(-4.2,-.2):spike('Hand_L',(x,-9,-7.6),'z',-1,2.6,2.8)

bone('SawMount',f,at(f,(-6.2,-13,0)),(21,-6,-2))
m='SawMount'
cube(m,'Gearbox bracket',(-.8,0,0),(3,8,10.4),'dark')
cube(m,'Gearbox',(-3.6,0,0),(3.6,9.6,10),'metal')
cube(m,'Gearbox wing',(-3.4,.6,0),(2.46,5.4,14),'metal')
cube(m,'Gear plate',(-5.8,0,0),(1.2,6.4,6.4),'steel');cube(m,'Gear cap',(-6.7,0,0),(1.1,3.8,3.8),'metal');cube(m,'Gear bolt',(-7.4,0,0),(.8,1.8,1.8),'steel')
rivets(m,[(-5.6,y,z) for y in(-3.9,3.9) for z in(-4,4)],1,.7,'x')
cube(m,'Motor',(-3.6,6.6,0),(3,5,5),'metal');cube(m,'Motor cell',(-5.2,6.8,0),(.6,1.8,1.8),'coil')
# Closed roller chain. Arc length parameter keeps both sprockets at the same speed.
radius=5.1
straight=7.1
half=straight+pi*radius
links=24
def chain_point(phase):
 lap=phase//half
 u=phase%half
 angle=max(0,u-straight)/radius
 y=min(u,straight)+radius*sin(angle)
 z=-radius*cos(angle)
 if lap%2:y,z=straight-y,-z
 return np.array([-3.6,1.35+y,z]),180*lap+np.degrees(angle)
for i in range(links):
 p,t=chain_point(i*2*half/links)
 n=f'Link_{i:02}'
 bone(n,m,at(m,p))
 cube(n,'Chain link',(0,0,0),(1.5 if i%2 else 2.3,2.12,1.4 if i%2 else 1.55),'steel' if i%2 else 'dark',(t,0,0))
 cube(n,'Chain pin',(-.85 if i%2 else -1.25,0,0),(.5 if i%2 else .62,.86,.86),'metal' if i%2 else 'steel',(t,0,0))
bone('SawBar',m,at(m,(-3.6,-3,0)))
cube('SawBar','Guide bar',(-1.7,-8,0),(1.1,17.6,4.4),'steel');cube('SawBar','Guide rib',(-2.4,-7.4,0),(.6,13,2),'metal')
cube('SawBar','Guide bar inner',(1.5,-8,0),(1,17.6,3.6),'dark')
cube('SawBar','Axle cap',(-2.6,-14.8,0),(1.2,2.6,2.6),'steel')
cube('SawBar','Lock nut',(-3.3,-14.8,0),(.56,1.3,1.3),'metal')
bone('SawBlade','SawBar',at('SawBar',(0,-14.8,0)))
def scored(img,w,h,f):
 # Each exposed sector of the disc shares the same radial grind marks.
 if f not in ('east','west'):return
 for j in range(h):
  for i in range(w):
   radius=np.hypot(i+.5-w/2,j+.5-h/2)
   base=(96,82,72) if radius>7.7 else (209,201,184) if radius>6.6 else (142,136,130) if radius>5.4 else (120,116,112)
   img[j][i]=shade(base,rng.randint(-10,10))
drum('SawBlade','Disc',(0,0,0),8.05,1.4,'x','blade',8,scored)
drum('SawBlade','Disc hub',(0,0,0),2.2,2.2,'x','steel')
for i in range(8):
 a=45*i
 cube('SawBlade','Rotor stud',rot((a,0,0))@[-.71,4.1,0],(.32,.76,.72),'dark',(a,0,0))
for i in range(20):
 a=18*i;R=rot((a,0,0))
 cube('SawBlade','Tooth',R@[0,8.33,.3],(.76-.06*(i%2),2.28,2.18),'tooth',(a+38,0,0))
 tip=R@[0,8.33,.3]+rot((a+38,0,0))@[0,1.03,-.61]
 cube('SawBlade','Cutting edge',tip,(.82,.58,1.06),'steel',(a+38,0,0))

# Close the small gaps between the collar rails behind the head.
cube('Chest','Neck backing',(0,28.49,F-1.33),(15.63,2.1,1.75),'void')
# Rails that stay inside the housing until the saw bar extends.
cube('SawBar','Slide rail',(-1.7,7.4,0),(.9,13.4,3.4),'metal')
cube('SawBar','Slide rail inner',(1.5,7.4,0),(.8,13.4,2.6),'dark')
from animate import animate
from supports import supports
animations=animate(groups,uid,chain_point,half,supports(groups,elements,roots))

# --- write
img=Image.fromarray(atlas);tex=D/'textures/mutant_iron_golem.png';img.save(tex)
buf=io.BytesIO();img.save(buf,'PNG')
model=dict(meta=dict(format_version='5.0',model_format='bedrock',box_uv=False),name=NAME,model_identifier='mutant_iron_golem',
 visible_box=[9,7,3],resolution=dict(width=SIZE,height=SIZE),elements=elements,groups=groups,outliner=roots,
 textures=[dict(name=tex.name,path=tex.as_posix(),relative_path='textures/'+tex.name,uuid=uid('texture'),id='0',width=SIZE,height=SIZE,uv_width=SIZE,uv_height=SIZE,
  source='data:image/png;base64,'+base64.b64encode(buf.getvalue()).decode())],animations=animations)
(D/(NAME+'.bbmodel')).write_text(json.dumps(model,allow_nan=False),encoding='utf8')

# --- report
lo=np.full(3,9e9);hi=-lo
by={u:b for b in B for u in B[b]['node']['children'] if isinstance(u,str)}
for e in elements:
 b=B[by[e['uuid']]];o=np.array(e['origin']);R=rot(e['rotation'])
 for c in np.ndindex(2,2,2):
  p=np.where(c,e['to'],e['from']);w=b['w']+b['R']@(o+R@(p-o)-b['o']);lo=np.minimum(lo,w);hi=np.maximum(hi,w)
print(len(elements),'cubes',len(groups),'bones; atlas rows',Y+H,'bounds',lo.round(2),hi.round(2))
