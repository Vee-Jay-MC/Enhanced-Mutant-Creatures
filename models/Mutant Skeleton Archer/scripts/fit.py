from contacts import *
def shift(e,delta):
 for prop in ['origin','from','to']:
  if prop in e:e[prop]=np.round(np.array(e[prop])+delta,5).tolist()
for e in m['elements']:
 if owners[e['uuid']]=='Quiver':shift(e,[0,0,.9])
for g in m['groups']:
 if g['name']=='Quiver':shift(g,[0,0,.9])
 if g['name'].startswith('Arrow_'):
  side=int(g['name'][-1])-2
  origin=np.array([(52-24*side)/15,734/15,9.1+(.78 if side==0 else -.48)])
  delta=origin-g['origin']
  g['rotation']=[3 if side==0 else -3,0,side*5]
  shift(g,delta)
  for e in m['elements']:
   if owners[e['uuid']]==g['name']:shift(e,delta)
# Small changes in face depth avoid coincident planes without separating joints.
for step in range(8):
 getboxes()
 hits,_=audit()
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
