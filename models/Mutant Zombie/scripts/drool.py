from pathlib import Path
import json,uuid,math
p=Path(__file__).resolve().parents[1]/'Mutant Zombie.bbmodel'
m=json.loads(p.read_text())
E=m['elements'];G={g['name']:g for g in m['groups']}
nodes={}
def index(n):
    nodes[n['uuid']]=n['children']
    for c in n['children']:
        if isinstance(c,dict):index(c)
index(m['outliner'][0])
def group(name,parent,origin,items):
    if name in G:return
    ids={E[i]['uuid'] if isinstance(i,int) else G[i]['uuid'] for i in items}
    sib=nodes[G[parent]['uuid']]
    kids=[c for c in sib if (c if isinstance(c,str) else c['uuid']) in ids]
    assert len(kids)==len(ids),name
    for c in kids:sib.remove(c)
    u=str(uuid.uuid4())
    G[name]=dict(name=name,origin=origin,uuid=u,rotation=[0,0,0]);m['groups'].append(G[name])
    nodes[u]=kids;sib.append(dict(uuid=u,children=kids))
# side, strand index, drop index, phase offset (frames)
sides=[('Right ',301,302,0),('Left ',297,298,19)]
for side,si,di,_ in sides:
    assert E[si]['name']=='Venom' and E[di]['name']=='Drop'
    x=E[si]['origin'][0];top=E[si]['to'][1];z=E[si]['origin'][2]
    group(side+'drool','Head',[x,top,z],[si,di])
    group(side+'strand',side+'drool',[x,top,z],[si])
    group(side+'drop',side+'drool',list(E[di]['origin']),[di])
N=24;FPS=20
# Drool lives inside the walk cycle: each strand flings its drop off on a footfall.
anim=next(a for a in m['animations'] if a['name']=='walk')
m['animations']=[a for a in m['animations'] if a['name']!='drool']
for side,*_ in sides:
    for b in ('drool','strand','drop'):anim['animators'].pop(G[side+b]['uuid'],None)
def key(name,f,v,ch):
    ks=anim['animators'].setdefault(G[name]['uuid'],dict(name=name,type='bone',keyframes=[]))['keyframes']
    ks.append(dict(channel=ch,time=round(f/FPS,4),uuid=str(uuid.uuid4()),interpolation='linear',
                   data_points=[dict(zip('xyz',[str(round(float(c),5)) for c in v]))]))
L=3.9;SMAX=1.42
def state(k):
    """k = frames since the drop broke off. Returns strand stretch, drop scale, drop y offset."""
    if k<4:                                  # impact flings the drop down; strand recoils
        s=1+[-.22,-.1,.07,.03][k];return s,1.2,-L*(SMAX-1)-[.5,1.8,3.9,6.8][k]
    if k<5:return 1-.01,0,0                  # gone
    if k<14:                                 # new bead swells at the tip
        return 1,.85*(k-4)/9,0
    u=(k-13)/10;st=1+(SMAX-1)*u**1.6       # strand sags and stretches toward the next footfall
    return st,.85+.35*u,-L*(st-1)
# Right side lets go on the f3 hip drop, left side on the f15 drop.
for f in range(N+1):
    for side,si,di,ph in [('Right ',0,0,3),('Left ',0,0,15)]:
        t=f%N;k=(t-ph)%N
        st,ds,y=state(k)
        thin=1-.35*(st-1)/(SMAX-1) if st>1 else 1+.6*(1-st)
        rec=4*math.exp(-k/2.5)*math.sin(k*1.8)*(1-k/N)
        bob=math.sin(2*math.pi*(t-5)/12)           # trails the head bob
        key(side+'drool',f,[2.2*bob+.5*rec,0,(1.2 if side=='Right ' else -1.2)*bob+rec],'rotation')
        key(side+'strand',f,[thin,st,thin],'scale')
        key(side+'drop',f,[0,y,0],'position')
        key(side+'drop',f,[ds,ds,ds],'scale')
for a in anim['animators'].values():
    for ch in {k['channel'] for k in a['keyframes']}:
        ks=[k for k in a['keyframes'] if k['channel']==ch]
        assert len(ks)==N+1 and ks[0]['data_points']==ks[-1]['data_points'],(a['name'],ch)
p.write_text(json.dumps(m,separators=(',',':')))
print('ok',len(anim['animators']),[a['name'] for a in m['animations']])
