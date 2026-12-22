from contacts import *
def shift(e,delta):
 for prop in ['origin','from','to']:
  if prop in e:e[prop]=np.round(np.array(e[prop])+delta,5).tolist()
for g in m['groups']:
 if g['name'] in ('Arrow_1','Arrow_3'):g['rotation'][2]*=1.65
for e in m['elements']:
 if owners[e['uuid']]=='Arrow_2':
  if e['name']=='Shaft':e['to'][1]+=1.1
  else:shift(e,[0,1.1,0])
# Small changes in face depth avoid coincident planes without separating joints.
for step in range(8):
 getboxes()
 hits,_=audit()
 getboxes('zyx')
 hits+=audit()[0]
 getboxes()
 print('Coplanar pairs',len(hits))
 if not hits:break
 modified=set()
 for i,j,a,b,sign,d in hits:
  if (i,a) in modified or (j,b) in modified:continue
  use,axis=(j,b) if boxes[j][2][b]<=boxes[i][2][a] else (i,a)
  e=items[ids[use]]
  eps=.008+.002*step
  e['from'][axis]=round(e['from'][axis]-eps,5)
  e['to'][axis]=round(e['to'][axis]+eps,5)
  modified.add((use,axis))
assert not hits
uvcheck()
print([t for t in contacts() if any(w.startswith(('Arrow','Quiver')) for w in t[:2])])
assert not any(a.startswith('Arrow_') and b.startswith('Arrow_') for a,b,*_ in contacts())
assert not any(a.startswith('Rib') and b=='Quiver' for a,b,*_ in contacts())
for e in m['elements']:
 if e['name']=='Shaft':
  # Confirm the entire shaft footprint clears the wood and metal rim.
  g=next(g for g in m['groups'] if g['name']==owners[e['uuid']])
  o=np.array(g['origin'])
  r=Rotation.from_euler('xyz',g['rotation'],degrees=True).as_matrix()
  for Y in [741.5/15,738/15]:
   for x,z in itertools.product([e['from'][0],e['to'][0]],[e['from'][2],e['to'][2]]):
    v=r@([x,o[1],z]-o)+o
    v+=r[:,1]*((Y-v[1])/r[1,1])
    assert abs(v[0]-52/15)<40/15 and abs(v[2]-9.1)<35/15
Path(glob.glob('*.bbmodel')[0]).write_text(json.dumps(m))
