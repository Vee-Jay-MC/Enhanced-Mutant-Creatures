from pathlib import Path
import json,uuid,base64,math,random
from PIL import Image
import numpy as np
random.seed(34)
D=Path(__file__).resolve().parents[1]
N=256
im=Image.new('RGB',(N,N),'#281f1b')
m=dict(meta=dict(format_version='5.0',model_format='bedrock',box_uv=False),name=D.name,model_identifier='mutant_skeleton_archer',resolution=dict(width=N,height=N),elements=[],groups=[],outliner=[],textures=[],animations=[])
def uid():return str(uuid.uuid5(uuid.NAMESPACE_URL,'archer'+str(len(m['groups']))+'_'+str(len(m['elements']))))
def pos(p):return [round(a/15,5) for a in (-p[0],1048-p[1],-p[2])]
def group(name,p,parent=None,r=(0,0,0)):
 u=uid();m['groups'].append(dict(name=name,origin=pos(p),rotation=r,uuid=u))
 c=[];(m['outliner'] if parent is None else parent).append(dict(uuid=u,children=c));return c
palette={
'b':'888883  a5a59e bbbcb5 ccccC5 dadbd4 e6e6df',
'd':'696863 85847f 999991 aaa9a0 b5b5ad c1bfb6',
'h':'93866b ab9b7e c4b493 dacbad ebdfc4 f6efd9',
's':'373940 50535b 70737a 92979c b9bfc1 e1e6e3',
'i':'27262c 393940 4c4d53 62656e 898f94 a7aaaf',
'l':'351e16 512e1b 724024 90552c a76b38 c48a4e',
'w':'261810 422516 5d361e 764827 915c33 a86d3e',
'a':'3d4853 637580 91a6b1 b3cbd6 d7e5e6 efffff',
'f':'656364 919598 b4babc d5d9d5 e8e9e1 fffff2',
'u':'674320 86582e aa733a c68e50 dfb575 f5d996',
'k':'121114','t':'08333c','e':'1ddacb','j':'97fff1'}
palette={k:[tuple(bytes.fromhex(v)) for v in colors.split()] for k,colors in palette.items()}
tiles=[]
def tile(w,h,c,face):
 W,H=[max(1,round(a/12)) for a in (w,h)]
 uv=[0]*4;tiles.append((W,H,c,face,uv));return dict(texture=0,uv=uv)
def paint():
 x=y=row=0
 for W,H,c,face,uv in sorted(tiles,key=lambda t:-t[1]):
  if x+W>N:x=0;y+=row;row=0
  assert y+H<=N,(y,H)
  uv[:]=[x,y,x+W,y+H]
  if face=='up':uv[:]=[x+W,y+H,x,y]
  if face=='down':uv[:]=[x,y+H,x+W,y]
  n=names[id(uv)]
  if n in ('Steel band','Lower trim','Lip','Horn mount','Jaw rail','Receiver'):c='i'
  if n in ('Bolt','Pin','Rivet','Stud'):c='s'
  if n=='Bowstring':c='f'
  if n in ('Shaft','Bolt shaft','Stock','Rail'):c='w'
  if n=='Disc':c='d'
  if n=='Dorsal ridge':c='h'
  if n=='Leather edging':c='w'
  if n=='Recurve':c='h'
  offset=random.randrange(6)
  for v in range(H):
   for q in range(W):
    r=random.random()
    tone=2 if r<.23 else 4 if r>.86 else 3
    if c in 'bdh':
     if H>=4 and v==0 and n not in ('Cranium','Skull','Toe'):tone-=1
     if W>=4 and q==W-1 and r<.6:tone-=1
     if n=='Cranium':
      if v==H-1 or (face=='north' and v==H-4 and q not in (0,W-1)):tone-=1
      if face=='north' and (q,v) in [(1,1),(2,1),(2,2),(W-2,3),(W-3,3)]:tone=2
     if n in ('Toe','Finger','Knuckle','Metatarsal','Vertebra','Plateau') and v==H-1:tone-=1
     if n in ('Point','Tip','Taper','Ivory bend'):tone+=1
    elif c in 'si':
     tone=3 if r>.23 else 2
     if (q+v+offset)%8 in (1,2):tone+=1
     if H>2 and v==0:tone=4+int(r>.6)
     if H>2 and v==H-1:tone=1
     if W>3 and q==0:tone=min(5,tone+1)
     if W>3 and q==W-1:tone=1
     if n in ('Bolt','Rivet','Stud','Pin'):tone=5 if face=='north' else 2
     if n=='Weathered plate' and face in ('north','south'):
      tone=['45544443','34333332','33334332','23344332','23443322','23333221','12222111'][min(v,6)][min(q,7)]
      tone=int(tone)
    elif c in 'lw':
     if W>=3 and q in (0,W-1):tone-=1
     if H>=3 and v==H-1:tone=1
     if n in ('Harness','Shoulder belt','Sling','Rear belt','Binding','Arm wrap','Bracer') and W>=3:
      tone=1 if q in (0,W-1) and H>W else tone
      if H>W and q==1 and v%3==1:tone=4
     if n in ('Shaft','Bolt shaft','Rail','Stock'):tone=3 if (q+offset)%3 else 2
     if n=='Leather winding':tone=3 if v==0 else 1
    elif c=='a':tone=2 if q<W//2 else 4
    elif c=='f':tone=4 if r>.2 else 3
    colors=palette[c]
    im.putpixel((x+q,y+v),colors[max(0,min(len(colors)-1,tone))])
  x+=W;row=max(row,H)
 print('Atlas rows',y+row)
