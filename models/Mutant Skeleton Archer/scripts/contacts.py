from audit import *
owners={}
def assign(tree,name):
 for node in tree:
  if isinstance(node,dict):assign(node['children'],items[node['uuid']]['name'])
  else:owners[node]=name
assign(m['outliner'],'')
def contacts():
 P,R,H=map(np.array,zip(*[b[:3] for b in boxes]))
 E=(abs(R)@H[:,:,None])[:,:,0]
 pairs=np.argwhere(np.triu((abs(P[:,None]-P)<=E[:,None]+E+.003).all(2),1))
 out=[]
 for i,j in pairs:
  A,B=owners[ids[i]],owners[ids[j]]
  if A==B:continue
  p,r,h,n=boxes[i];q,s,k,l=boxes[j]
  axes=np.vstack([r.T,s.T,np.cross(r.T[:,None],s.T).reshape(-1,3)])
  axes=axes[np.linalg.norm(axes,axis=1)>1e-6]
  axes/=np.linalg.norm(axes,axis=1)[:,None]
  pen=(abs(axes@r)@h+abs(axes@s)@k-abs(axes@(p-q))).min()
  if pen>.001:out.append((A,B,n,l,round(pen,2)))
 return out
if __name__=='__main__':
 print(sorted(set((a,b) for a,b,*_ in contacts())))
 print([t for t in contacts() if any(w.startswith(('Arrow','Quiver')) for w in t[:2])])
