import json,glob,numpy as np
from scipy.spatial.transform import Rotation
m=json.load(open(glob.glob('*.bbmodel')[0]))
items={e['uuid']:e for e in m['elements']+m['groups']}
boxes=[]
def walk(nodes,R,T):
 for node in nodes:
  e=items[node if isinstance(node,str) else node['uuid']]
  o=np.array(e['origin'])
  r=R@Rotation.from_euler('xyz',e['rotation'],degrees=True).as_matrix()
  t=T+R@o-r@o
  if isinstance(node,dict):walk(node['children'],r,t)
  else:
   a,b=np.array(e['from']),np.array(e['to'])
   boxes.append((r@((a+b)/2)+t,r,(b-a)/2,e['name']))
walk(m['outliner'],np.eye(3),np.zeros(3))
clusters=[{i} for i in range(len(boxes))]
for i,(p,r,h,n) in enumerate(boxes):
 for j,(q,s,k,l) in enumerate(boxes[:i]):
  if np.linalg.norm(p-q)>np.linalg.norm(h)+np.linalg.norm(k)+.01:continue
  A=np.vstack([r.T,s.T,np.cross(r.T[:,None],s.T).reshape(-1,3)])
  if np.all(abs(A@(p-q))<=abs(A@r)@h+abs(A@s)@k+.002):
   u=clusters[i]|clusters[j]
   for v in u:clusters[v]=u
for c in set(map(frozenset,clusters)):
 print(len(c),[(i,boxes[i][-1]) for i in list(c)[:6]])
