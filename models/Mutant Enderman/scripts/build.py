from pathlib import Path
import json, uuid, base64, math
import numpy as np
from PIL import Image
root=Path(__file__).resolve().parents[1]
ref=np.array(Image.open(root.parents[1]/'reference/mutant_enderman/me_01.jpeg').convert('RGB'),float)
# One texel size for the whole model: half an art pixel of the sheet.
PITCH=5.25
# Paint out studs drawn over the side plates; the model has real studs there.
def clone(dst,src):
    l,t,q,b=[round(i/2) for i in dst];l0,t0,r0,b0=[i/2 for i in src]
    yy=np.linspace(t0,b0,b-t,endpoint=False).astype(int)+180
    xx=np.linspace(l0,r0,q-l,endpoint=False).astype(int)+880
    ref[t+180:b+180,l+880:q+880]=ref[np.ix_(yy,xx)]
clone((216,424,290,548),(292,428,366,552))
clone((202,572,264,696),(272,580,334,704))
clone((174,1112,216,1204),(136,1118,174,1210))
clone((216,1106,258,1200),(256,1100,288,1194))
clone((174,1200,260,1244),(207,1246,262,1288))
clone((198,1288,250,1372),(207,1222,259,1290))
clone((250,1288,302,1366),(207,1222,259,1290))
clone((206,1366,296,1444),(207,1222,262,1290))
BRONZE=('iron','trim','boot','crown','cloth')
def sample(X,Y,material,scale=PITCH):
    """Median colour of each texel's footprint, ignoring ink outlines.

    Returns colours plus a mask of texels that were only outline."""
    o=(np.arange(5)-2)/5*scale*.9
    oy,ox=[a.ravel() for a in np.meshgrid(o,o,indexing='ij')]
    px=ref[np.clip(np.rint(Y[...,None]+oy),0,ref.shape[0]-1).astype(int),
           np.clip(np.rint(X[...,None]+ox),0,ref.shape[1]-1).astype(int)]
    ink=px.max(3)<(44 if material in BRONZE else 24 if material in ('dark','void') else -1)
    lost=ink.mean(2)>.6
    med=np.nanmedian(np.where((ink&~lost[...,None])[...,None],np.nan,px),axis=2)
    return med,lost
N=512
atlas=Image.new('RGB',(N,N),(18,14,26))
def uid(s):return str(uuid.uuid5(uuid.NAMESPACE_URL,'mutant_enderman/'+s))
m=dict(meta=dict(format_version='5.0',model_format='bedrock',box_uv=False),name='Mutant Enderman',model_identifier='mutant_enderman',visible_box=[6,7,2.5],resolution=dict(width=N,height=N),groups=[],elements=[],outliner=[],animations=[])
def pos(x,y,z):return [round(i/14,5) for i in (x,1334-y,z)]
nodes={None:m['outliner']}
def bone(name,parent,x,y,z):
    nodes[name]=[]
    nodes[parent].append(dict(uuid=uid(name),children=nodes[name]))
    m['groups'].append(dict(name=name,uuid=uid(name),origin=pos(x,y,z),rotation=[0,0,0]))
    return name
# Surface swatches for return edges and surfaces hidden in the turnaround
sw={'light':(433,642,451,656),'iron':(326,784,374,830),'dark':(196,669,252,710),'boot':(304,1172,378,1231),'trim':(327,1050,366,1102),'void':(1296,806,1376,890),'crown':(423,254,461,287),'black':(413,425,465,464),'cloth':(424,877,459,982),'gem':(435,294,451,313),'gold':(375,308,390,315),'rune':(189,814,195,847)}
tiles={};cache={}
def tidy(rgb):
    # Snap isolated flecks to an existing nearby tone, retaining connected
    # scratches, bevels, gold inlay and violet cracks.
    h,w=rgb.shape[:2]
    padded=np.pad(rgb,((1,1),(1,1),(0,0)),mode='edge')
    near=np.stack([padded[y:y+h,x:x+w] for y in range(3) for x in range(3)
                   if (x,y)!=(1,1)])
    delta=np.abs(near-rgb).max(axis=3)
    r,g,b=rgb.transpose(2,0,1)
    accent=((b-g>26)&(b>r))|((r-b>36)&(g>b+12))
    lone=((delta<13).sum(axis=0)<=1)&~accent
    med=np.median(near,axis=0)
    best=np.abs(near-med).sum(axis=3).argmin(axis=0)
    j,i=np.indices((h,w))
    out=np.where(lone[:,:,None],near[best,j,i],rgb)
    # Merge slight value variations without shifting the metal's hue.
    value=out.mean(axis=2)
    step=np.where(value<42,7,11)
    shift=np.round(value/step)*step-value
    return out+np.where(accent,0,shift)[:,:,None]

