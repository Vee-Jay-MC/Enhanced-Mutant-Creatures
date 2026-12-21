import numpy as np,json,sys
from pathlib import Path
def scan(M,tol=.03,order='xyz'):
 centers=[];normals=[];axes=[];sizes=[];names=[]
 for i,e in enumerate(M['elements']):
  a,b,p=[np.array(e[k]) for k in ('from','to','origin')]
  x,y,z=np.radians(e['rotation'])
  c,s=np.cos,np.sin
  X=np.array([[1,0,0],[0,c(x),-s(x)],[0,s(x),c(x)]])
  Y=np.array([[c(y),0,s(y)],[0,1,0],[-s(y),0,c(y)]])
  Z=np.array([[c(z),-s(z),0],[s(z),c(z),0],[0,0,1]])
  R=X@Y@Z if order=='xyz' else Z@Y@X
  h=(b-a)/2
  mid=p+R@((a+b)/2-p)
  for j in range(3):
   for sign in (-1,1):
    n=sign*R[:,j];idx=[k for k in range(3) if k!=j]
    normals.append(n);centers.append(mid+h[j]*n);axes.append(R[:,idx].T);sizes.append(h[idx]);names.append((i,j,sign))
 N,C,A,H=map(np.array,(normals,centers,axes,sizes))
 for i in range(len(C)):
  ids=np.where(abs(N[:i]@N[i])>1-1e-10)[0]
  ids=ids[abs((C[ids]-C[i])@N[i])<tol]
  for k in ids:
   if k//6==i//6:continue
   V=np.vstack([A[i],A[k]])
   overlap=abs(V@A[i].T)@H[i]+abs(V@A[k].T)@H[k]-abs(V@(C[i]-C[k]))
   if min(overlap)>1e-5:
    yield names[k],names[i],abs((C[i]-C[k])@N[i]),min(overlap),N[i]@N[k]
if __name__=='__main__':
 M=json.loads(Path('Mutant Zombie.bbmodel').read_text())
 def label(f):return str(f[0])+M['elements'][f[0]]['name']+'xyz'[f[1]]+('+' if f[2]>0 else '-')
 for a,b,d,v,t in scan(M,.026,sys.argv[1] if len(sys.argv)>1 else 'xyz'):
  print(label(a),label(b),round(float(d),4),round(float(v),3),round(t))

