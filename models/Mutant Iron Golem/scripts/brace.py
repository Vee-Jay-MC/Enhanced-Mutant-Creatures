"""Solve the two-handed cannon hold for combat.AIM: python -B brace.py prints the offsets."""
import numpy as np
from scipy.optimize import least_squares
import preview as P
import combat
from sheet import library, sample

N={g['name']:u for u,g in P.G.items()}
parent={}
def link(nodes,up=None):
    for n in nodes:
        if isinstance(n,dict): parent[n['uuid']]=up; link(n['children'],n['uuid'])
link(P.M['outliner'])
def frame(u,pose):
    if u is None: return np.eye(3),np.zeros(3)
    A,v=frame(parent[u],pose); g=P.G[u]; d=pose.get(u,{})
    r=P.R(np.array(g['rotation'])+d.get('rotation',0)); o=np.array(g['origin'])
    return A@r,v+A@(o-r@o+d.get('position',0))
def point(bone,at,pose):
    A,v=frame(N[bone],pose); return A@np.array(at)+v
BONES=['UpperArm_R','Forearm_R','UpperArm_L','Forearm_L','Hand_L']
GRIP=(-17.6,13,7)                 # inside face of the left hand
def measure(pose):
    A,_=frame(N['CannonBarrel'],pose)
    H,_=frame(N['Hand_L'],pose)
    axis=-A[:,1]; muzzle=point('CannonBarrel',(22.9,2.5,8.15),pose); under=point('Cannon',(22.9,24,8.15),pose)
    hand=point('Hand_L',GRIP,pose)
    return axis,muzzle,under,hand,H
# --- how deep the arms sit inside the body ---------------------------------------------------
ARM_R=('UpperArm_R','Pauldron_R','Cylinder_R','Forearm_R','Cannon','CannonBarrel')
ARM_L=('UpperArm_L','Pauldron_L','Cylinder_L','Forearm_L','Hand_L','SawMount','SawBar','SawBlade')
BODY=('Chest','Neck','Head','Spine','Pelvis','Thigh_R','Thigh_L','Shin_R','Shin_L')
def cubes(bone):
    kids=[]
    def find(nodes):
        for n in nodes:
            if isinstance(n,dict):
                if n['uuid']==N[bone]: kids.extend(c for c in n['children'] if isinstance(c,str))
                find(n['children'])
    find(P.M['outliner'])
    for c in kids:
        e=P.E[c]; a,b=np.array(e['from'],float),np.array(e['to'],float)
        if min(b-a)>=2 and np.prod(b-a)>=60: yield P.R(e['rotation']),np.array(e['origin'],float),(a+b)/2,(b-a)/2
def boxes(bones):
    out=[]
    for b in bones:
        for r,o,c,h in cubes(b): out.append((b,r,o+r@(c-o),h))
    return out
def cloud(bones):
    """Points at most 4 units apart through every sizeable cube."""
    out={}
    for b,r,c,h in boxes(bones):
        g=np.stack(np.meshgrid(*[np.linspace(-k,k,int(2*k/4)+2) for k in h],indexing='ij'),-1).reshape(-1,3)
        out.setdefault(b,[]).append(c+g@r.T)
    return {b:np.vstack(v) for b,v in out.items()}
def depth(points,solids,pose):
    """Depth of each posed point inside the deepest solid, 0 outside."""
    pts=np.vstack([p@(f:=frame(N[b],pose))[0].T+f[1] for b,p in points.items()])
    best=np.zeros(len(pts)); at={}
    for b,r,c,h in solids:
        if b not in at: at[b]=frame(N[b],pose)
        A,v=at[b]; best=np.maximum(best,np.min(h-np.abs((pts-(A@c+v))@(A@r)),1))
    return best
HOUSING=boxes(('Forearm_R','Cannon','CannonBarrel')); SOLID=boxes(BODY)
RIGHT=cloud(ARM_R); LEFT=cloud(ARM_L)
REST=[depth(RIGHT,SOLID,{}),depth(LEFT,SOLID,{}),depth(LEFT,HOUSING,{})]
def clipping(pose):
    """Overlap beyond what the joints already have at rest: right arm/body, left arm/body, left arm/gun."""
    return [np.maximum(0,d-r) for d,r in zip((depth(RIGHT,SOLID,pose),depth(LEFT,SOLID,pose),depth(LEFT,HOUSING,pose)),REST)]
def where(pose):
    out={}
    for pts,d in zip((RIGHT,LEFT,LEFT),clipping(pose)):
        i=0
        for b,p in pts.items(): out.setdefault(b,[]).append(round(float(d[i:i+len(p)].max()),1)); i+=len(p)
    return out
def pitched(pose,deg):
    p=dict(pose)
    for s in 'LR':
        k=N['Shoulder_'+s]; p[k]=dict(p.get(k,{})); p[k]['rotation']=np.array(p[k].get('rotation',np.zeros(3)),float)+[deg,0,0]
    return p
def solve(job):
    changes,seed=job
    combat.KNEEL.update(changes); combat.AIM={}
    base=sample(library({'cannon_aim'})['cannon_aim'],0)
    for s in 'LR': base.setdefault(N['Shoulder_'+s],{})['rotation']=np.zeros(3)
    def posed(x):
        p=dict(base)
        for b,r in zip(BONES,x.reshape(-1,3)): p[N[b]]={'rotation':r}
        return p
    phi=np.radians(55)            # hand sits below and to the left of the housing
    side=np.array([np.cos(phi),np.sin(phi),0])
    def cost(x,angles=((0,1),)):
        pose=posed(x); axis,muzzle,under,hand,H=measure(pose)
        rows=[60*(axis-[0,0,-1]),.12*(under-[22,50,-20]),1.5*(hand-(under-side*11)),3*(H[:,0]-side),
              .012*x*[1,2,2,1,4,4,1,1,1,1,3,3,2,2,2]]
        for deg,w in angles:
            rows+=[w*np.sqrt(np.sum(d**2)+1e-9)[None] for d in clipping(pitched(pose,deg) if deg else pose)]
        return np.concatenate(rows)
    x0=np.array([70,0,0,-20,0,0, 70,0,0,-10,0,0,0,0,0],float)
    r=least_squares(cost,x0+np.random.default_rng(seed).normal(0,18,15),max_nfev=30,diff_step=1e-4)
    r=least_squares(lambda x:cost(x,((0,1),(-22,.5),(40,.5))),r.x,max_nfev=12,diff_step=1e-4)
    return r.cost,changes,r.x,[a.round(2) for a in measure(posed(r.x))[:4]],{d:where(pitched(posed(r.x),d)) for d in (0,-22,40)}
if __name__=='__main__':
    import multiprocessing as mp, sys
    print('now',where(sample(library({'cannon_aim'})['cannon_aim'],0)))
    jobs=[(dict(yaw=y),s) for y in map(float,sys.argv[1:] or [combat.KNEEL['yaw']]) for s in range(3)]
    with mp.Pool(5) as pool: done=sorted(pool.imap_unordered(solve,jobs),key=lambda r:r[0])
    print([(round(r[0],1),r[1]) for r in done])
    for cost,changes,x,m,w in done[:2]:
        print('#',round(cost,2),changes,'axis',m[0],'muzzle',m[1],'housing',m[2],'hand',m[3])
        for d,k in w.items(): print('#  clip at',d,k)
        print('AIM = dict('+',\n           '.join(f"{b}=({', '.join(str(round(float(v),2)) for v in r)})" for b,r in zip(BONES,x.reshape(-1,3)))+')')
