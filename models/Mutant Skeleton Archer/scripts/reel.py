from floor import *
from PIL import Image,ImageDraw,ImageFont
import moderngl as gl,subprocess,io,base64,sys,math
from pathlib import Path
ctx=gl.create_standalone_context()
W,H=1280,720
fb=ctx.simple_framebuffer((W,H),components=3,samples=4)
out=ctx.simple_framebuffer((W,H),components=3)
tex=Image.open(io.BytesIO(base64.b64decode(m['textures'][0]['source'].split(',')[1]))).convert('RGB')
atlas=ctx.texture(tex.size,3,tex.tobytes());atlas.filter=(gl.NEAREST,gl.NEAREST);atlas.use()
prog=ctx.program(vertex_shader="""#version 330
uniform mat4 bone[80];
uniform mat4 cam;
in vec3 pos,normal;
in vec2 uv;
in float index;
out vec3 N;out vec2 UV;out vec3 P;
void main(){mat4 t=bone[int(index)];N=mat3(t)*normal;UV=uv;P=(t*vec4(pos,1)).xyz;gl_Position=cam*vec4(P,1);}
""",fragment_shader="""#version 330
uniform sampler2D skin;
in vec3 N,P;in vec2 UV;out vec4 fragColor;
void main(){
 if(P.y<-.24)discard;
 vec3 n=normalize(N);
 float light=.76+.28*dot(n,normalize(vec3(.45,1,-.67)))+.12*max(0.,dot(n,vec3(-.85,.3,.4)));
 vec3 rgb=texture(skin,UV).rgb;
 fragColor=vec4(rgb*light+vec3(.016,.016,.019),1);}
""")
faces={'north':(-1,-2,-3),'south':(1,-2,3),'east':(-3,-2,1),'west':(3,-2,-1),'up':(-1,-3,2),'down':(1,-3,-2)}
names=list(par)
verts=[]
def axis(i):return np.eye(3)[abs(i)-1]*np.sign(i)
def mesh(nodes,parent=None):
 for n in nodes:
  if isinstance(n,dict):mesh(n['children'],E[n['uuid']]['name']);continue
  e=E[n];p=np.array(e['origin']);a,b=np.array(e['from']),np.array(e['to']);mid=(a+b)/2;h=(b-a)/2
  R=Rotation.from_euler('xyz',e['rotation'],degrees=True).as_matrix()
  for f,(i,j,k) in faces.items():
   x,y,X,Y=np.array(e['faces'][f]['uv'])/2048
   normal=R@axis(k)
   for u,v in [(0,0),(1,0),(1,1),(0,0),(1,1),(0,1)]:
    pos=R@(mid-p+(axis(k)+axis(i)*(u*2-1)+axis(j)*(v*2-1))*h)+p
    verts.append([*pos,*normal,x+(X-x)*u,y+(Y-y)*v,names.index(parent)])
mesh(m['outliner'])
vao=ctx.vertex_array(prog,[(ctx.buffer(np.array(verts,'f').tobytes()),'3f 3f 2f 1f','pos','normal','uv','index')])
base=np.array([G[b]['rotation'] for b in names],float)
pivots=np.array([G[b]['origin'] for b in names])
parents=[names.index(par[b]) if par[b] else -1 for b in names]
clips={}
for an in m['animations']:
 name=an['name'].split('.')[-1];tracks=[]
 if name!='look_at_target':
  for a in an['animators'].values():
   for i,ch in enumerate(('rotation','position','scale')):
    keys=[f for f in a['keyframes'] if f['channel']==ch]
    if keys:tracks.append((i,names.index(a['name']),np.array([k['time'] for k in keys]),np.array([[float(k['data_points'][0][c]) for c in 'xyz'] for k in keys])))
 clips[name]=(an['length'],tracks)
def matrices(n,t):
 r=base.copy();p=np.zeros_like(r);s=np.ones_like(r)
 if n=='look_at_target':
  for b,a in [('Skull',.58),('Neck',.25),('Chest',.17)]:r[names.index(b)]=[a*24*math.sin(t*4),a*50*math.sin(t*2),0]
 for i,b,ts,v in clips[n][1]:
  j=ts.searchsorted(t)
  if j==0:vec=v[0]
  elif j==len(ts):vec=v[-1]
  else:vec=v[j-1]+(v[j]-v[j-1])*(t-ts[j-1])/(ts[j]-ts[j-1])
  (r,p,s)[i][b]+=vec if i!=2 else vec-1
 a=np.tile(np.eye(4),(80,1,1))
 R=Rotation.from_euler('xyz',r,degrees=True).as_matrix()*s[:,None,:]
 a[:len(r),:3,:3]=R
 a[:len(r),:3,3]=pivots+p-np.einsum('ijk,ik->ij',R,pivots)
 for j,i in enumerate(parents):
  if i>=0:a[j]=a[i]@a[j]
 return a