def box(g,n,p,size,c='b',r=(0,0,0),o=None):
 u=uid();g.append(u);w,h,d=size
 faces={f:tile(*( (w,h) if f in ('north','south') else (d,h) if f in ('east','west') else (w,d)),c,f) for f in ['north','south','east','west','up','down']}
 a=pos(p);m['elements'].append(dict(type='cube',name=n,uuid=u,origin=pos(o or p),rotation=r,faces=faces,box_uv=False,to=[round(t+s/30,5) for t,s in zip(a,size)],**{'from':[round(t-s/30,5) for t,s in zip(a,size)]}))
def rod(g,n,A,B,w,d,c='b',extra=3):
 x,y,z=[b-a for a,b in zip(A,B)]
 box(g,n,[(a+b)/2 for a,b in zip(A,B)],(w,math.hypot(x,y,z)+extra,d),c,(math.degrees(math.atan2(z,math.hypot(x,y))),0,-math.degrees(math.atan2(x,y))))
root=group('Root',(0,1048,0));hips=group('Pelvis',(0,680,0),root)
body=group('Spine',(0,664,0),hips)
for i in range(12):
 y=661-i*30;z=max(0,(555-y)*.23)
 box(body,'Vertebra',(0,y,z),(43,27,54),'b' if i%2 else 'd')
 box(body,'Disc',(0,y-15,z),(37,6,46),'i')
 box(body,'Process',(0,y,z-32),(21,18,25))
 if i>1:box(body,'Transverse',(0,y,z),(61,12,24),'d')
