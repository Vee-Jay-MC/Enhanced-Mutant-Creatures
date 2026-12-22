"""Lists overlapping coplanar faces that point the same way (visible z-fighting) in the rest pose."""
import preview as P,json,numpy as np
from collections import Counter
F=[];names=[]
def walk(nodes,A,v):
 for n in nodes:
  if isinstance(n,dict):
   g=P.G[n['uuid']];r=P.R(g['rotation']);o=np.array(g['origin']);walk(n['children'],A@r,v+A@(o-r@o))
  else:
   e=P.E[n];r=P.R(e['rotation']);o=np.array(e['origin']);a,b=np.array(e['from']),np.array(e['to']);W=A@r;m=v+A@(o+r@((a+b)/2-o))
   for j in range(3):
    k=[i for i in range(3) if i!=j]
    for s in(-1,1):F.append((m+W[:,j]*s*(b-a)[j]/2,W[:,j]*s,W[:,k].T,(b-a)[k]/2));names.append((e['name'],'xyz'[j]+'-+'[s>0],n))
walk(P.M['outliner'],np.eye(3),np.zeros(3))
C,N,A,H=map(np.array,zip(*F));hits=Counter()
for i in range(len(C)):
 for k in np.where((N[:i]@N[i]>1-1e-7)&(abs((C[:i]-C[i])@N[i])<.02))[0]:
  if names[k][2]==names[i][2]:continue
  V=np.vstack([A[i],A[k]]);ov=abs(V@A[i].T)@H[i]+abs(V@A[k].T)@H[k]-abs(V@(C[i]-C[k]))
  if min(ov)>.02:hits[names[k][0]+names[k][1],names[i][0]+names[i][1]]+=1
for h,c in hits.most_common():print(c,h)
