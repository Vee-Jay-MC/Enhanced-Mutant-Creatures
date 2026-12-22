"""Rigid cube support points for the collapse and floor checks."""
import numpy as np
from scipy.spatial import ConvexHull
from scipy.spatial.transform import Rotation

def supports(groups, elements, roots):
    names={g['uuid']:g for g in groups}
    cubes={e['uuid']:e for e in elements}
    bones=[]
    corners=np.array(list(np.ndindex(2,2,2)))
    def collect(nodes,parent):
        for n in nodes:
            if isinstance(n,str):continue
            g=names[n['uuid']]
            pts=[]
            for c in n['children']:
                if not isinstance(c,str):continue
                e=cubes[c]
                o=np.array(e['origin'])
                v=np.where(corners,e['to'],e['from'])
                pts.extend(o+Rotation.from_euler('xyz',e['rotation'],degrees=True).apply(v-o))
            hull=np.array(pts)[ConvexHull(pts).vertices] if pts else None
            i=len(bones)
            bones.append((g['name'],parent,np.array(g['origin']),g['rotation'],hull))
            collect(n['children'],i)
    collect(roots,-1)
    rest=np.array([b[3] for b in bones])
    def heights(p):
        # Only the world vertical row of each transform is needed.
        rows=[]
        lows={}
        delta=np.array([p.get(b[0],(0,0,0)) for b in bones])
        rotations=Rotation.from_euler('xyz',rest+delta,degrees=True).as_matrix()
        for (name,parent,o,_,hull),r in zip(bones,rotations):
            axis,y=rows[parent] if parent>=0 else (np.array([0.,1.,0.]),0)
            child=(axis@r)*p.get('*'+name,1)
            y+=(axis-child)@o
            if '@'+name in p:y+=axis@p['@'+name]
            rows.append((child,y))
            if hull is not None:lows[name]=float(np.min(hull@child)+y)
        return lows
    return heights

