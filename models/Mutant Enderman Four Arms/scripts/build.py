"""Build the four-arm Enderman in front-sheet coordinates, 12 pixels per unit."""
from pathlib import Path
import base64, json, math, uuid
import numpy as np
from PIL import Image
root=Path(__file__).resolve().parents[1]
N=512
atlas=Image.new('RGB',(N,N),'#130e19')
name='Mutant Enderman Four Arms'
m=dict(meta=dict(format_version='5.0',model_format='bedrock',box_uv=False),name=name,model_identifier='mutant_enderman_four_arms',visible_box=[6,7,3],resolution=dict(width=N,height=N),elements=[],outliner=[],groups=[],animations=[])
def uid(k):return str(uuid.uuid5(uuid.NAMESPACE_URL,name+str(k)))
def pos(x,y,z):return [round(i/12,5) for i in (x,1132-y,z)]
nodes={None:m['outliner']}
frame={}
rank={}
def bone(n,p,x,y,z,a=0):
    # a: rest angle, so the bone's X axis stays the limb's hinge.
    frame[n]=(p,np.array(pos(x,y,z)),a)
    nodes[n]=[]
    nodes[p].append(dict(uuid=uid(n),children=nodes[n]))
    m['groups'].append(dict(name=n,uuid=uid(n),origin=pos(x,y,z),rotation=[0,0,0]))
    return n
from swatches import panel,cells,S
# Blockbench and Bedrock shade front faces to 80 percent; the sheets are already
# lit, so armor is stored brighter by that factor to land on the sheet's colours.
GAIN=1.25
crystal={'rootspur':['3f1670','521d8c','481980'],'spur':['7527b0','8f30c9','6a22a4'],
 'blade':['a838dc','c04be8','9a30d0'],'point':['d862f4','e87cfa','cc55ec']}
purple={'fang':['1a0b2c','2c1250','22103c'],'violet':['8a2cc0','a83cdc']}
crystal.update(purple)
cache={}
u=v=row=0
def tile(n,mat,x,y,w,h,ew,eh,face):
    global u,v,row
    if mat=='eye':art=S['eye'] if face=='north' else S['eye'][:1,:1]
    elif mat=='mouth':
        art=S['maw'] if n=='Maw' else S['maw'][2:6] if y<250 else S['maw'][11:17]
        if face not in ('north','south'):art=S['maw'][4:9,:5]*.6
    elif mat in crystal:
        W,H=cells(ew,9),cells(eh,9)
        c=np.array([list(bytes.fromhex(k)) for k in crystal[mat]],float)
        j,i=np.indices((H,W));art=c[(i+2*j+(face in ('east','west')))%len(c)]
    else:art=panel(n,mat,face,x,y,w,h,ew,eh)
    if mat in ('eye','mouth') and face in ('north','south'):
        # Glow is near white in the sheet: keep its magenta tint instead of clipping.
        art=art*np.minimum(GAIN,255/art.max(axis=2,keepdims=True))/GAIN
    art=np.clip(np.rint(art*GAIN),0,255).astype('uint8')
    H,W=art.shape[:2]
    key=(W,H,art.tobytes())
    if key in cache:return cache[key]
    if u+W>N:u=0;v+=row;row=0
    assert v+H<=N
    atlas.paste(Image.fromarray(art),(u,v))
    cache[key]=[u,v,u+W,v+H];u+=W;row=max(row,H)
    return cache[key]
from swatches import FRONT
def box(p,n,t,x,y,z,w,h,d,a=0,rx=0,ry=0,paint=True,front=None,back=None):
    id=uid(len(m['elements']))
    faces={}
    for f in ('north','south','east','west','up','down'):
        mat=(front if f=='north' else back if f=='south' else None) or t
        # Panels are authored for the +x side; the other side is mirrored.
        g={'east':'west','west':'east'}.get(f,f) if x<0 else f
        flip=x<0
        if g=='west':g='east';flip=not flip
        if g=='south' and x:flip=not flip
        ax=x
        if n in FRONT and f in ('north','south'):flip=False
        else:ax=abs(x)
        l,b,r,e=tile(n,mat,ax,y,w,h,d if f in ('east','west') else w,d if f in ('up','down') else h,g)
        if flip:l,r=r,l
        faces[f]=dict(uv=[l,b,r,e],texture=0)
    m['elements'].append(dict(name=n,type='cube',uuid=id,origin=pos(x,y,z),rotation=[rx,ry,a],faces=faces,box_uv=False,to=pos(x+w/2,y-h/2,z+d/2),**{'from':pos(x-w/2,y+h/2,z-d/2)}))
    rank[id]=({'skin':0,'black':1,'fang':2,'mouth':2,'iron':3,'rim':4}.get(t,5),-w*h*d)
    nodes[p].append(id)
