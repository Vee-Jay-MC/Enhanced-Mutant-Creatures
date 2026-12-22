from pathlib import Path
import itertools, collections
src=Path('scripts/check.py').read_text().split('clusters=')[0].replace('boxes.append','ids.append(key);boxes.append').replace('  o=np.array','  key=e["uuid"];o=np.array')
ids=[]
exec(src)
def getboxes(order='xyz'):
 global walk
 boxes.clear();ids.clear()
 exec(src[src.index('def walk'):].replace("'xyz'",repr(order)),globals())
def audit():
 P,R,H=map(np.array,zip(*[b[:3] for b in boxes]))
 E=(abs(R)@H[:,:,None])[:,:,0]
 pairs=np.argwhere(np.triu((abs(P[:,None]-P)<=E[:,None]+E+.003).all(2),1))
 results=[];deep=[]
 for i,j in pairs:
  p,r,h,n=boxes[i];q,s,k,l=boxes[j]
  axes=np.vstack([r.T,s.T,np.cross(r.T[:,None],s.T).reshape(-1,3)])
  axes=axes[np.linalg.norm(axes,axis=1)>1e-6]
  axes/=np.linalg.norm(axes,axis=1)[:,None]
  penetration=(abs(axes@r)@h+abs(axes@s)@k-abs(axes@(p-q))).min()
  if penetration<-.002:continue
  if penetration>1.75*min(h.min(),k.min()):deep.append((n,l))
  for a,b in np.argwhere(abs(r.T@s)>.999999999):
   for sign in [-1,1]:
    d=sign*np.sign(r[:,a]@s[:,b])
    diff=abs((p-q)@r[:,a]+sign*h[a]-d*k[b]*(r[:,a]@s[:,b]))
    if diff>.002:continue
    plane=axes[abs(axes@r[:,a])<.00001]
    if (abs(plane@r)@h+abs(plane@s)@k-abs(plane@(p-q))).min()>.0001:
     results.append((i,j,a,b,sign,int(d)))
 return results,deep
def uvcheck():
 grid=np.zeros((2048,2048),np.uint16)
 for e in m['elements']:
  for f in e['faces'].values():
   x,y,X,Y=f['uv'];x,X=sorted([x,X]);y,Y=sorted([y,Y])
   assert 0<=x<X<=2048 and 0<=y<Y<=2048
   grid[y:Y,x:X]+=1
 print('Shared UV pixels',np.sum(grid>1))
if __name__=='__main__':
 uvcheck()
 hits,deep=audit()
 print(len(hits),collections.Counter((boxes[i][3],boxes[j][3]) for i,j,*_ in hits))
 print('deep',len(deep),collections.Counter(deep).most_common(45))
