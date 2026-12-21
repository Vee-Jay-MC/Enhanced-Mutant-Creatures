from PIL import Image
from pathlib import Path
import json,random,math,uuid,base64
from math import sin,cos,radians
random.seed(32)
root=Path(__file__).resolve().parents[1]
uid=lambda:str(uuid.uuid4())
M=dict(meta=dict(format_version='5.0',model_format='free',box_uv=False),name='Mutant Zombie',resolution=dict(width=512,height=512),elements=[],groups=[],outliner=[],textures=[])
atlas=Image.new('RGBA',(512,512))
pal=dict(skin='62873b',dark='3c5826',light='78994a',shirt='078a8b',hem='096364',pants='504581',sole='797b5f',void='100b21',rot='21152f',horn='483453',edge='674973',violet='9924bd',pink='ed49ff',shine='ffceff',tooth='e0dbb9',mouth='290e27',gum='803467')
# Pixel motifs in local face coordinates. Left edge of each half-chest is the shoulder.
marks=dict(K='void',n='midnight',b='bruise',v='violet',m='magenta',p='pink',W='shine',t='sea',a='aqua',d='hem',r='rot',u='stain',g='dark',l='light',o='tooth',h='horn',e='edge',j='gum',f='ivory',q='denim')
pal.update(skin='709447',light='8aa958',dark='49672d',shirt='0b898b',hem='075659',pants='554d91',sole='818563',void='0b0817',rot='1b1228',horn='42324e',edge='665370',violet='8127ae',pink='fa65ff',shine='fff1ff',midnight='1c2037',bruise='47205b',magenta='c338df',sea='117275',aqua='23b9b5',stain='594569',ivory='ffbde0',denim='342e60')
patterns={
'collar':"""
.KKKnKKnnaaat
.nKKKbnKnaat.
a.nnbpmKna...
aa.nbvKKK....
.aKKKnKKK....
a..nmpbKK....
.av.nvKKK....
a..a.bKnK....
..a.nmKKK....
""",
'bib':"""
...a.nKKKKKKK.
a.v..bmpKKKKK.
.a.nnbmvKKKKK.
..a..vbnKKKKK.
...ankKKKKKKK.
.t..nKKKKKKKK.
.tn..bKKKKKKK.
..Kb..nKKKKKK.
...nK..nKKKKK.
...Kn..tKKnKK.
..nK...d.KKKK.
...bv....t.KKK
...Kn......dKK
....b.......nK
...tn........K
....K.......dn
...nKn....n..t
.KKKmpb..nK...
..nvmKKKKK....
..KKK...t.....
...r..........
....t.........
""".replace('ank','anK'),
'sleeve':"""
t.dnnKKKKnn.
..nKKKnbKKnt
.dnKKbmvKn..
.nKKKnbKKt..
tnnKKKKn....
..nKKnt.....
..tKn.......
..d...nK....
.....nKKK...
....nKKKn...
...nKnbKKt..
""",
'upper':"""
...nKKbK..
...KbbK...
..bvr.....
..bu.K....
..u..b....
.....u....
..........
..........
..........
..........
""",
'arm':"""
...........
...........
...........
.K.........
..n...b....
n..K.......
Kn..nK..r..
KKnnKKK....
nKKKKKKb...
vbnnKKKKn..
mvvmpvbK...
nKKKmvKK...
KKKbvKn....
tnKbv......
...bv......
...vb......
""",
'outer':"""
............
...n....n...
..nKK..b....
.nKKKnKKK...
.KKbKKKKKn..
nKKvKnKnbK..
KKKKKKKbKKKn
nKKKnnKKKKKK
KKnbvmpmvbKK
vmpmvbKKbvmv
nKKKKKKKbKKK
.KKnKKbnKKKt
...nKb..Kn..
....bv...b..
....u....u..
............
""",
'spine':"""
..nKKKnKK....
.nKKKKKKKn...
a.nKbmKKnK...
...nKKKKKK...
....tKnbvKn..
t......KmpKK.
...tn..KnvmKK
....Kn.KKKvKK
..nKKKKKKKbmK
...nnKKKKKvpK
...t..nKKvmKK
.......KKbKKK
.....t.KKKKnK
.......tnKKKK
.........KnKK
...........KK
..........nKK
...........Kb
...........nK
............K
............K
............b
""",
'rib':"""
vmppffffoof
vmpWfffoooo
bmpffffoooh
""",
'crystal':"""
ehhh
hhrh
rhhe
hrbr
rbvr
rrbr
""",
'eye':"""
Kbbbk
bvmvb
vmWpv
bmpmb
rbvbr
""".replace('k','K')}
patterns={key:v.strip().splitlines() for key,v in patterns.items()}
def motif(key,x,y):
 rows=patterns[key]
 return marks.get(rows[y][x]) if 0<=y<len(rows) and 0<=x<len(rows[y]) else None
