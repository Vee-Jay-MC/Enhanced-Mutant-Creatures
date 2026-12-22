from pathlib import Path
from PIL import Image
import json,random,uuid,base64,math
base=Path(__file__).resolve().parents[2]
src=(base.parent/'scripts/export_addon.py').read_text()
import re
exec(src[src.index('def bone_name'):src.index('def export_animations')].replace('identifier=ID','identifier=None'))
def make(name):
 d=base/('Mutant Skeleton '+name)
 ident='mutant_skeleton_'+name.lower()
 N=256 if name=='Harpoon' else 64
 im=Image.new('RGBA',(N,N))
 random.seed(25)
 def key(k):return str(uuid.uuid5(uuid.NAMESPACE_URL,ident+str(k)))
 m=dict(name=d.name,model_identifier=ident,meta=dict(format_version='5.0',model_format='bedrock',box_uv=False),resolution=dict(width=N,height=N),groups=[dict(name='root',origin=[0,0,0],rotation=[0,0,0],uuid=key('root'))],outliner=[dict(uuid=key('root'),children=[])],elements=[],animations=[])
 tiles=[]
 colors=dict(steel=(106,116,121),edge=(183,193,192),iron=(66,69,73),bone=(216,198,163),wood=(103,63,38),rope=(154,119,79))
 def box(n,x,y,z,w,h,l,c,angle=0):
  p=[x,y,z];sizes=[w,h,l];u=key(len(m['elements']));faces={}
  for f in ['north','south','east','west','up','down']:
   a,b=(w,h) if f in ('north','south') else (h,l) if f in ('east','west') else (w,l)
   if f in ('east','west'):a,b=b,a
   uv=[];tiles.append((max(2,round(a*3)),max(2,round(b*3)),uv,c,f));faces[f]=dict(texture=0,uv=uv)
  m['elements'].append(dict(name=n,type='cube',uuid=u,origin=p,rotation=[0,angle,0],faces=faces,box_uv=False,to=[v+r/2 for v,r in zip(p,sizes)],**{'from':[v-r/2 for v,r in zip(p,sizes)]}))
  m['outliner'][0]['children'].append(u)
 def beam(n,x,z,X,Z,w,h,c,y=0):
  box(n,(x+X)/2,y,(z+Z)/2,w,h,math.hypot(x-X,z-Z)+.09,c,math.degrees(math.atan2(X-x,Z-z)))
 if name=='Harpoon':
  box('Oak core',0,0,18,1.7,1.7,21,'wood')
  box('Forged socket',0,0,9,2.65,2.6,6,'iron')
  for z in (6.4,11.8,26.8):box('Iron band',0,0,z,3,3,.8,'steel')
  for i in range(5):box('Cord winding',0,0,13+i*.7,2.2,2.2,.62,'rope',0)
  for z in [23,24,25]:box('Hemp wrap',0,0,z,2.32,2.32,.91,'rope')
  for i in range(7):box('Broad blade',0,0,-1+i*1.23,1+i*.78,1.15+i*.08,1.25,'steel')
  for s in [-1,1]:
   beam('Sharpened bevel',s*.23,-1.52,s*3.32,7.5,.63,1.28,'edge')
   beam('Fluke',s*2,5.7,s*5.8,11.3,1.83,1.75,'steel')
   beam('Gaff',s*5.8,10.8,s*5.65,14.6,1.37,1.46,'iron')
   beam('Hook point',s*5.8,14.3,s*4.1,16.1,.72,.96,'edge')
   beam('Bone barb',s*.65,9.2,s*2.77,12.4,.95,1.1,'bone')
   box('Tail fin',s*1.68,0,24,1,.65,4.7,'bone',s*16)
   box('Eye side',s*1.56,0,30,.8,1.1,4,'steel')
   box('Spine ridge',0,s*.89,4,.71,.56,8,'iron')
   box('Rivet',0,s*1.25,5.3,.82,.35,.85,'edge',45)
  for z in [28,32]:box('Eye bridge',0,0,z,3.95,1.14,.78,'iron')
 else:
  for s in [-1,1]:
   box('Flat link',s*.94,0,-2,.56,.58,3.47,'steel')
   box('Upright link',0,s*.94,-6,.58,.56,3.47,'iron')
  for z in [-.28,-3.72]:
   box('Flat end',0,0,z,2.4,.62,.56,'iron')
   box('Upright end',0,0,z-4,.62,2.4,.56,'steel')
 x=y=row=0
 for w,h,uv,c,f in sorted(tiles,key=lambda t:-t[1]):
  if x+w>N:y+=row;x=row=0
  assert y+h<=N
  uv[:]=[x,y,x+w,y+h] if f not in ('up','down') else [x+w,y+h,x,y]
  for j in range(h):
   for i in range(w):
    light=random.randrange(-11,12)+(22 if i==0 or j==0 else -22 if i==w-1 or j==h-1 else 0)
    if c=='wood':light+=8*math.sin(i*3)
    im.putpixel((x+i,y+j),tuple(int(col+light) for col in colors[c]))
  x+=w;row=max(row,h)
 path=d/'textures'/(ident+'.png');im.save(path)
 m['textures']=[dict(name=path.name,path=path.as_posix(),relative_path='textures/'+path.name,uuid=key('texture'),id='0',width=N,height=N,uv_width=N,uv_height=N,source='data:image/png;base64,'+base64.b64encode(path.read_bytes()).decode())]
 geo=export_geometry(m,ident,bounds=(6,6,0) if name=='Harpoon' else (2,2,0))
 (d/'exports'/(ident+'.geo.json')).write_text(json.dumps(geo,indent=2))
 (d/(d.name+'.bbmodel')).write_text(json.dumps(m))
 print(geo['minecraft:geometry'][0]['description'])
for name in ['Harpoon','Chain']:make(name)
