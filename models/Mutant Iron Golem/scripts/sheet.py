"""Contact sheet of chosen clips without rebuilding: python -B sheet.py out.png clip[@yaw] ... (rows of frames)."""
import sys, multiprocessing as mp
import numpy as np
from PIL import Image, ImageDraw
import preview as P
from animate import animate
from supports import supports

def library(only=None):
    model=P.M
    names={g['name']:u for u,g in P.G.items()}
    links=[np.array(P.G[names[f'Link_{i:02}']]['origin']) for i in range(24)]
    return {a['name'].split('.')[-1]:a for a in animate(model['groups'],lambda n:names.get(n,n),lambda s:(links[int(round(s*24))%24],0),.5,
                    supports(model['groups'],model['elements'],model['outliner']),only)}
def sample(clip,t):
    out={}
    for key,a in clip['animators'].items():
        ch={}
        for k in a['keyframes']:
            ch.setdefault(k['channel'],[]).append([k['time']]+[float(k['data_points'][0][c]) for c in 'xyz'])
        out[key]={c:np.array([np.interp(t,np.array(v)[:,0],np.array(v)[:,i]) for i in (1,2,3)]) for c,v in ch.items()}
    return out
def shot(job):
    clip,t,yaw,label=job
    P.quads.clear()
    P.walk(P.M['outliner'],np.eye(3),np.zeros(3),sample(clip,t))
    im=Image.fromarray(P.render(yaw,8,1.8,W=160,Hh=125,pan=(0,44)))
    d=ImageDraw.Draw(im); d.text((4,2),label,fill=(0,0,0)); d.line([(0,int((75+52)*1.5)),(9,int((75+52)*1.5))],fill=(255,0,0))
    return np.array(im)
if __name__=='__main__':
    specs=[s.split('@') for s in sys.argv[2:]]
    lib=library({s[0] for s in specs})
    jobs=[]
    N=9
    for name,*yaw in specs:
        c=lib[name]
        keys=np.linspace(0,c['length'],N) if len(yaw)<2 else [float(x) for x in yaw[1].split(',')]
        jobs+=[(c,t,float(yaw[0]) if yaw else 118,f'{name} {t:.2f}') for t in keys]
    with mp.Pool(5) as pool: ims=pool.map(shot,jobs)
    rows=[]; i=0
    n=len(jobs)//len(specs)
    Image.fromarray(np.vstack([np.hstack(ims[r*n:r*n+n]) for r in range(len(specs))])).save(sys.argv[1])
