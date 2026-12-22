from pathlib import Path
src=Path(__file__).with_name('pauldrons.py').read_text()
exec(src.split('old=set()')[0].replace("archer.forge.","archer.recurve."))
bow=parts['Crossbow']
components={'Prod_R','Prod_L','Bolt assembly','Draw cord','Lock and stock'}
discard=set(bowid for bowid in bow if isinstance(bowid,str))
for n in components:discard.update(parts.get(n,[]))
m['groups']=[g for g in m['groups'] if g['name'] not in components]
m['elements']=[e for e in m['elements'] if e['uuid'] not in discard]
bow.clear()
assert max(max(f['uv'][1::2]) for e in m['elements'] for f in e['faces'].values())<=1560
def sub(name,p):
 key=str(uuid.uuid5(uuid.NAMESPACE_URL,'recurve/'+name))
 m['groups'].append(dict(name=name,origin=pos(p),uuid=key,rotation=[0,0,0]))
 children=[];bow.append(dict(uuid=key,children=children));return children
def b(g,n,x,y,z,w,h,d,c,r=0):
 box(g,n,(-228+x,y,z),(w,h,d),c,(0,0,r))
def line(g,n,a,z1,end,z2,w,d,c):
 rod(g,n,(-228+a[0],a[1],z1),(-228+end[0],end[1],z2),w,d,c,1.5)
stock=sub('Lock and stock',(-228,759,22))
b(stock,'Walnut tiller',0,816,24,67,273,59,'wood')
b(stock,'Grip',0,734,-10,49,94,45,'hide')
b(stock,'Latch',0,668,25,39,34,96,'iron')
b(stock,'Latch bar',0,669,61,73,15,18,'bronze')
b(stock,'Palm swell',0,737,23,76,59,63,'wood')
for y in range(772,869,17):
 b(stock,'Grip wrap',0,y,23,76,15,65,'leather',-5)
for y in [760,868]:
 b(stock,'Binding',0,y,23,79,10,68,'bronze')
b(stock,'Bridge',0,920,25,93,89,80,'dark')
b(stock,'Socket',0,922,24,104,55,74,'iron')
b(stock,'Heel plate',0,961,24,92,14,81,'trim')
b(stock,'Flight groove',0,815,60,36,313,14,'dark')
for s in [-1,1]:
 b(stock,'Runner',s*15,814,67,7,310,10,'bronze')
 b(stock,'Sight ear',s*28,672,69,11,25,25,'steel')
 b(stock,'Lock plate',s*32,920,69,26,84,19,'steel')
 b(stock,'Recess',s*32,920,79,12,48,4,'dark')
 b(stock,'Ivory fillet',s*32,920,82,5,31,4,'bone')
 for y in (889,951):
  b(stock,'Bolt seat',s*32,y,80,15,15,6,'dark')
  b(stock,'Brass stud',s*32,y,85,9,9,6,'brass',45)
 b(stock,'Side cheek',s*49,919,22,9,72,55,'steel')
 for z in [5,39]:b(stock,'Axle pin',s*55,919,z,8,12,12,'brass')
 b(stock,'Side inlay',s*35,722,27,7,54,20,'bronze')
 limb=sub('Prod_R' if s<0 else 'Prod_L',(-228+s*43,923,28))
 def arm(n,a,end,w,d,c,z=28):
  line(limb,n,(s*a[0],a[1]),z,(s*end[0],end[1]),z,w,d,c)
 pts=[(41,926),(82,919),(124,901),(151,880),(179,841),(203,829)]
 for i,(a,end) in enumerate(zip(pts,pts[1:])):
  thick=[43,40,36,30,25][i]
  arm('Laminated belly',a,end,thick,40-i*3,'wood')
  arm('Horn facing',a,end,thick-9,9,'bone',50-i*1.5)
  arm('Horn backing',a,end,thick-10,8,'horn',6+i*1.5)
 for x,y,ang,w,h,d,c in [(59,923,10,13,51,62,'steel'),(83,917,23,11,51,57,'bronze'),(95,913,23,13,49,57,'hide'),(108,907,23,12,48,56,'leather'),(119,902,23,9,46,55,'bronze'),(175,847,53,12,39,51,'hide'),(185,838,32,10,37,49,'bronze'),(204,829,25,20,30,38,'horn')]:
  b(limb,'Limb binding',s*x,y,28,w,h,d,c,s*ang)
 b(limb,'Rivet',s*59,923,61,8,10,6,'brass',s*10)
 arm('Thorn root',(115,921),(134,942),18,20,'horn')
 arm('Thorn point',(132,939),(147,951),10,11,'tip')
 arm('Inner barb',(83,936),(90,961),11,14,'bone')
 b(limb,'String nock',s*188,834,52,12,12,23,'iron')
cord=sub('Draw cord',(-228,668,65))
for s in [-1,1]:
 line(cord,'Twisted cord',(s*189,834),61,(s*3,667),73,5,5,'twine')
 line(cord,'Serving',(s*189,834),61,(s*168,815),62,8,8,'hide')
 line(cord,'Center serving',(s*22,684),72,(s*3,667),73,8,8,'leather')
bolt=sub('Bolt assembly',(-228,667,78))
b(bolt,'Ash shaft',0,788,78,13,422,13,'shaft')
for s in [-1,1]:
 for i in range(4):
  b(bolt,'Split flight',s*15,598+i*16,78,25,14,6,'feather' if i!=1 else 'iron',s*32)
for y in [581,662,975,989]:b(bolt,'Collar',0,y,78,18,9,18,'bronze')
b(bolt,'Bodkin socket',0,1000,78,20,25,20,'iron')
for i in range(9):
 b(bolt,'Forged broadhead',0,1010+9*i,78,53-6*i,10,12,'blade')
for s in [-1,1]:
 line(bolt,'Cutting edge',(s*27,1005),78,(s*2,1085),78,7,15,'edge')
 line(bolt,'Barbed wing',(s*28,1000),78,(s*18,1034),78,9,13,'edge')
b(bolt,'Fuller',0,1039,85,10,77,6,'iron')
b(bolt,'Ridge',0,1036,89,4,67,4,'trim')
b(bolt,'Maker mark',0,1014,93,9,9,5,'brass',45)
paint=src[src.index('colors=dict'):]
paint=paint.replace('y=1232','y=1562').replace('archer_pauldron.png','archer_crossbow.png')
paint=paint.replace('rng=np.random','colors.update(wood=(78,45,29),shaft=(118,73,43),feather=(200,198,183),blade=(116,136,145),edge=(188,201,201),twine=(158,129,89))\nrng=np.random')
paint=paint.replace("elif c in ('hide','leather')","elif c in ('hide','leather','wood','shaft')")
exec(paint)
