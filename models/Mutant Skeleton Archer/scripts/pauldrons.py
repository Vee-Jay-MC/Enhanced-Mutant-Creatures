from pathlib import Path
from scipy.ndimage import gaussian_filter
import io
exec(Path(__file__).with_name('build.py').read_text().split("root=group(")[0].replace('max(1,round(a/12))','max(3,round(a/3.1))'))
target=D/(D.name+'.bbmodel')
m=json.loads(target.read_text())
atlas=Image.open(io.BytesIO(base64.b64decode(m['textures'][0]['source'].split(',')[1]))).convert('RGB')
def uid():return str(uuid.uuid5(uuid.NAMESPACE_URL,'archer.forge.'+str(len(tiles))))
nodes={}
def visit(tree):
 for row in tree:
  if isinstance(row,dict):
   nodes[row['uuid']]=row['children']
   visit(row['children'])
visit(m['outliner'])
parts={g['name']:nodes[g['uuid']] for g in m['groups']}
old=set()
for n in ('Pauldron_R','Pauldron_L','Tusk_R','Tusk_L'):
 old.update(parts[n]);parts[n].clear()
m['elements']=[e for e in m['elements'] if e['uuid'] not in old]
assert max(max(f['uv'][1::2]) for e in m['elements'] for f in e['faces'].values())<=1230
for s in [-1,1]:
 side='R' if s<0 else 'L'
 pad=parts['Pauldron_'+side];horn=parts['Tusk_'+side]
 def pt(x,y,z):return (s*x,y,23+z)
 def plate(n,x,y,z,w,h,d,c,roll=0,pitch=0):
  box(pad,n,pt(x,y,z),(w,h,d),c,(pitch,0,s*roll))
 def brace(n,a,b,w,d,c):
  rod(pad,n,pt(*a),pt(*b),w,d,c,1)
 # Padded underlayer and two overlapping lames.
 plate('Hide lining',191,356,0,106,115,137,'hide')
 plate('Lower lame',198,402,0,105,34,144,'hide',-7)
 plate('Skirt welt',199,417,0,107,7,147,'dark',-7)
 plate('Upper lame',195,379,0,114,29,155,'leather',-4)
 plate('Upper welt',196,392,0,115,6,157,'dark',-4)
 # Vaulted shell, with slanted returns toward the chest and back.
 plate('Forged shell',193,324,0,118,90,154,'iron')
 plate('Crown',193,278,0,112,26,102,'iron')
 for f in [-1,1]:
  plate('Sloped crown',193,284,f*61,115,19,49,'iron',0,-f*37)
  plate('Face',193,329,f*77,107,75,12,'steel')
  plate('Crown seam',193,299,f*83,105,7,7,'dark')
  plate('Lower flange',193,364,f*83,121,16,12,'trim')
  plate('Flange lip',193,372,f*86,121,4,10,'dark')
  for a in [142,244]:
   plate('Edge guard',a,330,f*83,14,76,11,'trim')
   for y in [304,363]:
    plate('Rivet seat',a,y,f*90,12,12,5,'dark')
    plate('Bronze pin',a,y,f*94,8,8,5,'brass')
  for a in [155,235]:
   plate('Leather stud',a,383,f*79,7,7,5,'brass')
  # Raised chevron in the shape of the broadhead.
  for t in [-1,1]:
   brace('Inset channel',(193+t*33,319,f*84),(193+t*2,347,f*84),13,5,'dark')
   brace('Bone inlay',(193+t*32,317,f*87),(193+t*2,345,f*87),7,5,'bone')
  plate('Arrow spine',193,323,f*87,9,42,7,'bone')
  plate('Keystone',193,309,f*92,11,11,5,'bronze',45)
 for a in [139,247]:
  plate('Crown rail',a,267,0,15,13,102,'trim')
  for f in [-1,1]:
   plate('Return',a,282,f*65,15,14,54,'trim',0,-f*39)
 plate('Outer rim',252,363,0,12,16,171,'trim')
 plate('Outer boss',253,319,0,10,65,103,'dark')
 plate('Outer scale',260,318,0,9,54,90,'steel')
 for z in [-34,34]:
  plate('Side rivet',266,317,z,8,11,11,'brass')
 plate('Horn socket',194,264,0,62,14,65,'dark')
 plate('Socket bevel',194,256,0,52,9,55,'trim')
 plate('Ferrule',194,249,0,45,9,47,'bronze')
 def tusk(n,a,b,w,d,c):
  rod(horn,n,pt(*a),pt(*b),w,d,c,4)
 tusk('Root',(238,272,0),(257,242,-2),37,40,'root')
 tusk('Bend',(255,247,-2),(263,226,-6),31,33,'horn')
 tusk('Sweep',(263,229,-6),(261,205,-11),24,26,'horn')
 tusk('Taper',(261,208,-11),(254,188,-16),16,18,'bone')
 tusk('Tip',(255,191,-16),(248,177,-19),8,10,'tip')
 if s==1:
  tusk('Spur mount',(257,346,2),(282,327,2),35,37,'bronze')
  tusk('Spur',(278,330,2),(305,309,1),26,27,'root')
  tusk('Hook',(302,312,1),(317,286,-1),18,20,'horn')
  tusk('Spur tip',(315,289,-1),(319,270,-4),10,12,'tip')
colors=dict(iron=(87,88,89),steel=(111,116,119),trim=(142,145,144),dark=(54,50,48),hide=(77,49,36),leather=(106,67,45),brass=(195,145,83),bronze=(137,90,54),bone=(204,187,154),horn=(189,165,126),root=(157,129,91),tip=(223,210,181))
rng=np.random.default_rng(405)
x=0;y=1232;row=0
for w,h,c,face,uv in sorted(tiles,key=lambda t:-t[1]):
 W,H=2*w,2*h
 if x+W>2048:x=0;y+=row;row=0
 assert y+H<=2048
 uv[:]=[x,y,x+W,y+H]
 if face=='up':uv[:]=[x+W,y+H,x,y]
 if face=='down':uv[:]=[x,y+H,x+W,y]
 v,u=np.mgrid[:H,:W]
 edge=np.minimum.reduce([u,v,W-u-1,H-v-1])
 noise=rng.normal(size=(H,W))
 grain=gaussian_filter(noise,(3,.75))*5
 cloud=gaussian_filter(noise,2.3)*8
 a=np.zeros((H,W,3))+colors[c]
 val=3*noise+cloud*5+grain*2+8-16*v/H
 if c in ('iron','steel','trim','dark','bronze','brass'):
  rust=np.clip((cloud+noise*.28-1.05)*.8,0,.85)[...,None]
  if c in ('iron','steel','trim'):a=a*(1-rust)+rust*[112,67,43]
  val+=np.where(edge==0,13+noise*7,0)+np.where(v==1,12,0)
  val+=np.where((noise>2.25),26,0)
  if c=='steel':val-=np.maximum(0,1-edge/7)*29
 elif c in ('hide','leather'):val+=grain*2-16*(edge<2)
 else:val+=grain*2-11*(edge<1)
 a+=val[...,None]
 atlas.paste(Image.fromarray(np.clip(a,0,255).astype('uint8')),(x,y))
 x+=W;row=max(row,H)
path=D/'textures/archer_pauldron.png'
atlas.save(path)
m['textures'][0].update(name=path.name,path=path.as_posix(),relative_path='textures/'+path.name,source='data:image/png;base64,'+base64.b64encode(path.read_bytes()).decode())
print(len(m['elements']),y+row)
target.write_text(json.dumps(m))