# Shared coordinates keep the painted junction between chest plates seamless.
_y,_x=np.mgrid[:70,:81]
chest,_lost=sample(232+_x*PITCH,405+_y*PITCH,'iron')
chest=tidy(chest*1.25)
_l=chest.mean(2,keepdims=True);chest=np.where((chest[...,:1]>chest[...,2:]*1.9)|(chest[...,2:]>chest[...,1:2]*1.4),chest,chest*(82+(_l-82)*.82)/np.maximum(_l,1))
# Sample the sheet in each plate's local frame. Keep the natural hue shifts
# and the two different wear patterns on the left and right sides.
def pixel_art(rgb,detail,material):
    h,w=rgb.shape[:2]
    if detail in ('Core','Heart','Rib cage','Sternum','Abdomen'):
        # Preserve pink in the highlights when compensating for face lighting.
        rgb/=np.maximum(1,rgb.max(axis=2,keepdims=True)/255)
    if detail=='Eye':
        rgb[:]=[255,236,255]
        rgb[:,w//3:2*w//3]=[255,92,255]
    elif material=='gem' and detail!='Core':
        # Four flat facets, lit from the upper left like the crown stone.
        rgb[:]=[128,50,172];rgb[-1]=[78,30,112];rgb[:,-1]=[92,36,130]
        rgb[:max(1,h//2),:max(1,w//2)]=[232,120,246]
        rgb[0,0]=[255,200,255]
    elif detail not in ('Core','Heart','Rib cage','Sternum','Abdomen','Face','Chin'):
        if material in ('iron','boot','trim','cloth','dark','void','crown') and min(h,w)>=4:
            if detail not in ('Breastplate','Inner plate','Skull','Setting'):
                rgb=tidy(rgb)
        if material in BRONZE and min(h,w)>=3:
            # Soften the wear contrast around the plate's own tone.
            lum=rgb.mean(2);mid=np.median(lum)
            gold=(rgb[:,:,0]>rgb[:,:,2]*1.9)&(lum>70)|(rgb[:,:,2]>rgb[:,:,1]*1.5)
            rgb=np.where(gold[...,None],rgb,rgb*((mid+(lum-mid)*.82)/np.maximum(lum,1))[...,None])
        rgb=np.round(rgb/4)*4
    return np.clip(rgb,0,255).astype('uint8')

def tile(patch,w,h,light,detail,material):
    swatch=isinstance(patch,str)
    if swatch:patch=sw[patch]
    key=patch,w,h,light,detail,material
    if key in cache:return cache[key]
    if len(patch)==4:
        l,t,r,b=patch
        patch=((l+r)/2,(t+b)/2,r-l,b-t,0)
    x,y,a,b,ang=patch
    c=math.cos(math.radians(ang));s=math.sin(math.radians(ang))
    j,i=np.mgrid[:h,:w]
    def span(q,n,size):
        # Keep native pixel scale: mirror a swatch that is too small for the
        # face instead of stretching it into streaks.
        if detail in ('Breastplate','Inner plate','Face','Chin'):return ((q+.5)/n-.5)*size
        real=n*PITCH
        if real>size*1.15 and size>=2*PITCH or swatch and real<size:
            d=(q+.5-n/2)*PITCH+size/2
            return size/2-np.abs(np.mod(d,2*size)-size)
        return ((q+.5)/n-.5)*size
    u=span(i,w,a);v=span(j,h,b)
    rgb,lost=sample(x+u*c-v*s,y+u*s+v*c,material,min(PITCH,a/w,b/h) if not swatch else PITCH)
    paper=(rgb.min(2)>145)&(np.ptp(rgb,axis=2)<24)
    paper|=(rgb.min(2)>84)&(rgb[:,:,1]>=rgb[:,:,0]-1)&(np.ptp(rgb,axis=2)<24)
    if material in ('dark','void'):paper|=(rgb.min(2)>66)&(np.ptp(rgb,axis=2)<18)
    if detail in ('Back Rib cage','Back Sternum','Back Abdomen'):
        # The armour drawn over the spine is separate geometry.
        lost=lost|(rgb[:,:,0]>=rgb[:,:,2])&(rgb.max(2)>44)
    rgb=rgb*light
    # Keep background out of bevels at the silhouette.
    mask=paper|lost
    if detail in ("Core","Heart","Rib cage","Face","Skull"):mask[:]=False
    for _ in range(4):
        if not mask.any():break
        for axis in (0,1):
            for d in (-1,1):
                take=mask & ~np.roll(mask,d,axis)
                rgb[take]=np.roll(rgb,d,axis)[take];mask[take]=False
    rgb[mask]=[30,25,36] if detail.startswith('Back ') and material in ('dark','void') else [43,33,43]
    if detail not in ('Breastplate','Inner plate') and min(w,h)>2 and material in ("iron","trim","boot","crown","cloth"):
        rgb[0]*=1.07;rgb[-1]*=.84;rgb[:,0]*=1.03;rgb[:,-1]*=.92
    # Both coplanar chest plates use the same texels where they overlap.
    if detail in ('Breastplate','Inner plate'):
        X=np.clip(np.rint((x+u-232)/PITCH),0,80).astype(int)
        Y=np.clip(np.rint((y+v-405)/PITCH),0,69).astype(int)
        rgb=chest[Y,X]
    cache[key]=len(tiles)
    tiles[len(tiles)]=Image.fromarray(pixel_art(rgb,detail,material))
    return cache[key]
def box(g,n,x,y,z,w,h,d,mat='iron',a=0,f=True,b=None,side=None,rx=0,ry=0,pad=3):
    ident=uid(g+n+str(len(m['elements'])))
    sign=1 if x>=0 else -1
    def face(p,L,H,lit=1,flip=False,detail=''):
        pitch=3.5 if detail in ('Setting','Amethyst') else PITCH
        W,V=max(1,round(L/pitch)),max(1,round(H/pitch))
        if detail=='Eye':W,V=6,2
        if detail in ('Breastplate','Inner plate'):W,V=int(L),int(H)
        return (tile(p,W,V,lit,detail,mat),flip)
    def proj(mid):
        inset=0 if n in ("Breastplate","Inner plate","Rib cage","Sternum","Abdomen","Skull","Bracer") else pad
        return (mid-x,y,max(2,w-inset*2),max(2,h-inset*2),a*sign)
    front=proj(442) if f is True else f or mat
    rear=proj(1594) if b is True else b(sign) if callable(b) else b or mat
    faces=dict(north=face(front,w,h,1.25,x<0 and f is not True,n),south=face(rear,w,h,1.21,b is True or callable(b),'Back '+n),
        east=face(side or mat,d,h,1.32),west=face(side or mat,d,h,1.32,True),
        up=face(mat,w,d,1.24),down=face(mat,w,d,.74))
    nodes[g].append(ident)
    m['elements'].append(dict(type='cube',uuid=ident,name=n,box_uv=False,origin=pos(x,y,z),rotation=[rx,ry*sign,a*sign],**{'from':pos(x-w/2,y+h/2,z-d/2),'to':pos(x+w/2,y-h/2,z+d/2)},faces=faces))
R=bone('Root',None,0,1334,0)
P=bone('Pelvis',R,0,823,0)
T=bone('Spine',P,0,800,0)
C=bone('Chest',T,0,684,0)
H=bone('Head',C,0,485,0)
K=bone('Crown',H,0,330,0)
box(H,'Skull',0,396,0,192,196,188,'void',b=True,side=(945,342,1118,394))
box(H,'Face',0,412,-95,154,100,4,'black',pad=0)
box(H,'Chin',0,466,-95,115,28,4,'black',pad=0)
box(K,'Circlet',0,308,0,205,46,204,'iron',b=True,side=(945,288,1121,326))
box(H,'Crown inset',0,285,0,170,15,165,'void',f=False)
box(K,'Diadem',0,295,-112,60,94,24,'crown',b=True)
box(K,'Finial',0,238,-111,32,28,20,'crown')
box(K,'Peak',0,217,-110,17,19,16,'crown')
box(K,'Brow guard',0,355,-110,36,32,18,'crown')
box(K,'Setting',0,306,-128,30,33,10,'void')
box(K,'Amethyst',0,305,-135,21,23,7,'gem',f=(431,292,453,316))
box(K,'Rear crest',0,300,109,57,78,18,'iron',f=False,b=True)
box(K,'Rear crystal',0,305,123,25,25,12,'gem',f=False,b=True)
box(T,'Abdomen',0,752,0,193,142,131,'dark',b=True)
box(C,'Rib cage',0,620,0,251,199,158,'void',b=True)
box(C,'Sternum',0,563,0,295,128,169,'dark',b=True)
box(C,'Core',0,650,-85,84,80,4,'gem',pad=0)
box(C,'Heart',0,650,-88,29,29,3,'light',pad=0)
box(C,'Mantle',0,466,15,232,76,165,'void',f=False,b=True)
box(C,'Gorget',0,514,-103,139,44,35,'void',b=True)
box(C,'Lip',0,495,-94,124,17,38,'dark')
box(P,'Girdle',0,818,0,230,59,158,'iron',b=True)
box(P,'Buckle',0,827,-94,87,82,30,'trim')
box(P,'Boss',0,827,-116,44,45,15,'trim')
box(P,'Rear plate',0,841,88,132,108,21,'iron',f=False,b=True)
L=bone('Tabard',P,0,846,-85)
for y,w,h in [(924,108,142),(1004,57,24),(1021,26,16)]:
    box(L,'Tasset',0,y,-91,w,h,15,'cloth')
for sign,suffix in [(1,'R'),(-1,'L')]:
    def q(g,n,x,*args,**kw):box(g,n,x*sign,*args,**kw)
    def joint(n,p,x,y,z=0):return bone(n+'_'+suffix,p,x*sign,y,z)
    q(H,'Eye',44,395,-99,48,16,5,'gem',f=(375,387,423,403))
    q(K,'Temple',85,305,-102,35,53,14,'crown')
    q(K,'Horn',95,258,-101,18,48,15,'crown')
    q(K,'Gold inlay',58,312,-105,17,9,7,'gold',f=False)
    for z in [-54,54]:
        q(K,'Prong',94,264,z,19,43,22,'void',f=False)
        q(K,'Tip',94,247,z,12,13,15,'trim',f=False)
    q(K,'Temple jewel',108,309,0,12,24,25,'gem',f=False)
    q(K,'Back horn',94,261,93,18,59,18,'crown',f=False,b=True)
    q(C,'Collar wing',90,497,-100,89,42,37,'void',26)
    q(C,'Collar point',117,451,0,30,79,194,'void',12,False,True)
    q(C,'Breastplate',114,561,-91,80,127,41,'iron')
    q(C,'Inner plate',68,574,-95,46,70,33,'iron')
    q(C,'Clavicle',42,558,-94,33,31,24,'iron')
    q(C,'Scapula',95,546,92,120,144,32,'iron',12,False,lambda s:(1594-101*s,540,108,118,-8*s))
    q(C,'Spinal guard',61,506,116,36,81,19,'trim',12,False,lambda s:(1594-65*s,508,28,60,-11*s))
    for i in range(2):
        y=657+i*49;x=100-i*10;g=C if not i else T
        q(g,'Rib',x,y,0,90-i*6,33,188-i*10,'iron',-12-i*5,True,lambda s,i=i:(1594-(92-11*i)*s,645+52*i,92,28,-15*s),side=(941,590,1041,610))
    q(P,'Hip cap',99,808,0,44,66,178,'iron',0,True,True)
    q(P,'Clasp',55,826,-90,20,58,23,'trim')
    leg=joint('Thigh',P,70,828)
    shin=joint('Shin',leg,91,1082)
    foot=joint('Foot',shin,101,1278)
    q(leg,'Thigh',82,963,0,105,250,120,'dark',5,True,True,side='dark')
    q(leg,'Fauld',128,878,0,57,108,149,'iron',9,True,True)
    q(leg,'Skirt edge',141,955,0,34,50,128,'iron',9,True,True)
    q(shin,'Greave',94,1186,0,130,212,132,'boot',2,True,True,(953,1150,1066,1268))
    q(shin,'Knee band',91,1113,0,136,66,142,'iron',2,True,True)
    q(shin,'Knee plate',105,1081,-80,84,91,29,'trim',2)
    q(shin,'Knee boss',111,1081,-104,49,54,23,'trim',2)
    q(shin,'Tongue',105,1154,-76,39,27,15,'trim')
    q(foot,'Sole',102,1307,-28,143,54,198,'boot',0,False,True,(940,1286,1129,1330))
    q(foot,'Toe',123,1312,-113,117,44,59,'boot',side=(1087,1291,1127,1327))
    q(foot,'Instep',109,1268,-81,130,32,65,'iron',0,(275,1248,392,1268),None,None,-34)
    arm=joint('UpperArm',C,199,521)
    shoulder=joint('Pauldron',arm,210,512)
    elbow=joint('Forearm',arm,246,744)
    hand=joint('Hand',elbow,279,938)
    q(arm,'Upper arm',224,637,0,102,239,115,'dark',10,True,True,(987,690,80,56,4))
    q(arm,'Elbow',235,725,0,88,75,103,'dark',10,True,True)
    q(shoulder,'Shell',220,510,0,129,133,162,'iron',10,True,True,(1002,492,124,104,4))
    q(shoulder,'Inner ridge',158,487,0,33,140,174,'trim',8,True,True)
    q(shoulder,'Corner',197,558,-81,68,56,20,'iron',10)
    q(shoulder,'Rim',270,578,0,87,29,179,'trim',10,True,True,(993,564,150,22,4))
    for i in range(2):
        q(arm,'Lame',248+i*10,613+i*34,0,66-i*19,35,143-i*13,'trim',10,True,True,(996,599,112,26,4))
    q(shoulder,'Spike base',276,512,0,38,40,49,'void',14,False)
    q(shoulder,'Outer spike',289,506,0,65,25,43,'trim',14,False)
    q(shoulder,'Barb',265,435,0,31,56,43,'trim',38,False)
    q(shoulder,'Stud',206,438,0,24,28,35,'trim',-11,False)
    q(elbow,'Bracer',250,843,0,136,178,131,'void',8,True,True,(1001,854,118,230,-8))
    q(elbow,'Elbow rim',239,763,0,137,46,149,'iron',8,True,True,(987,753,118,42,-7.5))
    q(elbow,'Cuff',264,925,0,150,44,158,'iron',8,True,True,(1021,940,140,36,-8))
    q(elbow,'Stud base',308,766,0,38,46,42,'trim',8,False)
    q(elbow,'Vambrace edge',308,885,0,40,110,165,'iron',8,True,True,(1012,902,140,106,-8))
    for i in range(3):
        q(elbow,'Spur',319+i*9,761+i*77,0,44-i*5,33-i*5,36,'trim',9,False)
    q(hand,'Palm',276,982,0,84,91,132,'dark',8,True,True,(1021,981,112,30,-7))
    thumb=joint('Thumb',hand,236,972,-38)
    q(thumb,'Thumb',219,990,-44,39,56,46,'dark',-29)
    q(thumb,'Thumb tip',204,1020,-44,34,52,42,'dark',-21)
    for i in range(4):
        z=-49.5+33*i
        finger=joint('Digit'+str(i+1),hand,282,1008,z)
        q(finger,'Knuckle',288,1019,z,63,42,31,'dark',8,True,True,'dark')
        q(finger,'Sigil',319,1024,z,5,16,22,'rune',8,False,side=(979+32.3*i,1032-5.4*i,15,19,-7))
        q(finger,'Joint',277,1051,z,39,52,30,'dark',-53,True,True,(992.5+30.5*i,1072-3.7*i,20,36,-7))
        q(finger,'Tip',237,1058,z,34,51,30,'dark',50,True,True,(979,1050,998,1082))
# Pack UV islands in height order.
x=y=row=0;uv={}
for k,im in sorted(tiles.items(),key=lambda t:-t[1].height):
    w,h=im.size
    if x+w>N:x=0;y+=row;row=0
    assert y+h<=N,(y,h)
    atlas.paste(im,(x,y));uv[k]=[x,y,x+w,y+h];x+=w+1;row=max(row,h+1)
for e in m['elements']:
    for face,(k,flip) in e['faces'].items():
        l,t,r,b=uv[k]
        e['faces'][face]=dict(texture=0,uv=[r,t,l,b] if flip else [l,t,r,b])
# --- Chorus Scythe -------------------------------------------------------
# A black chorus stalk forged into the king's own armour: bronze collars and
# plates, void-black blade, amethyst setting and cracks like the arm runes.
# Authored straight along Z through the curled right fist, then tilted by its
# bone. ScytheBlade pivots at the neck so it can grow or swing between phases.
GX,GY=17.21,21.57
SCYTHE_TILT=34
SCALE=.84
def rig(name,parent,origin,rx=0):
    bone(name,parent,0,0,0)
    m['groups'][-1].update(origin=origin,rotation=[rx,0,0])
    return name
SC=rig('ChorusScythe','Hand_R',[GX,GY,0],SCYTHE_TILT)
SB=rig('ScytheBlade',SC,[GX,round(GY+2*SCALE,4),-42*SCALE])
sx,sy,srow=0,y+row+1,0
sheet={}
GLOW=np.array([[74,24,112],[126,40,178],[186,66,232],[236,128,255]],'uint8')
def skin(mat,w,h,light,vein=None):
    """Body-sheet swatch at body texel density, optionally cracked with violet."""
    global sx,sy,srow
    key=(mat,w,h,light,vein)
    if key in sheet:return sheet[key]
    if mat=='edge':
        px=np.repeat(GLOW[np.linspace(1,3,h).round().astype(int)][:,None],w,1)
    elif mat=='gem':
        px=np.full((h,w,3),GLOW[1]);px[:-1,:-1]=GLOW[2]
        px[:max(1,h//2),:max(1,w//2)]=GLOW[3];px[0,0]=[255,205,255]
    else:
        px=np.array(tiles[tile(mat,w,h,light,'Scythe',mat)]).copy()
        if mat=='void' and min(w,h)>4:
            # Drop the swatch's bronze rim so blade segments read as one piece.
            px=np.pad(px[2:-2,2:-2],((2,2),(2,2),(0,0)),mode='reflect' if min(w,h)>6 else 'edge')
            warm=px[:,:,0].astype(int)>px[:,:,2];px[warm]=[22,18,30]
    if vein is not None:
        # The crack enters and leaves at mid height, so segments join up.
        r=np.random.default_rng(vein);v=h//2;fork=w//2
        for i in range(w):
            if 0<i<w-2:v=int(np.clip(v+r.integers(-1,2),1,h-2))
            elif i>=w-2:v+=int(np.sign(h//2-v))
            px[v,i]=GLOW[3 if i==fork else 2]
            if i%3==1:px[min(h-1,v+1),i]=GLOW[1]
        d=1 if vein%2 else -1
        for n in range(1,max(2,h//3)):
            q0,q1=h//2+d*n,min(w-1,fork+n)
            if 0<=q0<h:px[q0,q1]=GLOW[2 if n<3 else 1]
    if sx+w>N:sx=0;sy+=srow+1;srow=0
    assert sy+h<=N,'scythe atlas full'
    atlas.paste(Image.fromarray(px),(sx,sy))
    sheet[key]=[sx,sy,sx+w,sy+h]
    sx+=w+1;srow=max(srow,h)
    return sheet[key]
def part(g,name,mat,c,size,rx=0,rz=0,vein=None):
    """Cube centred on c=(x offset, y offset, z) from the grip, pre-scale."""
    ident=uid('scythe'+str(len(m['elements'])))
    size=[s*SCALE for s in size]
    c=(GX+c[0]*SCALE,GY+c[1]*SCALE,c[2]*SCALE)
    X,Y,Z=[max(1,round(s*2.26)) for s in size]
    f=lambda w,h,l,v=None:dict(texture=0,uv=list(skin(mat,w,h,l,v)))
    faces=dict(north=f(X,Y,1.23),south=f(X,Y,1.21),east=f(Z,Y,1.32,vein),west=f(Z,Y,1.32,vein),
               up=f(X,Z,1.24),down=f(X,Z,.74))
    if vein is not None:
        l,t,r,b=faces['west']['uv'];faces['west']['uv']=[r,t,l,b]
    nodes[g].append(ident)
    m['elements'].append(dict(type='cube',uuid=ident,name=name,box_uv=False,origin=[round(i,4) for i in c],
        rotation=[round(rx,3),0,rz],**{'from':[round(i-s/2,4) for i,s in zip(c,size)],
        'to':[round(i+s/2,4) for i,s in zip(c,size)]},faces=faces))
# Crooked black stalk; straight through the fist.
path=[(27,-1),(19,.7),(9,0),(-9,0),(-19,1),(-28,-.4),(-36,2.6),(-43,2.2)]
for i,((z0,y0),(z1,y1)) in enumerate(zip(path,path[1:])):
    L=math.hypot(z1-z0,y1-y0);t=[3.2,3,3,3.1,3.3,3.5,3.8][i]
    part(SC,'Chorus stalk','dark',(0,(y0+y1)/2,(z0+z1)/2),(t,t,L+.6),
         math.degrees(math.atan2(y1-y0,z0-z1)),vein={1:3,4:8}.get(i))
# Bronze collars at every joint, alternating broad bands and thin rims.
for i,(z,yy) in enumerate(path[1:-1]):
    broad=i in (0,3,4)
    part(SC,'Collar','iron' if broad else 'trim',(0,yy,z),(4.7,4.7,3.4) if broad else (4.2,4.2,1.8),[-10,0,0,14,-12,16][i])
    if broad:part(SC,'Collar rim','trim',(0,yy,z-2.2),(4.2,4.2,1.4),[-10,0,0,14,-12,16][i])
for z,yy,d in [(-19,1,1),(-28,-.4,-1),(19,.7,-1)]:
    part(SC,'Collar stud','trim',(0,yy+d*2.9,z),(1.9,2,1.9),12*d)
# Spiked pommel.
part(SC,'Pommel','iron',(0,-1.3,28.5),(5,5,4.6),-14)
part(SC,'Pommel gem','gem',(0,-1.3,28.5),(5.7,2.3,2.3),31)
part(SC,'Pommel spike','trim',(0,-2.3,32.2),(2.2,2.2,4),-14)
def arc(a):
    a=math.radians(a);return -(21+25*math.cos(a)),5-38*math.sin(a)
# Layered head socket in the style of the pauldrons.
part(SB,'Socket','iron',(0,3.4,-43.2),(7,9.6,9),20)
part(SB,'Socket rim','trim',(0,-.6,-41.8),(7.8,2.8,9.8),20)
part(SB,'Socket cap','trim',(0,8,-44.6),(6,2.6,8),20)
part(SB,'Setting','crown',(0,3.9,-43.3),(8.2,5,5),65)
part(SB,'Amethyst','gem',(0,3.9,-43.3),(9,2.9,2.9),65)
# Hooked counter-spike balancing the blade.
part(SB,'Counter spike','iron',(0,5.6,-37),(4,4.4,5),-16)
part(SB,'Counter spike','trim',(0,7.1,-32.9),(2.8,3,5),-26)
part(SB,'Counter spike','trim',(0,9.2,-29.8),(1.6,1.7,3.6),-44)
# Crescent: black cracked body, plated spine on the upper half, slim edge.
# Thickness tapers so overlaps are never coplanar.
K=11;A0,A1=4,101
for i in range(K):
    a=A0+(A1-A0)*i/K;b=A0+(A1-A0)*(i+1)/K
    (z0,y0),(z1,y1)=arc(a),arc(b)
    L=math.hypot(z1-z0,y1-y0);tz,ty=(z1-z0)/L,(y1-y0)/L
    # Outward normal, away from the crescent's centre.
    nz,ny=ty,-tz
    if nz*(z0+21)+ny*(y0-5)<0:nz,ny=-nz,-ny
    rx=math.degrees(math.atan2(nz,ny))
    s=i/(K-1);w=11.4*(1-s)**.78+1.3;th=4.6-2.9*s
    cz,cy=(z0+z1)/2,(y0+y1)/2
    def layer(n,mat,lo,hi,x,extra,tip=0,vein=None):
        o=(lo+hi)/2*w
        part(SB,n,mat,(0,cy+ny*o,cz+nz*o),(x,(hi-lo)*w,L+extra),rx+tip,vein=vein)
    layer('Blade body','void',-.42,.3,th*.62,1.4,vein=i+20 if i<K-2 else None)
    layer('Blade edge','edge',-.58,-.42,th*.34,.4)
    if i<7:
        # Overlapping armour plates, each lifting slightly at its lower end.
        layer('Spine plate','iron' if i%2==0 else 'trim',.2,.56,th*1.08,1.4,5)
    else:layer('Blade spine','dark',.24,.5,th*.95,1 if i<K-2 else .4)
    if i in (1,3,5):
        o=.56*w+1.2
        part(SB,'Spur','trim',(0,cy+ny*o,cz+nz*o),(th*.62,3.8-1.6*s,2.8-.9*s),rx+16)
for i in (1,3,5):
    # Gold inlay on alternate plates, as on the crown and shoulders.
    a=A0+(A1-A0)*(i+.5)/K;z,yy=arc(a);s=i/(K-1);w=11.4*(1-s)**.78+1.3
    nz,ny=(z+21),(yy-5)*25*25/38/38;q0=math.hypot(nz,ny);nz/=q0;ny/=q0
    part(SB,'Gold inlay','gold',(0,yy+ny*.38*w,z+nz*.38*w),((4.6-2.9*s)*1.08+.5,1,2.6),math.degrees(math.atan2(nz,ny)))
m['visible_box']=[9,7,2.5]
tex=root/'textures/mutant_enderman.png'
atlas.save(tex)
m['textures']=[dict(name=tex.name,path=tex.as_posix(),relative_path='textures/'+tex.name,uuid=uid('atlas'),id='0',width=N,height=N,uv_width=N,uv_height=N,source='data:image/png;base64,'+base64.b64encode(tex.read_bytes()).decode())]
(root/'Mutant Enderman.bbmodel').write_text(json.dumps(m,separators=(',',':')))
print(len(m['elements']),len(m['groups']),y+row)

