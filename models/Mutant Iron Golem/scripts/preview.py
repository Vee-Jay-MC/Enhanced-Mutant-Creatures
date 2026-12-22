"""Offline preview: python preview.py out.png [scale]. Renders front, side, back and iso from the .bbmodel."""
import json,sys,io,base64
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.spatial.transform import Rotation
D=Path(__file__).resolve().parents[1]
M=json.loads((D/(D.name+'.bbmodel')).read_text('utf8'))
T=np.array(Image.open(io.BytesIO(base64.b64decode(M['textures'][0]['source'].split(',')[1]))).convert('RGB')).astype(float)
R=lambda r:Rotation.from_euler('xyz',r,degrees=True).as_matrix()
G={g['uuid']:g for g in M['groups']};E={e['uuid']:e for e in M['elements']}
# corners: top-left, top-right, bottom-left as seen from outside (x,y,z pick from=0/to=1)
Q=dict(north=((1,1,0),(0,1,0),(1,0,0)),south=((0,1,1),(1,1,1),(0,0,1)),east=((1,1,1),(1,1,0),(1,0,1)),west=((0,1,0),(0,1,1),(0,0,0)),
 up=((0,1,0),(1,1,0),(0,1,1)),down=((0,0,1),(1,0,1),(0,0,0)))
quads=[]
def walk(nodes,A,v,pose=None):
 for n in nodes:
  if isinstance(n,dict):
   g=G[n['uuid']];delta=(pose or {}).get(n['uuid'],{});r=R(np.array(g['rotation'])+delta.get('rotation',0))*delta.get('scale',1);o=np.array(g['origin']);walk(n['children'],A@r,v+A@(o-r@o+delta.get('position',0)),pose)
  else:
   e=E[n];r=R(e['rotation']);o=np.array(e['origin']);a,b=np.array(e['from']),np.array(e['to'])
   for f,c in Q.items():
    p=[v+A@(o+r@(np.where(k,b,a)-o)) for k in c];quads.append((p,e['faces'][f]['uv']))
walk(M['outliner'],np.eye(3),np.zeros(3))
def render(yaw,pitch,s,W=100,Hh=100,pan=(0,46)):
 C=R((pitch,0,0))@R((0,yaw,0));w,h=int(W*s),int(Hh*s)
 z=np.full((h,w),-1e9);im=np.full((h,w,3),228.);L=np.array([.35,.75,.55])
 for (p,q,r),uv in quads:
  p,q,r=(C@(np.array(k)-[0,pan[1],0]) for k in(p,q,r));u=q-p;t=r-p;n=np.cross(t,u);l=np.linalg.norm(n)
  if l==0 or n[2]<=1e-9:continue
  n/=l;c=np.array([p,q,r,q+t]);X=c[:,0]*s+w/2;Y=h/2-c[:,1]*s
  x0,x1,y0,y1=max(0,int(X.min())),min(w-1,int(X.max())+1),max(0,int(Y.min())),min(h-1,int(Y.max())+1)
  if x1<x0 or y1<y0:continue
  gx,gy=np.meshgrid(np.arange(x0,x1+1),np.arange(y0,y1+1))
  px=(gx+.5-w/2)/s-p[0];py=(h/2-gy-.5)/s-p[1];d=u[0]*t[1]-u[1]*t[0]
  a=(px*t[1]-py*t[0])/d;b=(u[0]*py-u[1]*px)/d;ok=(a>=0)&(a<1)&(b>=0)&(b<1)
  zz=p[2]+a*u[2]+b*t[2];zb=z[y0:y1+1,x0:x1+1];ok&=zz>zb
  tx=T[np.clip((uv[1]+b*(uv[3]-uv[1])).astype(int),0,T.shape[0]-1),np.clip((uv[0]+a*(uv[2]-uv[0])).astype(int),0,T.shape[1]-1)]
  zb[ok]=zz[ok];im[y0:y1+1,x0:x1+1][ok]=(tx*(.62+.42*max(0,n@L)))[ok]
 return np.clip(im,0,255).astype(np.uint8)
if __name__=='__main__':
 s=float(sys.argv[2]) if len(sys.argv)>2 else 9
 v=[(180,-2),(100,2),(0,0),(180+35,20),(35,20),(180-35,12)]
 ims=[render(a,b,s) for a,b in v]
 Image.fromarray(np.vstack([np.hstack(ims[:3]),np.hstack(ims[3:])])).save(sys.argv[1])



