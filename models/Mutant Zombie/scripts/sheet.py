"""Contact sheets of the shipped Mutant Zombie clips, straight from the resource pack, posed the way Bedrock does it.
usage: python sheet.py out.png <view> <layers>@<time> ...      layers: clip[*weight][:time offset] joined by +
view: iso, front, side, left, back   e.g. python sheet.py out.png iso roar@0.5 run+roar@0.5"""
from pathlib import Path
import json,sys
import numpy as np
from PIL import Image,ImageDraw
from scipy.spatial.transform import Rotation as R
RP=Path(__file__).resolve().parents[3]/'addon/Infected Mutants RP'
CLIPS=json.loads((RP/'animations/mutant_zombie.animation.json').read_text(encoding='utf-8'))['animations']
GEO=json.loads((RP/'models/entity/mutant_zombie.geo.json').read_text(encoding='utf-8'))['minecraft:geometry'][0]
TEX=np.asarray(Image.open(RP/'textures/entity/mutant_zombie.png').convert('RGBA'))
TS=(TEX.shape[1]/GEO['description']['texture_width'],TEX.shape[0]/GEO['description']['texture_height'])
rot=lambda a:R.from_euler('xyz',[-a[0],-a[1],a[2]],degrees=True).as_matrix()  # pack space to right-handed
pt=lambda a:np.array([-a[0],a[1],a[2]],float)
def sample(ch,t,rest):
    if ch is None:return np.array(rest,float)
    if isinstance(ch,list):return np.array([v if not isinstance(v,str) else 0 for v in ch],float)
    ks=sorted((float(k),v if isinstance(v,list) else v['post']) for k,v in ch.items());ts=[k for k,_ in ks]
    return np.array([np.interp(t,ts,[float(v[i]) for _,v in ks]) for i in range(3)])
def pose(layers):
    """layers: [(clip, time, weight)]. Rotations and positions add up, scales multiply. -> {bone: (matrix, offset)}"""
    out={}
    for b in GEO['bones']:
        r=np.array(b.get('rotation',[0,0,0]),float);p=np.zeros(3);s=np.ones(3)
        for name,t,w in layers:
            c=CLIPS['animation.mutant_zombie.'+name]
            if c.get('loop') is True and c.get('animation_length'):t%=c['animation_length']
            k=c.get('bones',{}).get(b['name'],{})
            r+=w*sample(k.get('rotation'),t,[0]*3);p+=w*sample(k.get('position'),t,[0]*3);s*=1+w*(sample(k.get('scale'),t,[1]*3)-1)
        m=rot(r)@np.diag(s);o=pt(b['pivot']);M,P=out.get(b.get('parent'),(np.eye(3),np.zeros(3)))
        out[b['name']]=(M@m,P+M@(o+pt(p)-m@o))
    return out
QUADS={'north':(5,4,6,7),'south':(0,1,3,2),'east':(4,0,2,6),'west':(1,5,7,3),'up':(4,5,1,0),'down':(2,3,7,6)}
def cubes():
    for b in GEO['bones']:
        for c in b.get('cubes',[]):
            o,s=np.array(c['origin'],float),np.array(c['size'],float);i=c.get('inflate',0);a,z=o-i,o+s+i
            # x of the pack is mirrored, so its high side is the low one here
            v=np.array([[-z[0] if k&1 else -a[0],a[1] if k&2 else z[1],a[2] if k&4 else z[2]] for k in range(8)])
            if c.get('rotation'):q=pt(c.get('pivot',[0,0,0]));v=(v-q)@rot(c['rotation']).T+q
            yield b['name'],v,c['uv']
