from pathlib import Path
import json,glob,uuid,copy
from audit import m,items,getboxes,boxes,ids,audit,uvcheck
from contacts import contacts,owners
import numpy as np
target=Path(glob.glob('*.bbmodel')[0])
def coords():
 getboxes()
 return {u:np.concatenate([p,r.flatten(),h]) for u,(p,r,h,n) in zip(ids,boxes)}
base=coords()
groups={a['name']:a for a in m['groups']}
nodes={}
def visit(node):
 if isinstance(node,dict):
  nodes[node['uuid']]=node
  for a in node['children']:visit(a)
visit(m['outliner'][0])
def node(n):return nodes[groups[n]['uuid']]
def kids(n):return node(n)['children']
def pos(x,y,z):return [round(v/15,5) for v in (-x,1048-y,-z)]
def center(item):
 x,y,z=item['origin'];return round(-15*x),round(1048-y*15),round(-z*15)
def pivot(n,*p):groups[n]['origin']=pos(*p)
def new(n,parent,*p):
 assert n not in groups
 key=str(uuid.uuid5(uuid.NAMESPACE_URL,'mutant.rig.'+n))
 g=dict(name=n,uuid=key,origin=pos(*p),rotation=[0,0,0])
 m['groups'].append(g);groups[n]=items[key]=g
 nodes[key]=dict(uuid=key,children=[])
 kids(parent).append(nodes[key])
def move(n,src,dest):
 kids(src).remove(node(n));kids(dest).append(node(n))
def transfer(src,dest,names,where=lambda x,y,z:True):
 for u in kids(src)[:]:
  if isinstance(u,str) and items[u]['name'] in names.split('|') and where(*center(items[u])):
   kids(src).remove(u);kids(dest).append(u)
def wrap(n,src,bone,*p):
 new(bone,src,*p);move(n,src,bone)
def rename(a,b):
 groups[b]=groups.pop(a);groups[b]['name']=b
if 'Chest' in groups:raise RuntimeError('Already rigged')
# Keep bind rotations and world transforms untouched by adding neutral parent bones.
pivot('Pelvis',0,690,0);pivot('Spine',0,646,0)
new('Lumbar','Spine',0,616,0)
new('Chest','Lumbar',0,556,0)
for el in kids('Spine')[:]:
 if el==node('Lumbar'):continue
 dest='Chest'
 if isinstance(el,str) and items[el]['name'] in ('Vertebra','Process','Transverse','Disc'):
  y=center(items[el])[1]
  if y>616:continue
  if y>556:dest='Lumbar'
 kids('Spine').remove(el);kids(dest).append(el)
new('Neck','Chest',0,320,48)
transfer('Chest','Neck','Neck')
move('Skull','Chest','Neck')
pivot('Skull',0,272,97)
pivot('Mandible',0,334,139)
transfer('Skull','Mandible','Jaw hinge|Jaw rail')
new('Crest','Neck',0,208,94)
transfer('Skull','Crest','Dorsal ridge|Cranial arch',lambda x,y,z:z<90)
new('Eyes','Skull',0,295,227)
for s,side in [(-1,'R'),(1,'L')]:
 new('Eye_'+side,'Eyes',35*s,295,230)
 transfer('Skull','Eye_'+side,'Afterglow|Soul light|Spark',lambda x,y,z:x*s>0)
 shoulder='Shoulder_'+side;arm='UpperArm_'+side;fore='Forearm_'+side
 wrap(arm,'Chest',shoulder,s*67,314,27)
 transfer('Chest',shoulder,'Clavicle|Scapula',lambda x,y,z:x*s>0)
 pivot(arm,s*166,337,27)
 pad='Pauldron_'+side;horn='Tusk_'+side
 wrap(pad,arm,'Armor_'+side,s*166,337,27)
 move(horn,arm,'Armor_'+side)
 new('Skirt_'+side,pad,s*192,367,23)
 transfer(pad,'Skirt_'+side,'Lower lame|Skirt welt|Upper lame|Upper welt|Leather stud')
 # Elbow rotation is preserved, wrist twist is in the local forearm frame.
 roll='Twist_'+side
 new(roll,fore,s*225,557,0)
 for el in kids(fore)[:]:
  if el!=node(roll):
   kids(fore).remove(el);kids(roll).append(el)
 if side=='R':
  wrap('Crossbow',roll,'Hand_R',-228,742,0)
  transfer(roll,'Hand_R','Bone collar',lambda x,y,z:y>700)
 else:
  pivot('Hand_L',225,693,0)
  new('Thumb_L','Hand_L',196,706,23)
  new('ThumbTip_L','Thumb_L',181,737,32)
  transfer('Hand_L','Thumb_L','Thumb');transfer('Hand_L','ThumbTip_L','Thumb tip')
  for i,digit in enumerate(('Index','Middle','Outer')):
   y=777-i*4;z=24-23*i
   a=digit+'_L';b=digit+'Mid_L';c=digit+'Tip_L'
   new(a,'Hand_L',237-i*5,733,z);new(b,a,234-i*5,y,z);new(c,b,212-i*5,y+23,z)
   for part,dest in [('Finger',a),('Knuckle',b),('Claw',c)]:
    transfer('Hand_L',dest,part,lambda X,Y,Z:abs(Z-z)<4)
 thigh='Thigh_'+side;shin='Shin_'+side;foot='Foot_'+side
 pivot(thigh,s*82,692,0);pivot(shin,s*103,839,56);pivot(foot,s*101,967,18)
 new('Ball_'+side,foot,s*101,1014,40)
 transfer(foot,'Ball_'+side,'Metatarsal')
 new('Toes_'+side,'Ball_'+side,s*101,1029,83)
 transfer(foot,'Toes_'+side,'Toe')
