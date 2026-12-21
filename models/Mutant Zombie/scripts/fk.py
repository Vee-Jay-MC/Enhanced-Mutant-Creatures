"""Forward kinematics over a .bbmodel animation: lowest world y per element (ground = 0)."""
import json,sys,numpy as np
from scipy.spatial.transform import Rotation as R
mat=lambda a:R.from_euler('xyz',a,degrees=True).as_matrix()
def lowest(d,A,step=1/40,t0=0,t1=None,skip=()):
    G={g['uuid']:g for g in d['groups']};E={e['uuid']:e for e in d['elements']}
    cache={}
    for u,b in A['animators'].items():
        for ch in ('rotation','position','scale'):
            fs=sorted([f for f in b['keyframes'] if f['channel']==ch],key=lambda f:f['time'])
            if fs:cache[u,ch]=([f['time'] for f in fs],np.array([[float(f['data_points'][0][a]) for a in 'xyz'] for f in fs]))
    def val(u,ch,t):
        if (u,ch) not in cache:return np.ones(3) if ch=='scale' else np.zeros(3)
        ts,vs=cache[u,ch];return np.array([np.interp(t,ts,vs[:,i]) for i in range(3)])
    worst={};t1=A['length'] if t1 is None else t1
    for t in np.arange(t0,t1+1e-9,step):
        def walk(n,m,p):
            for c in n['children']:
                if isinstance(c,str):
                    e=E[c];a,b=np.array(e['from']),np.array(e['to']);o=np.array(e['origin']);re=mat(e.get('rotation',[0,0,0]))
                    cs=np.array([[a[0] if i&1 else b[0],a[1] if i&2 else b[1],a[2] if i&4 else b[2]] for i in range(8)])
                    w=((re@(cs-o).T).T+o)@m.T+p;y=w[:,1].min()
                    if y<worst.get(e['name'],(99,0))[0]:worst[e['name']]=(y,t)
                else:
                    g=G[c['uuid']]
                    if g['name'] in skip:continue
                    o=np.array(g['origin']);r=mat(val(c['uuid'],'rotation',t));s=np.diag(val(c['uuid'],'scale',t))
                    pos=val(c['uuid'],'position',t)*[-1,1,1];rs=r@s;walk(c,m@rs,p+m@(o-rs@o+pos))
        walk(dict(children=d['outliner']),np.eye(3),np.zeros(3))
    return sorted(worst.items(),key=lambda x:x[1][0])
if __name__=='__main__':
    d=json.load(open(sys.argv[1]));A=next(a for a in d['animations'] if a['name']==sys.argv[2])
    for k,v in lowest(d,A)[:6]:print(k,round(v[0],2),round(v[1],3))
def pivots(d,A,t,names):
    """World position of the named bones' pivots at time t."""
    G={g['uuid']:g for g in d['groups']};out={}
    def val(u,ch):
        b=A['animators'].get(u)
        fs=sorted([f for f in (b['keyframes'] if b else []) if f['channel']==ch],key=lambda f:f['time'])
        if not fs:return np.ones(3) if ch=='scale' else np.zeros(3)
        ts=[f['time'] for f in fs];vs=np.array([[float(f['data_points'][0][a]) for a in 'xyz'] for f in fs])
        return np.array([np.interp(t,ts,vs[:,i]) for i in range(3)])
    def walk(n,m,p):
        for c in n['children']:
            if isinstance(c,str):continue
            g=G[c['uuid']];o=np.array(g['origin'])
            if g['name'] in names:out[g['name']]=np.round(m@o+p,1)
            r=mat(val(c['uuid'],'rotation'));s=np.diag(val(c['uuid'],'scale'));pos=val(c['uuid'],'position')*[-1,1,1]
            rs=r@s;walk(c,m@rs,p+m@(o-rs@o+pos))
    walk(dict(children=d['outliner']),np.eye(3),np.zeros(3));return out