def beam(p,n,t,x,y,X,Y,z,w,d,**kw):
    box(p,n,t,(x+X)/2,(y+Y)/2,z,w,math.hypot(X-x,Y-y),d,round(math.degrees(math.atan2(X-x,Y-y)),3),**kw)
R=bone('Root',None,0,1132,0)
P=bone('Pelvis',R,0,554,0)
B0=bone('Spine',P,0,530,0)
C=bone('Chest',B0,0,474,0)
NK=bone('Neck',C,0,362,-8)
H=bone('Head',NK,0,329,-29)
J=bone('Jaw',H,0,255,-56)
box(B0,'Waist','skin',0,535,0,108,90,76)
box(P,'Hips','skin',0,593,0,130,74,84)
box(P,'Belt','iron',0,552,0,124,31,96)
box(P,'Buckle','rim',0,556,-53,60,39,14)
box(P,'Inset','iron',0,552,-62,40,22,6)
AF=bone('ApronFront',P,0,568,-44)
AB=bone('ApronBack',P,0,568,44)
for q,z in ((AF,-44),(AB,44)):
    k=0 if z<0 else 3   # the flaps differ in width so they can swing past each other
    box(q,'Apron','iron',0,606,z,66-k,70,13)
    box(q,'Hem','rim',0,639,z,61-k,10,17)
    for sx in (1,-1):box(q,'Apron piping','rim',(33-k/2)*sx,602,z,10,56,20)