wrap('Quiver','Chest','QuiverMount',-62,373,-94)
rename('Lock and stock','Stock');rename('Draw cord','Bowstring');rename('Bolt assembly','Bolt')
new('Latch','Stock',-228,668,25)
transfer('Stock','Latch','Latch|Latch bar')
for s,side in [(-1,'R'),(1,'L')]:
 new('Cord_'+side,'Bowstring',-228+s*189,834,61)
 transfer('Bowstring','Cord_'+side,'Twisted cord|Serving|Center serving',lambda x,y,z:(x+228)*s>0)
# Descriptive ordering, with animated controls above their rigid geometry.
def order(tree):
 tree.sort(key=lambda el:isinstance(el,str))
 for el in tree:
  if isinstance(el,dict):order(el['children'])
order(m['outliner'])
assert all(kids(n) for n in groups)
assert len(groups)==len(m['groups'])
after=coords()
assert len(ids)==len(set(ids))==len(m['elements']) and base.keys()==after.keys()
assert all(np.allclose(base[u],after[u],atol=1e-8,rtol=0) for u in after)
print(len(groups),'bones, bind geometry identical')
def pose(rot):
 original=copy.deepcopy([g['rotation'] for g in m['groups']])
 for n,delta in rot.items():groups[n]['rotation']=[a+b for a,b in zip(groups[n]['rotation'],delta)]
 getboxes()
 return original
def restore(original):
 for g,r in zip(m['groups'],original):g['rotation']=r
def test(rot):
 original=pose(rot)
 P,R,H=map(np.array,zip(*[b[:3] for b in boxes]))
 E=(abs(R)@H[:,:,None])[:,:,0]
 pairs=np.argwhere(np.triu((abs(P[:,None]-P)<=E[:,None]+E+.001).all(2),1))
 components=[{i} for i in range(len(boxes))]
 for i,j in pairs:
  p,r,h,n=boxes[i];q,s,k,l=boxes[j]
  axes=np.vstack([r.T,s.T,np.cross(r.T[:,None],s.T).reshape(-1,3)])
  if np.all(abs(axes@(p-q))<=abs(axes@r)@h+abs(axes@s)@k+.0001):
   both=components[i]|components[j]
   for t in both:components[t]=both
 parts=sorted(set(map(frozenset,components)),key=len)
 print('Disconnected',[(len(c),[boxes[i][3] for i in list(c)[:4]]) for c in parts[:-1]])
 restore(original)
poses=[dict(Thigh_L=[32,0,0],Thigh_R=[-23,0,0],Shin_L=[-49,0,0],Shin_R=[-12,0,0],Foot_L=[18,0,0],Foot_R=[-12,0,0],Ball_L=[12,0,0],Toes_R=[25,0,0],UpperArm_L=[-24,0,-9],UpperArm_R=[22,0,8],Forearm_L=[35,0,0],Lumbar=[4,-8,0],Chest=[2,-8,2],Skull=[0,15,0],QuiverMount=[3,0,2]),dict(Shoulder_R=[6,0,3],UpperArm_R=[42,0,4],Armor_R=[-26,0,-2],Forearm_R=[11,0,0],Hand_R=[-3,0,0],Crossbow=[1,0,0],UpperArm_L=[35,0,-18],Forearm_L=[32,0,0],Twist_L=[0,16,0],Hand_L=[10,0,5],Index_L=[0,0,22],Middle_L=[0,0,18],Outer_L=[0,0,15],Thumb_L=[0,0,-9],Chest=[0,12,0],Neck=[-6,0,0],Skull=[3,-15,0],Mandible=[-22,0,0])]
for p in poses:test(p)
if __name__=='__main__' and __import__('sys').argv[-1]=='save':
 target.write_text(json.dumps(m))
if __name__=='__main__' and __import__('sys').argv[-1]=='preview':
 anim=dict(name='rig_check',uuid=str(uuid.uuid4()),loop='hold',length=2,animators={})
 for n in sorted(set(poses[0])|set(poses[1])):
  frames=[]
  for i,angles in enumerate([{},*poses]):
   frames.append(dict(channel='rotation',time=i,interpolation='linear',uuid=str(uuid.uuid4()),data_points=[dict(zip('xyz',map(str,angles.get(n,[0,0,0]))))]))
  anim['animators'][groups[n]['uuid']]=dict(name=n,type='bone',keyframes=frames)
 assert not m['animations']
 m['animations']=[anim]
 target.write_text(json.dumps(m))