box(hips,'Sacrum',(0,696,0),(85,32,57))
for s in [-1,1]:
 def pt(x,y,z):return (s*x,y,z)
 def bar(g,n,a,b,w,d,c='b'):rod(g,n,pt(*a),pt(*b),w,d,c)
 def cube(g,n,x,y,z,w,h,d,c='b',ang=0):box(g,n,pt(x,y,z),(w,h,d),c,(0,0,s*ang))
 cube(hips,'Ilium',66,634,-23,58,42,34,'d')
 bar(hips,'Iliac arch',(40,633,3),(61,615,3),16,46)
 bar(hips,'Hip ridge',(53,614,3),(92,614,3),16,55)
 bar(hips,'Pelvic floor',(57,678,17),(29,700,17),23,34)
 bar(hips,'Rear fork',(51,660,-32),(39,712,-29),28,28)
 bar(hips,'Pelvic bridge',(0,641,-20),(55,634,-20),32,33,'d')
 bar(hips,'Acetabulum',(41,691,0),(85,694,0),38,44,'d')
 cube(hips,'Crest',88,636,3,20,58,63)
 bar(hips,'Arch',(91,655,17),(51,673,17),20,34)
 bar(hips,'Socket',(52,669,12),(36,717,12),30,46)
 cube(hips,'Rim',70,618,-14,41,15,42)
 side='R' if s<0 else 'L'
 leg=group('Thigh_'+side,pt(77,689,0),hips)
 shin=group('Shin_'+side,pt(102,841,61),leg)
 foot=group('Foot_'+side,pt(100,970,14),shin)
 bar(leg,'Femur',(80,689,0),(103,818,58),57,58)
 cube(leg,'Ball',84,693,2,62,34,61,'b',-9)
 box(leg,'Binding',pt(92,751,28),(63,31,66),'l',(24,0,-s*9))
 box(leg,'Condyle',pt(102,813,55),(74,41,71),'b',(18,0,-s*8))
 cube(shin,'Knee',104,840,94,36,46,25)
 cube(shin,'Plateau',103,858,52,81,32,68)
 for a,w in [(88,36),(132,21)]:bar(shin,'Tibia' if w>20 else 'Fibula',(a,861,57),(a-3,967,17),w,53)
 box(foot,'Iron cuff',pt(101,965,18),(90,41,85),'s',(-13,0,0))
 for a in [71,130]:cube(foot,'Stud',a,972,62,10,10,7,'i')
 cube(foot,'Heel',101,1014,12,79,68,71)
 for j in [-1,0,1]:
  a=101+j*30
  box(foot,'Metatarsal',pt(a,1020,61),(26,38,58),'b',(13,0,0))
  cube(foot,'Toe',a,1035,109-abs(j)*6,25,26,55)
 for i in range(4):
  y=401+i*39;x=120-i*4;z=29-i*10
  rib=group('Rib_'+side+str(i+1),pt(0,y,z-80),body)
  bar(rib,'Back',(13,y-15,z-82),(x,y+4,z-60),21,21)
  bar(rib,'Flank',(x,y+4,z-60),(x-7,y+22,z+70),22,22)
  if i<3:bar(rib,'Costal arch',(x-7,y+22,z+70),(17,y-4,z+83),22,21)
  else:
   bar(rib,'Floating rib',(x-7,y+22,z+70),(61,y+30,z+76),22,22)
   bar(rib,'Curve',(61,y+30,z+76),(43,y+4,z+80),22,22)
   bar(rib,'Root',(43,y+4,z+80),(17,y-4,z+83),21,22)
  bar(rib,'Joint',(16,y-4,z+83),(16,y,z+50),21,20)
 bar(body,'Clavicle',(12,313,42),(166,311,29),33,53)
 bar(body,'Upper rib',(55,368,109),(111,343,95),19,22)
 bar(body,'Upper flank',(111,344,95),(109,306,-20),21,21)
 bar(body,'Upper arch',(109,308,-20),(37,276,-6),22,27)
 bar(body,'Sternocostal joint',(53,367,108),(13,368,92),20,24)
 bar(body,'Collar',(37,276,-6),(7,281,27),24,27)
 bar(body,'Scapula',(34,320,-28),(122,406,-31),49,28,'d')
 bar(body,'Harness',(13,459,116),(107,399,119),35,15,'l')
 bar(body,'Shoulder belt',(107,402,118),(122,285,76),33,20,'l')
 bar(body,'Over shoulder',(121,288,78),(112,281,-47),33,16,'l')
 bar(body,'Rear belt',(112,281,-47),(103,385,-80),33,17,'l')
 cube(body,'Buckle',106,398,130,44,33,16,'s',-31)
 cube(body,'Buckle tongue',106,394,139,29,27,5,'l',-31)
 for a,y in [(105,393),(111,368)]:cube(body,'Rivet',a,y,143 if y==393 else 119,9,9,10,'u')
bar(body,'Sling',(109,386,-84),(-83,504,-67),32,15,'l')
rod(body,'Sternum',(0,372,115),(0,533,89),42,54)
box(body,'Breastplate',(0,477,127),(44,113,18),'s',(-14,0,0))
for y in [444,516]:box(body,'Bolt',(0,y,139-(y-477)*.25),(13,12,9),'i')

head=group('Skull',(0,307,87),body)
box(head,'Cranium',(0,267,150),(132,119,151))


box(head,'Central cleft',(0,342,226),(5,12,5),'k')
box(head,'Maxilla',(0,334,202),(70,24,46))
box(head,'Oral cavity',(0,350,180),(103,50,66),'k')
for s in [-1,1]:
 cube(head,'Cheek joint',55,311,163,18,36,69,'d')
 cube(head,'Orbit',35,294,228,42,31,7,'k',3)
 cube(head,'Afterglow',32,296,232,32,22,3,'t')
 cube(head,'Soul light',31,296,235,17,10,4,'e')
 cube(head,'Spark',29,296,238,12,8,3,'j')
 cube(head,'Nasal',5,316,228,10,19,5,'k',-22)
 cube(head,'Incisor gap',18,342,226,5,12,4,'k')
 cube(head,'Jaw hinge',53,339,139,19,60,32,'i')
 cube(head,'Jaw rail',53,369,181,18,26,104,'s')