box(C,'Torso','skin',0,410,0,129,200,99)
box(NK,'Gorget','skin',0,318,-24,106,135,110,rx=-23)
box(C,'Cuirass','iron',0,422,0,168,104,119)
box(B0,'Plackart','iron',0,489,0,144,42,104)
box(B0,'Abdominal plate','iron',0,495,0,79,40,110)
for y in (482,511):box(B0,'Binding torso','rim',0,y,0,81,10,113)
box(C,'Collar','rim',0,381,0,66,13,122)
box(H,'Skull','skin',0,168,-77,139,82,129)
box(H,'Helm','iron',0,126,-77,160,44,150)
box(H,'Brow','rim',0,143,-78,162,11,154)
box(H,'Nasal','rim',0,132,-78,34,76,161)
box(H,'Nape','iron',0,184,1,164,83,14)
box(H,'Nape trim','rim',0,227,1,167,11,17)
box(H,'Upper lip','black',0,198,-141,110,24,21)
box(H,'Incisor','black',0,213,-157,15,19,14)
box(H,'Throat','black',0,252,-83,112,97,72)
box(H,'Maw','mouth',0,251,-120,94,88,27,back='fang')
box(H,'Radiant palate','mouth',0,225,-135,90,43,14,rx=-32)
# Lower throat follows the jaw; the floor and rear wall stay hidden until it drops.
box(J,'Radiant palate','mouth',0,275,-138,90,50,14,rx=35)
box(H,'Mouth rear','mouth',0,261,-122,95,107,9)
box(J,'Jaw floor','mouth',0,291,-112,102,14,78)
box(J,'Jaw root','black',0,274,-76,108,62,46)
box(J,'Mandible','iron',0,319,-112,149,42,105,rx=-6,paint=False)
box(J,'Lower gum','fang',0,299,-133,114,11,76)
for s,L in [(1,'R'),(-1,'L')]:
    def B(p,n,t,x,y,z,w,h,d,a=0,**kw):box(p,n,t,s*x,y,z,w,h,d,s*a,**kw)
    def A(p,n,t,x,y,X,Y,z,w,d,**kw):beam(p,n,t,s*x,y,s*X,Y,z,w,d,**kw)
    B(H,'Mouth lining','black',58,258,-112,19,84,34)
    B(H,'Temple','iron',73,181,-68,15,75,138)
    B(H,'Eye socket','black',42,173,-144,56,40,13)
    EY=bone('Eye'+L,H,s*42,174,-150)
    B(EY,'Eye','eye',42,174,-152,50,14,5,paint=False)
    B(H,'Cheek plate','rim',65,204,-140,32,36,28)
    B(H,'Helmet skirt','iron',73,239,-55,14,75,95)
    B(H,'Skirt edge','rim',74,241,-105,14,73,9)
    A(H,'Horn base','rim',73,166,132,142,-71,50,54)
    A(H,'Horn bend','rim',119,151,164,133,-71,48,49)
    A(H,'Horn shaft','rim',160,149,141,78,-71,40,41)
    A(H,'Horn point','rim',139,92,120,48,-71,26,27)
    B(J,'Chin guard','rim',54,318,-166,28,12,15)
    B(J,'Jaw hinge','iron',73,311,-101,23,48,103)
    B(J,'Jaw rail','iron',69,287,-69,16,69,41,rx=25)
    for k in range(3):
        B(J,'Tooth','fang',27+23*k,298-k*8,-163+k*13,12,20+k*6,12,-k*5)
        B(H,'Fang','fang',35+13*k,211+k*12,-143+k*9,10,18+k*7,13)
    B(C,'Shoulder socket','skin',85,358,9,46,64,77,29)
    B(C,'Pectoral','iron',51,416,0,68,106,130)
    B(C,'Upper flange','rim',58,364,0,57,14,133)
    B(C,'Lower flange','rim',53,467,0,62,20,134)
    B(B0,'Side plate','iron',61,491,0,26,32,102)
    FB=bone('Fauld'+L,P,s*68,530,0,s*13)
    B(FB,'Fauld','rim',79,577,0,14,104,95,13)
    B(FB,'Fauld inset','iron',86,576,0,9,84,76,13)
    T=bone('Thigh'+L,P,s*44,608,0)
    K=bone('Shin'+L,T,s*61,810,0)
    F=bone('Foot'+L,K,s*64,1054,0)
    TO=bone('Toe'+L,F,s*64,1118,-48)
    TS=bone('Tasset'+L,T,s*60,616,0,s*6)
    KG=bone('Kneeguard'+L,K,s*62,810,0)
    B(T,'Hip joint','skin',44,610,0,56,54,60)
    B(K,'Knee joint','skin',60,810,0,52,50,58)
    B(F,'Ankle joint','skin',64,1050,0,52,46,56)
    A(T,'Thigh','skin',44,609,60,816,0,49,55)
    for i in (0,1):
        B(T,'Strap','iron',48+i*5,651+i*47,0,58,17,61,6)
        B(TS,'Tasset','iron',62+i*5,647+i*57,0,37,70-i*23,73,6)
        B(TS,'Tasset trim','rim',65+i*5,681+i*40,0,38,10,76,6)
    A(K,'Shin','skin',59,800,64,1020,0,54,61)
    B(K,'Knee strap','iron',60,810,0,60,23,71)
    B(KG,'Poleyn','rim',68,815,-41,62,79,26)
    B(KG,'Kneecap','iron',68,815,-56,41,58,8)
    B(K,'Greave','iron',64,1001,0,70,145,78)
    for y in (942,1038):B(K,'Greave band','rim',64,y,0,80,30,87)
    B(F,'Heel','rim',64,1110,37,74,43,20)
    B(F,'Boot','iron',64,1090,-9,72,76,100)
    B(F,'Sole','rim',64,1124,-1,73,16,88,paint=False)
    B(TO,'Sole','rim',64,1126,-66,69,12,44,paint=False)
    B(TO,'Toe cap','rim',64,1110,-69,74,44,44)
    B(F,'Instep','iron',64,1080,-49,70,15,50)
    for outer in (True,False):
        tag=('Upper' if outer else 'Lower')+L
        x,y,z,ex,ey,wx,wy=(104,335,34,252,493,342,666) if outer else (88,377,-24,162,600,210,809)
        a=24 if outer else 11
        aa=math.degrees(math.atan2(ex-x,ey-y));ha=a*.74
        Q=bone('Clavicle'+tag,C,s*(x-46),y+10,z)
        U=bone('Arm'+tag,Q,s*x,y,z,s*aa)
        if outer:PD=bone('Pauldron'+tag,U,s*x,y,z,s*44)
        E=bone('Forearm'+tag,U,s*ex,ey,z,s*a)
        D=bone('Hand'+tag,E,s*wx,wy,z,s*ha)
        A(U,'Upper arm','skin',x,y,ex,ey,z,36,42)
        B(U,'Shoulder joint','skin',x,y,z,48,48,52,aa)
        B(D,'Wrist joint','skin',wx,wy,z,45,44,49,ha)
        if outer:
            for i,(cx,cy,w,h,d) in enumerate([(120,333,86,88,102),(164,374,81,54,85),(201,406,62,57,66)]):
                ang=44
                B(PD,'Pauldron '+str(i),'iron',cx,cy,z,w,h,d,ang)
                for sign in (-1,1):
                    B(PD,'Rolled edge','rim',cx+sign*(h-8)*.347,cy+sign*(h-8)*.36,z,w+3,10,d+3,ang)
            # Two slightly swept crystal blades per pauldron. Anchor at the
            # plate normal, then rake the outer spur away from the inner one.
            for cx,cy,size,angle,depth in [(148,305,1,29,-12),(182,357,.86,47,4)]:
                px,py=cx,cy
                for k,(material,width,length,turn) in enumerate([
                    ('rim',43,10,12),('rootspur',40,15,10),('spur',35,20,5),
                    ('blade',27,20,0),('blade',17,15,-6),('point',8,12,-12)]):
                    theta=angle+turn
                    dist=length*size
                    dx=math.sin(math.radians(theta))*dist
                    dy=-math.cos(math.radians(theta))*dist
                    B(PD,'Spike socket' if k==0 else 'Crystal facet '+str(k),material,
                      px+dx/2,py+dy/2,z+depth,width*size,dist+2.4,(width*.88+2)*size,-theta,paint=False)
                    px+=dx;py+=dy
            B(U,'Cuff','iron',229,466,z,53,49,58,40)
            for t in (-1,1):B(U,'Binding','rim',229+t*13,466+t*15,z,55,10,61,40)
        else:
            for i in (-1,1):B(U,'Harness','iron',128+7*i,478+21*i,z,49,16,48,20)
            B(U,'Vamplate','iron',142,480,z,31,88,58,20)
            B(U,'Edging','rim',158,474,z,10,94,62,20)
            B(U,'Cuff','iron',151,570,z,49,49,53,18)
            for t in (-1,1):B(U,'Binding','rim',151+6*t,570+19*t,z,51,10,56,18)
        B(E,'Elbow','skin',ex,ey,z,44,46,47,a)
        A(E,'Forearm','skin',ex,ey,wx,wy,z,48,52)
        cx,cy=(313,609) if outer else (195,735)
        B(E,'Bracer','iron',cx,cy,z,80,155,83,a)
        for off in (-56,26):
            B(E,'Bracer band','rim',cx+off*math.sin(math.radians(a)),cy+off*math.cos(math.radians(a)),z,94,29,94,a)
        hx,hy=(367,712) if outer else (224,849)
        B(D,'Palm','skin',hx,hy,z,78,102,59,a*.74)
        B(D,'Hand guard','rim',hx+13,hy-3,z-33,64,76,15,a*.74,ry=-s*24,paint=False)
        B(D,'Debris whorl','iron',hx+17,hy-3,z-42,53,64,4,a*.74,ry=-s*24,paint=False)
        # Each digit is a chain of hinges with a rounded overlap at every joint.
        def digit(name,x0,y0,angles,parts):
            parent=D;px,py=x0,y0
            for (suffix,length,w,d,ring),g in zip(parts,angles):
                parent=bone(name+suffix,parent,s*px,py,z,s*g)
                sn,cs=math.sin(math.radians(g)),math.cos(math.radians(g))
                at=lambda k:(px+sn*k,py+cs*k)
                B(parent,'Digit','skin',*at((length-7)/2),z,w,length+7,d,g)
                if ring:
                    n,c,h,rw,rd=ring
                    B(parent,n,'iron',*at(c),z,rw,h,rd,g)
                px,py=at(length)
        ta=math.degrees(math.atan2(-75,67))
        digit('Thumb'+tag,hx-24,hy-9,(ta,ta),[('',55,32,34,('Thumb ring',37,32,38,40)),('Tip',45,29,31,None)])
        for i in range(3):
            g=(-25+i*8) if outer else (-31+i*7)
            digit('Finger'+tag+str(i+1),hx-27+i*32,hy+39+(i==1)*7,(g+12,g+12,g),
                  [('',26,27,38,('Finger cuff',13,22,31,45)),('Mid',26,24,35,('Finger ring',14,22,29,42)),('Tip',44,27,37,None)])
