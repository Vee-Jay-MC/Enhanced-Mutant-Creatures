from pathlib import Path
from scipy.ndimage import gaussian_filter,map_coordinates
from scipy.spatial.transform import Rotation
# Rebuild the original UV layout, keeping the current project geometry.
source=Path(__file__).with_name('build.py').read_text().split('names={')[0]
exec(source.replace('max(1,round(a/12))','max(3,round(a/2.9))'))
target=D/(D.name+'.bbmodel')
model=json.loads(target.read_text())
original=np.asarray(Image.open(D/'textures/archer.png').convert('RGB')).astype('f')
atlas=np.zeros_like(original)+[43,38,33]
rng=np.random.default_rng(46)
objects={e['uuid']:e for e in model['elements']+model['groups']}
trans={}
def walk(nodes,R,t):
 for node in nodes:
  key=node if isinstance(node,str) else node['uuid']
  e=objects[key];o=np.array(e['origin'])
  r=R@Rotation.from_euler('xyz',e['rotation'],degrees=True).as_matrix()
  shift=t+R@o-r@o
  if isinstance(node,dict):walk(node['children'],r,shift)
  else:
   a,b=np.array(e['from']),np.array(e['to'])
   trans[key]=(r@((a+b)/2)+shift,r,(b-a)/2)
walk(model['outliner'],np.eye(3),np.zeros(3))
# Bake soft contact shadows from nearby bones, armor and bindings.
scale=3
offset=np.array([90,18,108])
grid=np.zeros((205,224,165),dtype='f')
for p,r,h in trans.values():
 c=p*scale+offset
 ext=abs(r)@(h*scale)+1
 sl=tuple(slice(int(l),int(u)+1) for l,u in zip(c-ext,c+ext))
 inside=(abs((np.moveaxis(np.mgrid[sl],0,-1)-c)@r)<=h*scale+.16).all(-1)
 grid[sl][inside]=1
ao=gaussian_filter(grid,3.8)
axes={'north':(-1,-2,-3),'south':(1,-2,3),'east':(-3,-2,1),'west':(3,-2,-1),'up':(1,3,2),'down':(1,-3,-2)}
lookup={id(f['uv']):e for e in m['elements'] for f in e['faces'].values()}
x=y=row=0
for w,h,c,face,uv in sorted(tiles,key=lambda t:-t[1]):
 if x+w>1024:x=0;y+=row;row=0
 X,Y,W,H=x*2,y*2,w*2,h*2
 x+=w;row=max(row,h)
 e=lookup[id(uv)];name=e['name'];key=e['uuid']
 assert objects[key]['name']==name
 rect=[X,Y,X+W,Y+H]
 if face=='up':rect=[X+W,Y+H,X,Y]
 if face=='down':rect=[X,Y+H,X+W,Y]
 objects[key]['faces'][face]['uv']=rect
 a=original[Y:Y+H,X:X+W]
 v,u=np.mgrid[:H,:W]
 edge=np.minimum.reduce([u,v,W-u-1,H-v-1])
 p,r,size=trans[key]
 U,V,L=axes[face]
 def vec(i):return r[:,abs(i)-1]*np.sign(i)
 points=p*scale+offset+vec(L)*(size[abs(L)-1]*scale+3.4)
 points=points+((u+.5)*2/W-1)[...,None]*vec(U)*size[abs(U)-1]*scale+((v+.5)*2/H-1)[...,None]*vec(V)*size[abs(V)-1]*scale
 shade=map_coordinates(ao,points.transpose(2,0,1),order=1)
 noise=rng.normal(size=(H,W))
 coarse=gaussian_filter(noise,2.6)*8
 grain=gaussian_filter(noise,(3,.6))*4
 # Retain the older mottling and oxidation, replacing the inked perimeter with material wear.
 inset=a[np.clip(v,2,H-3),np.clip(u,2,W-3)].copy()
 base=inset*.72+gaussian_filter(inset,(1.2,1.2,0))*.28
 if c in 'bhd':
  base=base*[.91,.90,.875]+[5,4,5]
  base+=(grain*2.1+coarse*3+noise*1.6)[...,None]
  base-=np.maximum(coarse-1,0)[...,None]*[3,6,9]
 elif c in 'si':
  steel=base.mean(2)
  rust=np.clip((base[:,:,0]-base[:,:,2]-7)/43,0,1)
  base=steel[...,None]*[.79,.84,.88]+rust[...,None]*[30,-4,-26]
  base+=(noise*4+grain*2.2+coarse*5)[...,None]
  base+=((edge==0)*(14+noise*6))[...,None]
  base+=((noise>2.1)*24)[...,None]
 elif c in 'lwu':
  base=base*[.82,.88,.96]+[3,2,3]+(noise*3+grain*3+coarse*3)[...,None]
  base+=((edge==0)*8)[...,None]
 elif c in 'af':base=base*.87+noise[...,None]*2
 elif c=='k':base[:]=[23,22,21]
 if c not in 'etjk':
  dark=np.clip(shade-.13,0,.65)*.77
  dark+=np.exp(-edge/1.65)*.105
  base*=1-dark[...,None]
 else:
  if c=='e':base[:]=[46,187,184]
  if c=='j':base[:]=[132,238,224]
  if c=='t':base*=.72
 atlas[Y:Y+H,X:X+W]=base
assert y+row==615
path=D/'textures/archer_weathered.png'
Image.fromarray(np.clip(atlas,0,255).astype('uint8')).save(path)
model['resolution']=dict(width=2048,height=2048)
model['textures'][0].update(name=path.name,path=path.as_posix(),relative_path='textures/'+path.name,width=2048,height=2048,uv_width=2048,uv_height=2048,source='data:image/png;base64,'+base64.b64encode(path.read_bytes()).decode())
target.write_text(json.dumps(model))
print(len(trans),'cubes')