jaw=group('Mandible',(0,334,128),head)
box(jaw,'Iron chin',(0,380,227),(117,26,20),'s')
for a in [-51,-18,18,51]:box(jaw,'Fang',(a,362,227),(15,23 if abs(a)>25 else 17,19),'s')
rod(body,'Neck',(0,319,48),(0,268,102),55,50)
for i,(y,z) in enumerate([(245,232),(211,219),(188,184),(182,137),(189,92),(215,44),(247,8),(286,-23),(319,-52)]):
 box(head,'Dorsal ridge',(0,y,z),(25,42 if i==0 else 35,24),'h',(min(85,13*max(0,i-2)),0,0))
for s in [-1,1]:
 side='R' if s<0 else 'L'
 arm=group('UpperArm_'+side,pt(169,340,28),body)
 bar(arm,'Shoulder joint',(149,330,30),(191,364,22),58,66,'d')
 pad=group('Pauldron_'+side,pt(192,343,23),arm,(0,0,s*31))
 cube(pad,'Leather mantle',192,379,23,107,87,140,'l')
 cube(pad,'Shell',192,331,23,108,100,150,'l')
 cube(pad,'Crown',192,280,23,103,13,111,'s')
 for f in [-1,1]:
  cube(pad,'Weathered plate',192,327,23+f*77,92,89,9,'s')
  cube(pad,'Leather edging',151,329,23+f*81,10,79,7,'l')
  cube(pad,'Leather edging',233,329,23+f*81,10,79,7,'l')
  cube(pad,'Lower trim',192,373,23+f*84,114,17,13,'s')
  cube(pad,'Rivet',227,373,23+f*92,10,10,6,'i')
  cube(pad,'Skirt',192,404,23+f*69,95,34,17,'l')
  cube(pad,'Lip',191,289,23+f*72,92,12,25,'i')
 for a in [137,247]:
  cube(pad,'Steel band',a,324,23,18,116,171,'s')
  cube(pad,'Bolt',a,365,110,9,10,6,'i')
 cube(pad,'Horn mount',197,272,28,52,14,57,'i')
 horn=group('Tusk_'+side,pt(233,288,28),arm)
 bar(horn,'Ivory base',(233,295,28),(254,250,28),33,35,'h')
 bar(horn,'Ivory bend',(254,255,28),(249,236,28),25,28,'h')
 bar(horn,'Taper',(249,238,28),(246,215,28),19,21,'h')
 bar(horn,'Point',(246,217,28),(242,196,28),10,12,'h')
 if s==1:
  bar(horn,'Spur',(260,335,24),(289,304,23),22,25,'h')
  bar(horn,'Tip',(289,307,23),(296,276,24),13,15,'h')
 bar(arm,'Humerus',(186,385,21),(222,532,-7),52,56)
 cube(arm,'Arm wrap',196,423,14,68,34,70,'l',-16)
 cube(arm,'Elbow',223,523,-4,69,31,65,'b',-15)
 cube(arm,'Elbow pin',222,539,15,24,34,44,'d',-12)
 if s==-1:right_arm=arm
 if s==1:
  fore=group('Forearm_L',(223,534,-4),arm,(14,0,-9))
  for a in [204,247]:cube(fore,'Radius',a,620,0,28,157,46)
  cube(fore,'Bracer',225,619,0,88,58,73,'l')
  cube(fore,'Iron facing',225,619,39,83,50,8,'s')
  for x in [197,253]:
   for y in [606,632]:cube(fore,'Stud',x,y,45,11,11,8,'i')
  hand=group('Hand_L',(225,693,0),fore)
  cube(hand,'Palm',225,715,0,69,54,64)
  bar(hand,'Thumb',(196,706,23),(181,737,32),22,24)
  bar(hand,'Thumb tip',(181,737,32),(177,776,38),21,24)
  for i in range(3):
   z=24-23*i;y=777-i*4
   bar(hand,'Finger',(237-i*5,733,z),(234-i*5,y,z),32,21)
   bar(hand,'Knuckle',(234-i*5,y,z),(212-i*5,y+23,z),24,20)
   bar(hand,'Claw',(212-i*5,y+23,z),(192-i*4,y+29,z),19,18)
ridge=[(0,242,233),(0,202,223),(0,200,142),(0,208,94),(0,230,55),(0,268,15),(0,311,-29),(0,353,-53)]
for a,b in zip(ridge,ridge[1:]):
 rod(head,'Cranial arch',a,b,21,19,'h')