CUBES=list(cubes())
VIEWS={'iso':(215,18),'front':(180,5),'side':(270,5),'left':(90,5),'back':(0,5),'isoback':(35,18)}
def draw(layers,view='iso',w=300,h=330,span=100,centre=(0,34,0)):
    """Orthographic z-buffered render; the grid line is the ground."""
    P=pose(layers);yaw,pitch=np.radians(VIEWS[view]);cy,sy,cp,sp=np.cos(yaw),np.sin(yaw),np.cos(pitch),np.sin(pitch)
    right=np.array([cy,0,-sy]);fwd=np.array([-sy*cp,-sp,-cy*cp]);up=np.cross(right,fwd)
    if up[1]<0:up=-up
    scale=w/span;img=np.full((h,w,3),(196,202,210),np.uint8);z=np.full((h,w),1e9)
    def screen(v):d=v-np.array(centre);return np.stack([w/2+d@right*scale,h/2-d@up*scale,d@fwd],-1)
    def tri(q,uv,shade):
        x0,x1=max(0,int(q[:,0].min())),min(w-1,int(q[:,0].max())+1);y0,y1=max(0,int(q[:,1].min())),min(h-1,int(q[:,1].max())+1)
        if x0>x1 or y0>y1:return
        a,b,c=q;den=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1])
        if abs(den)<1e-6:return
        X,Y=np.meshgrid(np.arange(x0,x1+1)+.5,np.arange(y0,y1+1)+.5)
        u=((b[1]-c[1])*(X-c[0])+(c[0]-b[0])*(Y-c[1]))/den;v=((c[1]-a[1])*(X-c[0])+(a[0]-c[0])*(Y-c[1]))/den;t=1-u-v
        zz=u*a[2]+v*b[2]+t*c[2];zb=z[y0:y1+1,x0:x1+1];ok=(u>=-1e-6)&(v>=-1e-6)&(t>=-1e-6)&(zz<zb)
        if not ok.any():return
        if uv is None:col=np.broadcast_to(np.array([150,156,150,255]),(*ok.shape,4))
        else:
            U=(u*uv[0][0]+v*uv[1][0]+t*uv[2][0])*TS[0];V=(u*uv[0][1]+v*uv[1][1]+t*uv[2][1])*TS[1]
            col=TEX[np.clip(V.astype(int),0,TEX.shape[0]-1),np.clip(U.astype(int),0,TEX.shape[1]-1)]
        ok&=col[...,3]>127;zb[ok]=zz[ok];img[y0:y1+1,x0:x1+1][ok]=(col[...,:3]*shade)[ok].astype(np.uint8)
    for x in range(-48,48,16):
        for k in range(-48,48,16):
            g=screen(np.array([[x,0,k],[x+16,0,k],[x+16,0,k+16],[x,0,k+16]],float));sh=1 if (x+k)//16%2 else .9
            tri(g[[0,1,2]],None,sh);tri(g[[0,2,3]],None,sh)
    for bone,v,uv in CUBES:
        m,p=P[bone];v=v@m.T+p;s=screen(v)
        for face,ids in QUADS.items():
            f=uv.get(face)
            if not f:continue
            c=v[list(ids)];n=np.cross(c[1]-c[0],c[2]-c[0]);n=n/(np.linalg.norm(n)+1e-9);n=n if n@(c.mean(0)-v.mean(0))>0 else -n
            if n@fwd>0:continue
            u0,v0=f['uv'];du,dv=f['uv_size'];t=[(u0,v0),(u0+du,v0),(u0+du,v0+dv),(u0,v0+dv)];q=s[list(ids)]
            shade=1.1*(.72+.28*max(0,n@np.array([.35,.85,-.4])))
            shade=min(1.25,shade*1.25)
            tri(q[[0,1,2]],[t[0],t[1],t[2]],min(1,shade));tri(q[[0,2,3]],[t[0],t[2],t[3]],min(1,shade))
    return Image.fromarray(img)
def parse(spec):
    body,t=spec.rsplit('@',1);out=[]
    for part in body.split('+'):
        off=0.;w=1.
        if ':' in part:part,o=part.split(':');off=float(o)
        if '*' in part:part,o=part.split('*');w=float(o)
        out.append((part,float(t)+off,w))
    return out
def sheet(path,view,specs,cols=6,**kw):
    ims=[]
    for s in specs:
        v=view
        if '|' in s:v,s=s.split('|')
        im=draw(parse(s),v,**kw);ImageDraw.Draw(im).text((4,4),s,fill=(0,0,0));ims.append(im)
    w,h=ims[0].size;rows=-(-len(ims)//cols);out=Image.new('RGB',(w*min(cols,len(ims)),h*rows),(255,255,255))
    for i,im in enumerate(ims):out.paste(im,(i%cols*w,i//cols*h))
    out.save(path)
if __name__=='__main__':sheet(sys.argv[1],sys.argv[2],sys.argv[3:])
