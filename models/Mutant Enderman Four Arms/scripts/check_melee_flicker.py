"""List overlapping faces that last three or more 30 fps frames in a melee clip."""
from concurrent.futures import ProcessPoolExecutor
from check_motion import *
from flicker import pairs
import sys
from melee import CLIPS
from combos import NAMES
import teleport, grab, block, void, react, phase
def run(n):
    c=next(a for a in model['animations'] if a['name']==prefix+n);live={};out={}
    for f in range(round(c['length']*30)+1):
        now={(a['uuid'],b['uuid'],ax,s):(a['name'],b['name'],'xyz'[ax],round(float(k),1)) for a,ax,s,b,_,_,k in pairs(model,sample(c,f/30))}
        live={k:live.get(k,0)+1 for k in now}
        for k,v in live.items():
            if v>2 and now[k][3]>.3:out[now[k][:3]]=(f,v,now[k][3])
    return n,out
if __name__=='__main__':
    with ProcessPoolExecutor(6) as p:
        # Mirrored clips share their geometry, so one side is enough.
        for r in p.map(run,NAMES if 'combos' in sys.argv else teleport.NAMES if 'teleport' in sys.argv else grab.NAMES if 'grab' in sys.argv else block.NAMES if 'block' in sys.argv else void.NAMES if 'void' in sys.argv else react.NAMES if 'react' in sys.argv else phase.NAMES if 'phase' in sys.argv else [n for n in CLIPS if n not in NAMES+teleport.NAMES+grab.NAMES+block.NAMES+void.NAMES+react.NAMES+phase.NAMES and not n.endswith('_left')]):print(*r)
