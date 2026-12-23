"""Find same-facing cube faces that share a plane and overlap (z-fighting).

Works on the bbmodel rig, so it also catches faces that only meet once a joint
bends. Run directly to audit the saved model at rest and in every test pose.
"""
from pathlib import Path
import json, sys
import numpy as np
GAP=.1   # model units kept between parallel overlapping faces
def rot(r):
    x,y,z=np.radians(np.asarray(r,float));c,s=np.cos,np.sin
    return np.array([[c(z),-s(z),0],[s(z),c(z),0],[0,0,1]])@np.array([[c(y),0,s(y)],[0,1,0],[-s(y),0,c(y)]])@np.array([[1,0,0],[0,c(x),-s(x)],[0,s(x),c(x)]])
def world(m,pose={}):
    groups={g['uuid']:g for g in m['groups']};els={e['uuid']:e for e in m['elements']};out={}
    def walk(items,M,t):
        for n in items:
            if isinstance(n,str):
                e=els[n];o=np.array(e['origin'],float);R=rot(e['rotation'])
                c=(np.array(e['from'])+e['to'])/2
                out[n]=(M@(R@(c-o)+o)+t,M@R)
            else:
                g=groups[n['uuid']];o=np.array(g['origin'],float)
                R=rot(np.array(g['rotation'],float)+pose.get(g['name'],[0,0,0]))
                R=R*pose.get(g['name']+'.scale',[1])[0]
                walk(n['children'],M@R,M@(o-R@o+pose.get(g['name']+'.position',[0,0,0]))+t)
    walk(m['outliner'],np.eye(3),np.zeros(3))
    return out
def overlap(a,b):
    """Area of convex polygon a clipped by convex polygon b (both CCW)."""
    for i in range(4):
        p,q=b[i],b[(i+1)%4];d=q-p;out=[]
        side=[d[0]*(v[1]-p[1])-d[1]*(v[0]-p[0]) for v in a]
        for k in range(len(a)):
            j=(k+1)%len(a)
            if side[k]>=0:out.append(a[k])
            if (side[k]>=0)!=(side[j]>=0):out.append(a[k]+(a[j]-a[k])*side[k]/(side[k]-side[j]))
        a=out
        if len(a)<3:return 0
    a=np.array(a);x,y=a.T
    return abs(np.dot(x,np.roll(y,-1))-np.dot(y,np.roll(x,-1)))/2
def pairs(m,pose={},gap=GAP,area=.05):
    W=world(m,pose);F=[]
    for e in m['elements']:
        c,R=W[e['uuid']];k=np.linalg.norm(R[:,0]);R=R/k;s=k*(np.array(e['to'])-e['from'])/2
        for ax in range(3):
            for sg in (1,-1):F.append((e,ax,sg,c+R[:,ax]*sg*s[ax],R[:,ax]*sg,R,s))
    P=np.array([f[3] for f in F]);N=np.array([f[4] for f in F])
    own=np.array([i//6 for i in range(len(F))])
    dist=np.einsum('ij,kj->ik',N,P)-np.einsum('ij,ij->i',N,P)[:,None]
    hit=(N@N.T>.99995)&(abs(dist)<gap-1e-4)&(own[:,None]<own[None])
    # Skip faces too far apart to touch before the exact overlap test.
    rad=np.array([np.linalg.norm(np.delete(f[6],f[1])) for f in F])
    res=[]
    for i,j in np.argwhere(hit):
        if np.linalg.norm(P[i]-P[j])>rad[i]+rad[j]+gap:continue
        a,b=F[i],F[j];u,v=[k for k in range(3) if k!=a[1]];U,V=a[5][:,u],a[5][:,v]
        def poly(f):
            u2,v2=[k for k in range(3) if k!=f[1]]
            q=[f[3]+f[5][:,u2]*x*f[6][u2]+f[5][:,v2]*y*f[6][v2] for x,y in ((-1,-1),(1,-1),(1,1),(-1,1))]
            q=[np.array([(p-a[3])@U,(p-a[3])@V]) for p in q]
            (x0,y0),(x1,y1),(x2,y2)=q[:3]
            return q if (x1-x0)*(y2-y0)-(y1-y0)*(x2-x0)>0 else q[::-1]
        k=overlap(poly(a),poly(b))
        if k>area:res.append((a[0],a[1],a[2],b[0],b[1],b[2],k))
    return res
if __name__=='__main__':
    root=Path(__file__).resolve().parents[1]
    f=Path(sys.argv[1]) if len(sys.argv)>1 else next(root.glob('*.bbmodel'))
    m=json.loads(f.read_text());poses={'rest':{}}
    if len(sys.argv)<2:
        from poses import POSES
        from mouth import offsets
        for name,pose in POSES.items():
            poses[name]={**pose,**offsets(min(1,abs(pose.get('Jaw',[0])[0])/28))}
    bad=0
    for n,p in poses.items():
        r=pairs(m,p);bad+=len(r);print(f'{n}: {len(r)} flickering face pairs')
        if len(sys.argv)>1:
            from collections import Counter
            for k,v in Counter((a['name'],b['name'],'xyz'[ax]) for a,ax,_,b,_,_,_ in r).most_common(80):print('  ',v,*k)
    sys.exit(bad>0 and len(sys.argv)<2)
