import json,glob,numpy as np
from scipy.spatial.transform import Rotation
m=json.load(open(glob.glob('*.bbmodel')[0]));E={a['uuid']:a for a in m['elements']+m['groups']}
geo={};par={}
def visit(nodes,pa=None):
 for n in nodes:
  if type(n)==dict:
   name=E[n['uuid']]['name'];par[name]=pa
   visit(n['children'],name)
  else:
   e=E[n];p=np.array(e['origin']);a,b=np.array(e['from']),np.array(e['to'])
   r=Rotation.from_euler('xyz',e['rotation'],degrees=True)
   geo.setdefault(pa,[]).append(r.apply(np.array(np.meshgrid(*zip(a,b))).reshape(3,-1).T-p)+p)
visit(m['outliner'])
geo={k:np.vstack(v) for k,v in geo.items()}
G={g['name']:g for g in m['groups']}
def pose(an,t):
 p={}
 for u,a in an['animators'].items():
  for ch,pre in [('rotation',''),('scale','*'),('position','@')]:
   keys=[k for k in a['keyframes'] if k['channel']==ch]
   if keys:p[pre+a['name']]=[np.interp(t,[k['time'] for k in keys],[float(k['data_points'][0][c]) for k in keys]) for c in 'xyz']
 return p
def floor(p):
 aff={None:(np.eye(3),np.zeros(3))};mins={}
 for n,parent in par.items():
  A,T=aff[parent];o=np.array(G[n]['origin'])
  R=Rotation.from_euler('xyz',np.array(G[n]['rotation'])+p.get(n,[0,0,0]),degrees=True).as_matrix()*p.get('*'+n,[1,1,1])
  a,t=A@R,T+A@(o+p.get('@'+n,0)-R@o)
  aff[n]=(a,t)
  if n in geo:mins[n]=round(float(np.min(geo[n]@a[1]+t[1])),2)
 return mins
if __name__=='__main__':
 for an in m['animations']:
  n=an['name'].split('.')[-1]
  if n=='look_at_target':continue
  ts=np.linspace(0,an['length'],13)
  vals=[floor(pose(an,t)) for t in ts]
  low=min((v,k,round(float(t),2)) for f,t in zip(vals,ts) for k,v in f.items())
  if low[0]<-.35 or n in ('walk','run','aim'):print(n,low)
  if n=='death':print(vals[-1])