def camera(yaw,at,span):
 z=np.array([math.sin(yaw),.115,-math.cos(yaw)])
 z/=np.linalg.norm(z);x=np.cross([0,1,0],z);x/=np.linalg.norm(x)
 mat=np.eye(4);mat[:3,:3]=np.stack([x*2/span,np.cross(z,x)*2/span,-z/160])
 mat[:3,3]=-mat[:3,:3]@at
 return mat
def font(f,size):return ImageFont.truetype('C:/Windows/Fonts/'+f+'.ttf',size)
bold=font('segoeuib',29);small=font('segoeui',18);mono=font('consola',18)
def frame(n,t,i,d):
 T=matrices(n,t)
 prog['bone'].write(T.transpose(0,2,1).astype('f').tobytes())
 fb.use();fb.clear(.834,.824,.792);ctx.enable(gl.DEPTH_TEST)
 full=n in ('death_explode','arrow_rain','victory','reload','leap_backward')
 for j,yaw in enumerate((.22,1.38)):
  at=[2,30,-9 if not j else -12];span=84 if full else 72
  if n in ('aim','aim_hold','shoot','charged_shot','multi_shot','crossbow_bash','reload','death','arrow_rain','melee_punch','idle_adjust_crossbow','swim'):
   if j:at=[1,30,-22];span=max(84,span)
  if n=='death_explode':span=132
  if n=='arrow_rain':at[1]=40;span=104
  if n=='victory':at[1]=38;span=112
  if n=='finger_movement':yaw=-.33 if j else -.9;at=point=T[names.index('Hand_L')]@np.r_[pivots[names.index('Hand_L')],1];at=at[:3]+[0,-3,0];span=22
  if n=='crossbow_string':at=[15,16,-14];span=42
  if n in ('armor_sway','jaw_movement','rib_movement','look_at_target'):at=[0,43,-5];span=59
  if n=='quiver_sway':at=[6,43,8];span=49;yaw+=math.pi
  ctx.viewport=(j*640,0,640,640)
  prog['cam'].write(camera(yaw,at,span).T.astype('f').tobytes());vao.render()
 ctx.copy_framebuffer(out,fb)
 img=Image.frombytes('RGB',(W,H),out.read(components=3,alignment=1)).transpose(Image.Transpose.FLIP_TOP_BOTTOM)
 dr=ImageDraw.Draw(img)
 dr.rectangle((0,0,W,79),fill='#202728')
 dr.text((29,21),f'{i:02}   '+n.replace('_',' ').title(),fill='#f4efe2',font=bold)
 dr.text((1249,31),'MUTANT SKELETON ARCHER     /     '+('SIMULATED TARGET' if n=='look_at_target' else f'{d:.2f} s'),anchor='ra',fill='#a7d8d3',font=mono)
 dr.line((640,111,640,686),fill='#bdb9b0')
 dr.rectangle((0,76,round(W*t/d),79),fill='#5fcac0')
 return img
order='idle walk run walk_backward strafe_left strafe_right turn_left turn_right jump fall land swim look_at_target aggro combat_idle aim aim_hold shoot reload charged_shot multi_shot arrow_rain melee_punch crossbow_bash kick leap_backward hurt knockback stagger recover spawn roar idle_look_around idle_adjust_crossbow idle_bone_crack enrage victory death death_explode quiver_sway armor_sway rib_movement jaw_movement finger_movement crossbow_string weapon_sway'.split()
assert set(order)==set(clips)
if len(sys.argv)==1:
 sheet=Image.new('RGB',(4*320,12*180))
 for i,n in enumerate(order):
  d=clips[n][0];sheet.paste(frame(n,d*.52,i+1,d).resize((320,180)),(i%4*320,i//4*180))
 sheet.save('renders/check.jpg')
else:
 fps=24
 proc=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s','1280x720','-r',str(fps),'-i','-','-c:v','libx264','-crf','17','-preset','veryfast','-pix_fmt','yuv420p','-movflags','+faststart','renders/Animation-reel.mp4'],stdin=subprocess.PIPE)
 for i,n in enumerate(order):
  d=clips[n][0] if n!='look_at_target' else 3.15
  for repeat in range(3 if d<.9 else 2 if d<1.6 else 1):
   for f in range(round(d*fps)+1):
    im=frame(n,min(d,f/fps),i+1,d)
    proc.stdin.write(im.tobytes())
 proc.stdin.close();assert proc.wait()==0