box(body,'Thoracic core',(0,392,39),(52,131,97),'d')
box(body,'Quiver clip',(-62,373,-75),(46,42,55),'w')
box(body,'Lower clip',(-31,480,-78),(42,30,57),'w')
q=group('Quiver',(-52,432,-133),body,(0,0,-17))
for y,w,h,d,c in [(432,89,234,80,'w'),(327,103,34,91,'s'),(475,101,34,90,'l'),(535,93,42,85,'s'),(309,80,5,70,'k')]:box(q,'Case',(-52,y,-123),(w,h,d),c)
for i in [-1,0,1]:
 x=-37+i*30;y=139+abs(i)*22
 arrow=group('Arrow_'+str(i+2),(x,314,-123),q,(i*6,0,i*2))
 box(arrow,'Shaft',(x,(y+315)/2,-123),(11,315-y,11),'w')
 for j in [-1,1]:
  for k in range(3):box(arrow,'Vane',(x+j*14,y+16+16*k,-123),(25,15,4),'f',(0,0,j*29))
fore=group('Forearm_R',(-224,531,0),right_arm,(38,0,0))
for x in [-254,-205]:box(fore,'Ulna',(x,658,0),(34,250,55))
for y in [620,766]:box(fore,'Bone collar',(-229,y,0),(101,34,72),'h')
for x in [-255,-202]:box(fore,'Radius head',(x,553,0),(40,46,64))
rod(fore,'Oversized spur',(-259,656,-21),(-269,472,-38),32,36,'h')
box(fore,'Bone knob',(-269,472,-38),(42,42,47),'h')
for y in [655,730]:
 rod(fore,'Spur',(-267,y,-25),(-304,y-39,-48),22,22,'h')
 rod(fore,'Point',(-304,y-39,-48),(-311,y-73,-55),11,13,'h')
bow=group('Crossbow',(-228,761,0),fore,(-1,0,0))
box(bow,'Stock',(-228,830,23),(75,228,63),'w')
for y in range(790,887,22):box(bow,'Leather winding',(-228,y,22),(80,19,66),'l')
box(bow,'Rail',(-228,815,57),(24,310,15),'w')
box(bow,'Trigger',(-228,662,18),(23,37,91),'i')
box(bow,'Receiver',(-228,928,24),(86,78,75),'i')
for s in [-1,1]:
 def bp(x,y,z=24):return (-228+s*x,y,z)
 for a,b in [((0,929),(72,920)),((72,923),(132,895)),((132,895),(171,841)),((171,841),(201,827))]:rod(bow,'Recurve',bp(*a),bp(*b),33,36,'h')
 for x,y in [(83,918),(102,909),(121,900),(177,839)]:box(bow,'Lashing',bp(x,y),(17,44,44),'w',(0,0,s*23))
 for x,y in [(89,936),(121,917)]:rod(bow,'Barb',bp(x,y),bp(x+13,y+28),13,14,'h')
 rod(bow,'Bowstring',bp(179,836,55),bp(0,666,65),6,6,'u')
 box(bow,'Track',bp(29,928,65),(25,74,19),'s')
 for y in [908,944]:box(bow,'Pin',bp(29,y,77),(9,10,6),'i')
 for y in [608,632,656]:box(bow,'Fletching',bp(13,y,70),(25,20,6),'f',(0,0,s*33))
box(bow,'Bolt shaft',(-228,795,71),(13,442,13),'w')
box(bow,'Socket',(-228,986,71),(16,52,16),'a')
for s in [-1,1]:
 rod(bow,'Blade bevel',(-228+s*22,1002,71),(-228+s*3,1088,71),9,11,'a')
 rod(bow,'Wing',(-228+s*24,1001,71),(-228+s*16,1042,71),10,13,'a')
for i in range(10):box(bow,'Broadhead',(-228,1007+9*i,71),(43-i*4,10,10),'a')
box(bow,'Blade ridge',(-228,1040,77),(9,87,5),'f')
names={id(f["uv"]):e["name"] for e in m["elements"] for f in e["faces"].values()}
paint()
path=D/'textures'/'archer_vanilla.png';im.save(path)
m['textures']=[dict(name=path.name,path=path.as_posix(),relative_path='textures/archer_vanilla.png',uuid=uid(),id='0',width=N,height=N,uv_width=N,uv_height=N,source='data:image/png;base64,'+base64.b64encode(path.read_bytes()).decode())]
target=D/(D.name+'.bbmodel')
old=json.loads(target.read_text())
m=json.loads(json.dumps(m))
assert [{k:v for k,v in e.items() if k!='faces'} for e in m['elements']]==[{k:v for k,v in e.items() if k!='faces'} for e in old['elements']]
assert m['groups']==old['groups'] and m['outliner']==old['outliner']
old.update({k:m[k] for k in ('textures','resolution','elements')})
target.write_text(json.dumps(old))