# Set the head forward over the gorget, keeping jaw and skull pivots together.
HEAD=(H,J,'EyeL','EyeR')
head_ids=set(n for p in HEAD for n in nodes[p] if isinstance(n,str))
for e in m['elements']+m['groups']:
    if e['uuid'] in head_ids or e['name'] in HEAD:
        for key in ('origin','from','to'):
            if key in e:e[key][2]-=2
for n in HEAD:
    q,o,a=frame[n];frame[n]=(q,o+[0,0,-2],a)
# Move everything from sheet space into rest-rotated bone space. All rest
# rotations are about Z, so angles simply add along the chain.
from flicker import rot,pairs,GAP
from poses import POSES
groups={g['name']:g for g in m['groups']};els={e['uuid']:e for e in m['elements']}
stored={}
for n,(q,o,a) in frame.items():
    pa=frame[q][2] if q else 0
    stored[n]=o if q is None else rot([0,0,-pa])@(o-frame[q][1])+stored[q]
    groups[n]['origin']=[round(float(k),5) for k in stored[n]]
    groups[n]['rotation']=[0,0,round(a-pa,5)]
    for k in nodes[n]:
        if not isinstance(k,str):continue
        e=els[k];c=np.array(e['origin'],float);half=(np.array(e['to'])-e['from'])/2
        c=rot([0,0,-a])@(c-o)+stored[n]
        r=(e['rotation'][2]-a+180)%360-180
        e.update(origin=c.round(5).tolist(),rotation=[*e['rotation'][:2],round(r,3)+0.])
        e['from']=(c-half).round(5).tolist();e['to']=(c+half).round(5).tolist()
