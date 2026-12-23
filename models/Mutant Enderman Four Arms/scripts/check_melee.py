"""Check the saved melee clips: ends, ground, planted feet and forearm contact."""
from concurrent.futures import ProcessPoolExecutor
import check_motion as cm
from check_motion import *
import sys
from melee import CLIPS,P0,SETUP
from combos import NAMES
import teleport, grab, block, void, react, phase, spawn
# "combos", "teleport", "grab", "block", "void", "react", "phase" or "spawn" checks that library instead of the basic melee.
TODO=NAMES if "combos" in sys.argv else teleport.NAMES if "teleport" in sys.argv else grab.NAMES if "grab" in sys.argv else block.NAMES if "block" in sys.argv else void.NAMES if "void" in sys.argv else react.NAMES if "react" in sys.argv else phase.NAMES if "phase" in sys.argv else spawn.NAMES if "spawn" in sys.argv else [n for n in CLIPS if n not in NAMES+teleport.NAMES+grab.NAMES+block.NAMES+void.NAMES+react.NAMES+phase.NAMES+spawn.NAMES]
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
    opened=SETUP.get(n,{}).get('open','')
    for t in [t for t,end in ((0,'a'),(d,'z')) if end not in opened]:
        rest=pose('idle',0) if n=='spawn_roar' else P0      # the entrance leads into idle
        q=sample(c,t)
        for k,v in q.items():assert np.allclose(v,rest.get(k,[1]*3 if k.endswith('.scale') else [0]*3),atol=.002),(n,t,k,v,rest.get(k))
    lines=[];T=np.arange(0,d+.001,1/30);floor=[];reach=0
    for t in T:
        p=sample(c,t);g,h=clearance(p);floor.append(g);lines.append((h[0],round(float(t),2),*h[1:]))
    lines.sort(reverse=True,key=lambda x:x[0])
    return n,round(float(min(floor)),2),round(float(T[int(np.argmin(floor))]),2),lines[:5:2]
if __name__=='__main__':
    if TODO in (grab.NAMES,block.NAMES,void.NAMES,react.NAMES,spawn.NAMES):
        get=lambda n:next(a for a in model['animations'] if a['name']==prefix+n)
        for n in TODO:
            for end,(other,i) in SETUP.get(n,{}).get('join',{}).items():
                p,q=sample(get(n),0 if end=='a' else get(n)['length']),sample(get(other),0 if i==0 else get(other)['length'])
                for k in {*p,*q}:
                    d=[1]*3 if k.endswith('.scale') else [0]*3
                    assert np.allclose(p.get(k,d),q.get(k,d),atol=.02),('grab seam',n,end,k,p.get(k,d),q.get(k,d))
        print('shared seams match')
    if TODO is NAMES:
        get=lambda n:next(a for a in model['animations'] if a['name']==prefix+n)
        loop=get('quad_barrage_loop');seam=sample(loop,0)
        for q in (sample(loop,loop['length']),sample(get('quad_barrage_start'),get('quad_barrage_start')['length']),sample(get('quad_barrage_finish'),0)):
            for k in seam:assert np.allclose(q.get(k,[1]*3 if k.endswith('.scale') else 0),seam[k],atol=.01),('barrage seam',k)
        print('barrage seams match')
    with ProcessPoolExecutor(6) as pool:
        for r in pool.map(run,TODO):print(*r)
