"""Check the saved melee clips: ends, ground, planted feet and forearm contact."""
from concurrent.futures import ProcessPoolExecutor
import check_motion as cm
from check_motion import *
from melee import CLIPS,P0,Rig,parent
names={g['uuid']:n for n,g in groups.items()}
def owner():
    out={}
    def visit(items,o='',top=''):
        for x in items:
            if isinstance(x,str):out[x]=(o,top)
            else:
                n=names[x['uuid']]
                visit(x['children'],n if n.startswith(('Forearm','Shin','Thigh','Head','Chest','Pelvis','Spine','Arm','Clavicle')) else o,n[-6:] if n.startswith('Clavicle') else top)
    visit(model['outliner']);return out
O=owner();own=np.array([O[e['uuid']][0] for e in els]);top=np.array([O[e['uuid']][1] for e in els])
fore=np.char.startswith(own,'Forearm')
cm.i,cm.j=np.where(np.triu((own[:,None]!=own[None])&(fore[:,None]|fore[None]))&((top[:,None]!=top[None])|(top[:,None]=='')))
def run(n):
    c=next(a for a in model['animations'] if a['name']==prefix+n);d=c['length']
    for t in (0,d):
        q=sample(c,t)
        for k,v in q.items():assert np.allclose(v,P0.get(k,[1]*3 if k.endswith('.scale') else [0]*3),atol=.002),(n,t,k,v,P0.get(k))
    lines=[];T=np.arange(0,d+.001,1/30);floor=[];reach=0
    for t in T:
        p=sample(c,t);g,h=clearance(p);floor.append(g);lines.append((h[0],round(float(t),2),*h[1:]))
    lines.sort(reverse=True,key=lambda x:x[0])
    return n,round(float(min(floor)),2),round(float(T[int(np.argmin(floor))]),2),lines[:5:2]
if __name__=='__main__':
    with ProcessPoolExecutor(6) as pool:
        for r in pool.map(run,CLIPS):print(*r)