# Separate coplanar faces, at rest and through every test pose. The armor or
# detail layer is lifted a hair above whatever it covers.
# Hinge sweeps cover side faces that slide past each other at in-between angles.
hinge=[n for n in groups if n!='Root'];rs=np.random.default_rng(1001)
SWEEP=[{b:[float(rs.uniform(-60,60)),0,0] for b in hinge} for _ in range(18)]
every=[{},*POSES.values(),*SWEEP];active=every
for step in range(60):
    moves={};dirty=[]
    for pose in active:
        found=pairs(m,pose)
        if found:dirty.append(pose)
        for a,ax,sa,b,bx,sb,_ in found:
            top=(b,bx,sb) if rank[b['uuid']]>rank[a['uuid']] or (rank[a['uuid']]==rank[b['uuid']] and b['uuid']>a['uuid']) else (a,ax,sa)
            moves[top[0]['uuid'],top[1],top[2]]=top
    if not moves:
        if active is every:break
        active=every   # settled: confirm against the full pose set again
        continue
    active=dirty
    for e,ax,sg in moves.values():
        k='to' if sg>0 else 'from'
        e[k][ax]=round(e[k][ax]+sg*GAP*.55,5)
else:raise SystemExit('Coplanar faces did not settle')
print('flicker passes',step)
tex=root/'textures/mutant_enderman_four_arms.png'
atlas.save(tex)
m['textures']=[dict(name=tex.name,path=tex.as_posix(),relative_path='textures/'+tex.name,uuid=uid('atlas'),id='0',width=N,height=N,uv_width=N,uv_height=N,source='data:image/png;base64,'+base64.b64encode(tex.read_bytes()).decode())]
# Preview clip: one extreme pose per second. Blockbench 5 uses rig-space signs;
# its Bedrock exporter flips X and Y when it writes the .animation.json.
SIGN=(1,1,1)
frames=[{},*POSES.values(),{}]
animators={}
for n in sorted({b for p in frames for b in p}):
    assert n in groups,n
    animators[uid(n)]=dict(name=n,type='bone',keyframes=[dict(channel='rotation',uuid=uid(f'key{n}{i}'),time=i,interpolation='linear',
        data_points=[{c:str(round(v*k,3)) for c,v,k in zip('xyz',p.get(n,(0,0,0)),SIGN)}]) for i,p in enumerate(frames)])
m['animations']=[dict(uuid=uid('rig_test'),name='animation.mutant_enderman_four_arms.rig_test',loop='loop',override=False,length=len(frames)-1,snapping=24,animators=animators)]
from mouth import install
install(m)
(root/(name+'.bbmodel')).write_text(json.dumps(m,separators=(',',':')))
print(len(m['elements']),len(m['groups']),v+row)
