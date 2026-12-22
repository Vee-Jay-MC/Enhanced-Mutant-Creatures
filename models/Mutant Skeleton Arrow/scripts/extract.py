from pathlib import Path
import json,uuid,base64,io,itertools,math
from PIL import Image
D=Path(__file__).resolve().parents[1]
source=D.parent/'Mutant Skeleton Archer'/'Mutant Skeleton Archer.bbmodel'
src=json.loads(source.read_bytes())
def key(n):return str(uuid.uuid5(uuid.NAMESPACE_URL,'mutant.projectile.'+n))
def find(nodes,u):
 for node in nodes:
  if isinstance(node,dict):
   if node['uuid']==u:return node['children']
   found=find(node['children'],u)
   if found:return found
bolt=next(g for g in src['groups'] if g['name']=='Bolt')
ids=find(src['outliner'],bolt['uuid'])
elements=[e for e in src['elements'] if e['uuid'] in ids]
assert len(elements)==len(ids)==30
atlas=Image.open(io.BytesIO(base64.b64decode(src['textures'][0]['source'].split(',')[1]))).convert('RGB')
m=dict(meta=src['meta'],name=D.name,model_identifier='mutant_skeleton_arrow',groups=[],elements=elements,outliner=[],animations=[],visible_box=[6,2,0])
def group(name,parent,pivot,rot=[0,0,0]):
 u=key(name);m['groups'].append(dict(uuid=u,name=name,origin=pivot,rotation=rot))
 children=[];parent.append(dict(uuid=u,children=children));return children
root=group('root',m['outliner'],[0,0,0])
body=group('projectile',root,[0,0,0],[90,0,0])
head=group('broadhead',body,[0,2.4,0])
shaft=group('shaft',body,[0,0,0])
flight=group('fletching',body,[0,24.2,0])
tiles=[]
for e in elements:
 e['uuid']=key(e['uuid'])
 n=e['name']
 section=flight if n=='Split flight' else shaft if n in ('Ash shaft','Collar') else head
 section.append(e['uuid'])
 # The block contact point is slightly behind the tip.
 for prop in ['origin','from','to']:
  e[prop]=[round(x-o,6) for x,o in zip(e[prop],[15.2,-1.2,-5.2])]
 for f in e['faces'].values():
  x,y,X,Y=f['uv']
  tile=atlas.crop((min(x,X),min(y,Y),max(x,X),max(y,Y)))
  tiles.append((tile,f,x>X,y>Y))
W=256
while True:
 x=y=row=0;placements=[]
 for tile,f,rx,ry in sorted(tiles,key=lambda t:-t[0].height):
  w,h=tile.size
  if x+w>W:x=0;y+=row;row=0
  placements.append((x,y,tile,f,rx,ry))
  row=max(row,h);x+=w
 if y+row<=512 and all(x+t.width<=W for x,y,t,*_ in placements):break
 W*=2
H=1<<(y+row-1).bit_length()
out=Image.new('RGBA',(W,H))
for x,y,tile,f,rx,ry in placements:
 w,h=tile.size
 out.paste(tile,(x,y))
 f['uv']=[x+w if rx else x,y+h if ry else y,x if rx else x+w,y if ry else y+h]
 assert tile.tobytes()==out.crop((x,y,x+w,y+h)).convert('RGB').tobytes()
path=D/'textures'/'mutant_skeleton_arrow.png'
out.save(path)
m['resolution']=dict(width=W,height=H)
m['textures']=[dict(name=path.name,path=path.as_posix(),relative_path='textures/'+path.name,uuid=key('texture'),id='0',width=W,height=H,uv_width=W,uv_height=H,source='data:image/png;base64,'+base64.b64encode(path.read_bytes()).decode())]
(D/(D.name+'.bbmodel')).write_text(json.dumps(m))
print(W,H,len(elements),len(tiles))