def paint(n,f,x,y,w,h,side,k,pattern):
 front=f=='north'
 outer=(side>0 and f=='east') or (side<0 and f=='west')
 u=x if (side>0)==front else w-1-x
 t=min(x,w-1-x)
 if n=='Barrel chest' and f=='south':
  if 8<=y<18 and abs(t-((y-8)//2+3))<=1:return 'midnight' if y%3==0 else 'void'
  if 10<=y<19 and t==8+(y-10)//2:return 'violet' if y%4==0 else 'bruise'
 if n=='Barrel chest':
  if front:return motif('bib',t,y)
  if f=='south':return motif('spine',t,y)
  if f=='up':return motif('collar',t,y//2)
 if n=='Pectoral' and front:
  a=motif('bib',u,y+2)
  if side<0 and 2<=y<=11:
   path=[3,4,4,5,5,5,6,6,7,8][y-2]
   if u==path:return marks['bvmpvvmvmb'[y-2]]
   if abs(u-path)<=2:return 'void' if abs(u-path)==2 else 'bruise'
  if side>0 and y in (2,3,4,5,6) and u==6:return marks['mpvbb'[y-2]]
  return a
 if n in ('Collar','Trapezius'):
  return motif('collar',u if n=='Collar' else t,y%9)
 if n in ('Sleeve','Deltoid'):
  if y==2 and u==5:return 'pink'
  return motif('sleeve',u,y if f!='up' else y//2)
 if n=='Biceps' and f not in ('up','down'):return motif('upper',u,y-8)
 if n=='Forearm':
  if front or f=='south':return motif('arm',u,y)
  if outer:return motif('outer',x,y)
 if n=='Palm':
  if front and y<5:return motif('arm',u,12+y) if y<3 else 'stain' if u==3 else None
  if outer and y<4 and x in (2,6):return 'violet' if y==0 else 'stain'
 if n=='Iris':return 'magenta'
 if n=='Growth':return motif('outer',x+1,y+3)
 if n=='Crystal 2':
  if y==int(h*.68) and x==w//2:return 'magenta'
  if y>h*.65:return 'rot'
  return 'edge' if x==0 else 'horn'
 if n=='Crystal 3':return 'horn' if x==0 else 'edge'
 if n in ('Claw','Thumb claw','Claw tip','Knuckle'):
  if x==w//2 and y==h//2:return 'violet' if n!='Knuckle' else 'rot'
  return 'horn' if x==0 else k
 if n=='Rib ridge':return motif('rib',min(10,int(x*11/w)),min(2,int(y*3/h)))
 if n=='Exposed rib':return 'magenta' if x<w*.45 else 'gum'
 if n=='Skull' and front:
  if y in (5,6) and 2<=t<10:return 'light'
  if 9<=y<=12 and 2<=t<=7:return 'dark'
  if y>12 and t>=8:return 'dark'
 if n=='Waistband' and y<2+t%3 and t<4:return 'denim'
 if n=='Ripped denim':
  if f in ('up','down'):return None
  if y==3 and u in (5,6):return 'denim'
  if y==4 and u==5 and side<0:return 'skin'
  return torn(u,y,w,h)
 if n in ('Vertebra','Branch'):
  if f=='south' and t==1 and 1<=y<=3:return ['violet','pink','magenta'][y-1]
  return random.choice(['void','void','rot','midnight'])
 if n=='Sole' and y==h-1 and x%4<2:return 'sole'
 return pattern(x,y,w,h) if pattern else None
X=Y=H=0
def tile(w,h,k,pattern,n,f,side):
 global X,Y,H
 w,h=max(1,round(w)),max(1,round(h))
 if X+w>512:X=0;Y+=H;H=0
 assert Y+h<=512
 H=max(H,h)
 patches={}
 for y in range(h):
  for x in range(w):
   c=paint(n,f,x,y,w,h,side,k,pattern)
   c=c or k
   d=random.choice([-12,-6,-4,0,0,0,4,6,10]) if c not in ('shine','pink') else 0
   if min(x,y,w-x-1,h-y-1)==0 and min(w,h)>3:d-=5
   if c in ('skin','shirt','pants','hem','dark','sole','sea','light'):
    d=d*.57+patches.setdefault((x//2,y//3),random.randint(-10,9))
    if f not in ('up','down'):
     d+=round(11-21*y/max(h-1,1))
     if n in ('Biceps','Shin','Palm','Finger','Waistband','Thigh') and y<2:d-=15
     if n in ('Barrel chest','Collar','Sleeve','Pectoral') and y<9:d+=16
     if n=='Forearm':d+=9
     if n=='Biceps':d-=9
     if n=='Sole' and y==h-1:d-=10
   atlas.putpixel((X+x,Y+y),tuple(max(0,min(255,v+round(d))) for v in bytes.fromhex(pal[c]))+(255,))
 uv=[X,Y,X+w,Y+h];X+=w
 return uv
def group(n,p,parent=None):
 u=uid();M['groups'].append(dict(name=n,uuid=u,origin=p,rotation=[0]*3))
 g=dict(uuid=u,children=[]);(parent['children'] if parent else M['outliner']).append(g);return g
def box(g,n,p,size,k,r=(0,0,0),art={},scale=1):
 if n in ('Rib ridge','Tooth','Fang','Exposed rib'):scale=2
 x,y,z=p;w,h,d=size;u=uid();faces={}
 for f,a,b in [('north',w,h),('south',w,h),('east',d,h),('west',d,h),('up',w,d),('down',w,d)]:
  uv=tile(a*scale,b*scale,k,art.get(f,art.get('*')),n,f,1 if x>0 else -1)
  if f=='up':uv=uv[2:]+uv[:2]
  faces[f]=dict(uv=uv,texture=0)
 M['elements'].append(dict(name=n,type='cube',uuid=u,from_=[] ,to=[a+b/2 for a,b in zip(p,size)],origin=p,rotation=list(r),faces=faces,box_uv=False))
 e=M['elements'][-1];e['from']=[a-b/2 for a,b in zip(p,size)];del e['from_']
 g['children'].append(u)
def part(g,p,r):
 a,b,c=map(radians,r)
 def add(n,q,size,k,art={},scale=1,tilt=(0,0,0)):
  x,y,z=q
  x,y=x*cos(c)-y*sin(c),x*sin(c)+y*cos(c)
  x,z=x*cos(b)+z*sin(b),z*cos(b)-x*sin(b)
  y,z=y*cos(a)-z*sin(a),y*sin(a)+z*cos(a)
  box(g,n,[v+t for v,t in zip(p,(x,y,z))],size,k,[v+t for v,t in zip(r,tilt)],art,scale)
 return add
def scar(x,y,w,h):
 t=abs(x-(w-1)*.5+round(sin(y*1.3)))
 if t<=.6 and y%7 in (1,2,3):return 'pink' if y%7==2 else 'violet'
 if t<1.8 or t<3.5 and y%4==1:return random.choice(['void','rot','void'])
def chest(x,y,w,h):
 t=abs(x-(w-1)/2)
 a=abs(t-(9-y*.41+round(sin(y*.85))))
 if y<15 and a<2.4 or y<6 and t<10:
  if a<.8 and y%6 in (1,2,3):return 'pink' if y%6==2 else 'violet'
  return random.choice(['rot','void','void','horn'])
 if abs(x-5)+abs(y-19)<3:return 'pink' if (x,y)==(5,19) else 'void'
 if 6<y<19 and abs(t-10+round(sin(y)))<1.4 and y%6!=0:return 'void' if y%5 else 'violet'
 if t<1 and y>13:return 'hem'
def torn(x,y,w,h):
 if y>h-1-([2,3,1,1,2,0,2,3,1,2,1,0][x%12]):return 'skin'
 if y==h-1-([2,3,1,1,2,0,2,3,1,2,1,0][x%12]):return 'dark'
def spike(add,p,l,w,r):
 x,y,z=p;a,b,c=map(radians,r)
 for i,(t,h,s,k) in enumerate([(0,.26,1.55,'void'),(.21,.25,1.18,'rot'),(.56,.8,1,'horn'),(.91,.21,.86,'edge')]):
  v=l*t
  add('Crystal '+str(i),(x-v*sin(c),y+v*cos(c)*cos(a),z+v*cos(c)*sin(a)),(w*s,l*h,w*s),k,tilt=r)
body=group('Hips',[0,24,0])
box(body,'Waistband',[0,25,0],[18,7,11],'pants')
box(body,'Torn shirt',[0,30,-.5],[17,6,11],'hem',art={'south':scar})
for j in range(5):
 box(body,'Frayed hem',[4+j*.84,29-j*.87,-6],[2.7,1.7,1],'void',art={'north':scar})
box(body,'Blight',[5,28,-6.6],[1.3,.75,.4],'violet')
torso=group('Chest',[0,31,0],body)
T=part(torso,(0,43,-4),(-26,0,0))
T('Barrel chest',(0,0,0),(27,22,16),'shirt',{'north':chest,'south':scar,'up':scar})
T('Trapezius',(0,12,1),(21,5,14),'shirt',{'*':scar})
for s in (-1,1):
 T('Collar',(s*9,10,-5),(8,8,7),'shirt',{'north':scar,'up':scar})
 T('Pectoral',(s*6.7,3,-8),(13.3,12,1.4),'shirt',{'north':lambda x,y,w,h:chest(x+(14 if s<0 else 0),y+2,27,22)})
# A stepped tear in the shirt, with three individually jointed costal arcs
pal.update(marrow='9d536f',bone='ffebc1',shade='d49e8b',crest='fff9dd',socket='3a102c',tissue='681f47',rootbone='c27592')
cage=group('Exposed rib cage',[-9,35,-10],torso)
R=part(cage,(0,43,-4),(-26,0,0))
for x,y,w,h in [(-9.65,-6.5,7.7,6.8),(-5.55,-6.2,1.2,4.6),(-4.9,-5.7,.85,2.6),(-10.65,-3,5.6,1.5),(-9.8,-9.75,5.4,1.35)]:
 R('Torn edge',(x,y,-8.1),(w,h,.44),'void')
for x,y,w,h in [(-9.6,-6.35,6.65,5.9),(-6.1,-6,1.4,4.1),(-10.6,-3.6,4.2,1.55),(-10,-9.25,3.8,1.4)]:
 R('Rib cavity',(x,y,-8.34),(w,h,.19),'socket',{'north':lambda x,y,w,h: 'tissue' if x in (0,w-1) else 'mouth' if (x+y)%3 else 'void'})
for x,y in [(-5.4,-5.7),(-6.2,-7.8),(-12.3,-3.3),(-11,-9.55)]:
 R('Infected tissue',(x,y,-8.53),(.8,1.3,.4),'bruise',{'north':lambda x,y,w,h:'magenta' if y==1 else None},scale=2)
arcs=[
 [(-13.28,-3.12,-8.38),(-11.75,-3.62,-9.65),(-9,-3.92,-10.05),(-6.95,-3.87,-9.76),(-5.95,-4.54,-9.17)],
 [(-13.32,-5.14,-8.35),(-11.67,-5.87,-9.76),(-8.91,-6.32,-10.24),(-6.68,-6.18,-9.85),(-5.28,-5.63,-9.13)],
 [(-13.22,-7.49,-8.3),(-11.65,-8.35,-9.55),(-9.7,-8.82,-9.93),(-7.94,-8.63,-9.68),(-6.76,-7.91,-9.04)]]
for i,points in enumerate(arcs):
 bone=group('Rib '+str(i+1),[-13,36-i*2,-10],cage)
 rib=part(bone,(0,43,-4),(-26,0,0))
 for j,(start,end) in enumerate(zip(points,points[1:])):
  dx,dy,dz=[b-a for a,b in zip(start,end)]
  center=[(a+b)/2 for a,b in zip(start,end)]
  length=math.hypot(dx,dy,dz)
  yaw=math.degrees(math.atan2(-dz,dx))
  roll=math.degrees(math.asin(dy/length))
  def ivory(x,y,w,h):
   if j==0 and x>w//2:return 'rootbone' if y<h-1 else 'marrow'
   if j==3 and x==0:return 'shade'
   return 'crest' if y==0 else 'shade' if y==h-1 else 'bone'
  rib(['Anchor','Arch','Shaft','Cartilage'][j],center,(length+.27,[1.4,1.3,1.16,.89][j],1.06 if j<3 else .88),'bone',{'north':ivory,'down':lambda *a:'shade','up':lambda *a:'crest'},scale=3,tilt=(0,yaw,roll))
back=group('Spinal growth',[0,45,4],torso)
B=part(back,(0,43,-4),(-26,0,0))
for i in range(7):
 y=12-i*3.5
 B('Vertebra',(0,y,8),(10-i*1.15,4,3),'void',{'south':scar})
 spike(B,(0,y,9),5-i*.38,1.9,(65,0,0))
for s in (-1,1):
 for i in range(4):
  B('Branch',(s*(3+i*3),3+i*2,8),(5.6,7,2.5),'rot',{'south':scar},tilt=(0,0,-s*30))
  B('Vein',(s*(2.6+i*2.9),2+i*2,9.7),(1.9,1.5,.7),'violet' if i!=2 else 'pink')
  spike(B,(s*(4+i*3),4+i*2,9),5.4,1.9,(54,0,-s*35))
 for x,l in [(5,4),(11,8.5),(8.6,5)]:
  spike(T,(s*x,13.4,0),l,1.95,(10,0,-s*(x-4)*2.8))
spike(T,(0,14,0),6.6,2,(8,0,0))
for s,label in [(1,'Right'),(-1,'Left')]:
 leg=group(label+' thigh',[s*6,23,0],body)
 L=part(leg,(s*8,20,-1), (14,0,s*21))
 L('Thigh',(0,-1,0),(8.7,11,9),'skin')
 L('Ripped denim',(0,.15,0),(9.1,10,9.4),'pants',{'*':torn})
 shin=group(label+' shin',[s*9.8,14,-2],leg)
 K=part(shin,(s*10,8,-1),(-9,0,s*3))
 K('Shin',(0,0,0),(8.5,12.7,9),'skin')
 box(shin,'Foot',[s*10,2.3,-2.1],[8.6,4.6,11.2],'skin')
 box(shin,'Sole',[s*10,1.7,-2.25],[8.75,3.4,11.7],'sole')
 arm=group(label+' shoulder',[s*14,49,-4],torso)
 A=part(arm,(s*19,44,-3),(-11,0,s*23))
 A('Deltoid',(-s*3.7,4.4,0),(8,10,11.8),'shirt',{'north':scar,'up':scar})
 A('Biceps',(0,-2,0),(10,17,11),'skin',{'north':lambda x,y,w,h:scar(x,y,w,h) if y<10 else None})
 A('Sleeve',(0,4,0),(12.2,11,13),'shirt',{'north':scar,'east':scar,'west':scar,'up':scar,'south':scar})
 for i in range(3):
  spike(A,(s*4.8,8-i*3.5,-2+i),[6.5,5,3.6][i],1.9,(0,0,-s*(75+12*i)))

 fore=group(label+' elbow',[s*24,34,-1],arm)
 F=part(fore,(s*26,27,-4),(21,0,s*12))
 F('Forearm',(0,0,0),(11.3,15.6,12),'skin')
 F('Growth',(s*5.4,0,0),(2.6,9,9),'rot',{'*':scar})
 for i in range(3):
  spike(F,(s*5.7,3-i*3.3,-2+i*2),[5,3.4,3][i],2,(0,0,-s*(65+i*15)))
 hand=group(label+' wrist',[s*28,20,-7],fore)
 P=part(hand,(s*29,16,-9),(26,0,s*13))
 P('Palm',(0,0,0),(9.8,7.4,9),'skin')
 P('Thumb',(-s*5.7,-.2,-1.3),(3.6,6,4),'skin',tilt=(0,0,-s*55))
 P('Thumb joint',(-s*7.8,-2,-1.8),(3,3.5,3.4),'dark',tilt=(0,0,-s*30))
 P('Thumb claw',(-s*8,-2.8,-2),(2.7,3.8,3),'rot',tilt=(0,0,s*12))
 for i in range(3):
  x=s*(30.1+i*.73);z=-14.8+i*3.22;y=10.7-i*.62
  digit=group(label+' finger '+str(i+1),[x,y+3,z],hand)
  D=part(digit,(x,y,z),(13,0,-s*6))
  D('Joint',(0,3.4,0),(4.5,2.8,3),'skin')
  D('Finger',(0,0,0),(4.6,7,3.05),'skin')
  D('Knuckle',(s*1.4,2,0),(2.3,2.8,3.13),'horn')
  D('Crook',(-s*1.3,-4,0),(4.2,3.8,3),'dark',tilt=(0,0,-s*43))
  D('Claw',(-s*3.7,-5.2,0),(4,2.45,2.65),'rot',tilt=(0,0,s*28))
  D('Claw tip',(-s*5.4,-4.3,0),(1.55,1.85,2.2),'horn',tilt=(0,0,s*28))
head=group('Head',[0,51,-13],torso)
N=part(head,(0,49,-19),(-4,0,0))
N('Neck',(0,0,5),(11,10,7),'dark')
N('Skull',(0,.8,0),(10.4,10.6,10.5),'skin',scale=2)
for s in (-1,1):
 N('Cheek',(s*4,-3.4,-.1),(2.3,3,10.4),'dark')
 N('Socket',(s*2.55,.05,-5.32),(3.3,2.6,.46),'void')
 N('Iris',(s*2.55,-.13,-5.6),(2.55,1.88,.24),'violet')
 N('Glow',(s*2.55,-.13,-5.76),(1.65,1.38,.2),'pink')
 N('Pupil',(s*2.55,-.13,-5.9),(1.02,1.05,.15),'shine')
 N('Lower lid',(s*2.55,-1.24,-5.45),(2.5,.35,.25),'light')
 N('Brow',(s*2.56,1.65,-5.65),(4.25,1.14,1.45),'skin',tilt=(0,0,s*14))
N('Mandible',(0,-4.85,-.2),(7.6,1.9,9.6),'dark')
N('Maw',(0,-4.25,-5),(6.35,4.7,1),'mouth')
N('Throat',(0,-4,-5.55),(5,3.3,.18),'void')
N('Jaw',(0,-5.95,-.8),(7.7,1.6,9.65),'dark')
N('Tongue',(0,-4.97,-5.72),(4.4,.9,.23),'bruise')
N('Tongue highlight',(-.75,-4.99,-5.88),(1.45,.42,.23),'violet')
N('Lip',(0,-5.84,-5.75),(6,1,.55),'gum')
for i in range(5):
 x=(i-2)*1.21
 h=[1.6,.8,1,.7,1.5][i]
 N('Fang',(x,-2-h/2,-5.85),(.67,h,.65),'tooth')
 N('Tooth',(x,-5.25,-5.98),(.59,.85,.55),'tooth')
for s in (-1,1):
 N('Venom glint',(s*1.65,-6.43,-6.45),(.47,1.05,.12),'pink')
 N('Venom pool',(s*1.63,-5.77,-6.15),(1.65,.65,.45),'magenta')
 N('Venom',(s*1.65,-7.5,-6.16),(.61,3.9,.5),'magenta')
 N('Drop',(s*1.65,-10.2,-6.16),(.49,.65,.5),'pink')
from spacing import separate_faces
separate_faces(M)
png=root/'textures'/'mutant.png'
atlas.save(png)
M['textures']=[dict(name=png.name,path=png.as_posix(),relative_path='textures/mutant.png',uuid=uid(),id='0',width=512,height=512,uv_width=512,uv_height=512,source='data:image/png;base64,'+base64.b64encode(png.read_bytes()).decode())]
(root/'Mutant Zombie.bbmodel').write_text(json.dumps(M,separators=(',',':')))
print(len(M['elements']),Y+H)

