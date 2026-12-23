"""Armor panels lifted cell by cell from the reference sheets.

Each panel is a quad in a sheet plus its native pixel grid, so a texture cell
holds the reference's own colour. Hidden faces reuse the matching panel.
"""
from pathlib import Path
import math, zlib
import numpy as np
from PIL import Image
root=Path(__file__).resolve().parents[1]
refs=[np.asarray(Image.open(root.parents[1]/f'reference/mutant_enderman/me_0{i}.png').convert('RGB'),float) for i in (1,2,3)]
def quad(i,tl,tr,br,bl,W,H):
    tl,tr,br,bl=[np.array(p,float) for p in (tl,tr,br,bl)]
    out=np.zeros((H,W,3))
    for r in range(H):
        for c in range(W):
            px=[]
            for ou in (.35,.5,.65):
                for ov in (.35,.5,.65):
                    u,v=(c+ou)/W,(r+ov)/H
                    p=(1-v)*((1-u)*tl+u*tr)+v*((1-u)*bl+u*br)
                    px.append(refs[i][min(1151,int(p[1])),min(863,int(p[0]))])
            out[r,c]=np.median(px,axis=0)
    return out
def rect(i,x,y,X,Y,W,H):return quad(i,(x,y),(X,y),(X,Y),(x,Y),W,H)
def hexes(s):return np.array([[list(bytes.fromhex(c)) for c in row.split()] for row in s.strip().split('/')],float)
S={}
S['helm_front']=rect(0,352,104,511,137,15,3)
S['helm_front'][:,6:9]=S['helm_front'][:,3:6]
S['brow']=rect(0,351,138,512,148,15,1)
S['nasal']=rect(0,415,95,449,170,3,7)
S['cheek']=rect(0,351,186,383,222,3,3)
S['stem']=rect(0,353,150,363,186,1,4)
S['helm_back']=rect(1,359,100,505,232,14,13)
S['helm_back'][:6,5:9]=S['helm_back'][:6,1:5]
S['eye']=rect(0,364,167,415,181,5,2)
S['maw']=rect(0,383,207,481,302,19,18)
S['gum']=rect(0,365,222,383,300,4,14)
S['jaw']=rect(0,365,302,499,338,13,4)
S['pauldron']=quad(0,(317,280),(365,336),(307,389),(260,334),7,8)
S['lame2']=quad(0,(262,341),(303,390),(277,417),(233,370),6,4)
S['lame3']=quad(0,(239,379),(264,410),(235,438),(208,412),4,4)
S['cuff']=quad(0,(199,438),(237,473),(206,504),(169,472),5,5)
S['cuff_low']=quad(0,(263,546),(308,559),(293,603),(249,590),5,5)
S['bracer_up']=quad(0,(125,560),(174,589),(158,630),(105,600),7,5)
S['bracer_low']=quad(0,(89,629),(144,661),(132,687),(81,659),7,4)
S['band']=quad(0,(139,524),(195,559),(181,590),(125,555),7,3)
S['vamp']=quad(0,(292,450),(316,459),(293,528),(268,519),3,7)
S['finger']=quad(2,(21,609),(60,605),(59,637),(20,640),3,3)
S['finger_up']=quad(2,(24,580),(62,577),(59,597),(21,599),3,2)
S['thumb']=quad(0,(112,717),(131,701),(155,722),(133,737),3,3)
S['tasset1']=quad(0,(359,608),(394,609),(385,687),(348,684),4,8)
S['tasset2']=quad(0,(348,688),(385,690),(381,726),(345,722),4,4)
S['strap']=rect(1,350,803,405,825,5,2)
S['knee']=quad(0,(333,775),(395,777),(394,854),(334,853),6,8)
S['greave']=quad(0,(333,957),(401,959),(401,1023),(333,1020),7,7)
S['ankle']=rect(1,328,1063,404,1087,7,2)
S['leg_band']=quad(0,(330,926),(402,928),(402,958),(330,956),7,3)
S['toe']=quad(0,(321,1096),(390,1099),(389,1133),(321,1129),7,4)
S['toe_top']=quad(0,(333,1082),(400,1085),(390,1098),(321,1095),7,1)
S['instep']=quad(0,(330,1070),(400,1074),(397,1083),(328,1079),7,1)
S['heel']=rect(1,330,1090,404,1138,7,4)
S['fauld_edge']=quad(0,(361,527),(372,527),(349,626),(339,624),1,9)
S['horn']=quad(1,(280,60),(314,68),(301,138),(266,123),4,7)
S['horn_base']=quad(1,(316,105),(350,116),(333,155),(303,138),4,4)
S['horn_tip']=quad(1,(303,28),(324,36),(313,66),(290,60),3,4)
S['shin']=rect(0,346,860,396,922,5,7)
S['nape']=rect(1,384,236,484,288,10,5)
# Hand plate: concentric squares, read from the foreshortened sheet-three plate.
p=quad(2,(32,502),(134,477),(141,535),(33,561),9,7)
S['plate']=p[[0,1,2,3,3,3,4,5,6]].copy()
for r in (3,5):S['plate'][r,4]=p[3,3]
# One clean tone per ring, with slight wear kept from the sheet.
ring=np.maximum(abs(np.arange(9)-4)[:,None],abs(np.arange(9)-4)[None])
tones=hexes('7d463d/42201b/8a645f/582c25/6f5c5c')[0:5,0]
wear=S['plate'].mean(axis=2);wear-=wear.mean()
for k in range(5):
    q=ring==k
    S['plate'][q]=tones[k]+((wear[q]-np.median(wear[q]))*.2)[:,None]
# Rivets sit on whole texels: bright head, shadow directly beneath.
for n in ('band','leg_band'):
    b=S[n];base=np.median(b.reshape(-1,3),axis=0)
    b[:]=base+(b-base)*.45
    b[0]=base*1.17;b[2]=base*.86
    for c in (1,5):b[1,c]=[143,127,129];b[2,c]=base*.62
# Bare arm shows through the harness opening in the sheet.
q=S['vamp'].mean(axis=2)<42
S['vamp'][q]=S['vamp'][:,[1,0,1]][q]
S['bracer']=np.vstack([S['bracer_up'][2:5],S['bracer_up'],S['bracer_up'][:2],S['bracer_low']])
S['shaft']=np.vstack([S['greave'][5:],S['greave'][:7],S['greave'][:3],S['ankle']])
S['stone']=np.vstack([S['bracer_up'][1:],S['greave'][1:,::-1]])
S['rim']=S['horn']
def fit(a,W,H,frame=1):
    """Resize by repeating the interior, keeping borders and motifs intact."""
    def idx(n,N):
        if N==n:return np.arange(n)
        if N<n:
            return np.r_[np.arange((N+1)//2),np.arange(n-N//2,n)]
        f=min(frame,(n-1)//2);inner=np.arange(f,n-f)
        cyc=np.r_[inner,inner[::-1]]
        return np.r_[np.arange(f),np.resize(cyc,N-2*f),np.arange(n-f,n)]
    return a[idx(a.shape[0],H)][:,idx(a.shape[1],W)]
def fill(a,W,H,seed):
    """Crop a larger mirrored field from a plain material patch."""
    t=np.vstack([np.hstack([a,a[:,::-1]]),np.hstack([a[::-1],a[::-1,::-1]])])
    r=np.random.default_rng(seed);y,x=r.integers(0,t.shape[0]),r.integers(0,t.shape[1])
    return t[(np.arange(H)+y)%t.shape[0]][:,(np.arange(W)+x)%t.shape[1]]
def cells(v,s=10.5):return max(1,round(v/s))
def seed(*k):return zlib.crc32(repr(k).encode())
FRONT={'Belt','Buckle','Inset','Apron','Hem','Cuirass','Plackart','Abdominal plate','Binding torso','Collar',
       'Pectoral','Upper flange','Lower flange','Side plate','Apron piping'}
FULL={'Brow':'brow','Nasal':'nasal','Cheek plate':'cheek','Pauldron 0':'pauldron','Pauldron 1':'lame2','Pauldron 2':'lame3',
      'Bracer':'bracer','Bracer band':'band','Greave':'shaft','Greave band':'leg_band','Poleyn':'knee','Hand guard':'plate',
      'Horn base':'horn_base','Horn bend':'horn_base','Horn shaft':'horn','Horn point':'horn_tip','Heel':'heel','Toe cap':'toe',
      'Instep':'instep','Vamplate':'vamp','Thumb ring':'thumb','Strap':'strap','Knee strap':'strap','Harness':'strap'}
def panel(n,mat,face,x,y,w,h,ew,eh):
    """Art for a face of extent ew x eh, as seen from outside on the +x side."""
    W,H=cells(ew),cells(eh)
    flat=face in ('up','down')
    k=1.
    if n in FRONT and face in ('north','south'):
        X=432-x if face=='north' else 432+x
        return rect(0,X-w/2,y-h/2,X+w/2,y+h/2,max(2,round(w/5.3)),max(2,round(h/5.1)))
    if n in FRONT and not flat:
        if n=='Apron':return fit(S['fauld_edge'],W,H)
        if mat=='rim' or n=='Buckle':return fit(S['band'][:1],W,H)
        return fit(rect(0,346+5,398,346+75,448,7,5),W,H,0)
    if n=='Cuff':return S['cuff' if y<520 else 'cuff_low']
    if n=='Finger ring':return S['finger']
    if n=='Finger cuff':return S['finger_up']
    if n=='Debris whorl':return S['plate'][1:8,1:8] if face=='north' else S['rim'][:1,:1]
    if n=='Kneecap':return S['knee'][1:7,1:5] if face in ('north','south') else S['knee'][3:4,1:2]
    if n=='Toe cap' and face=='up':return fit(S['toe_top'],W,2)
    if n=='Tasset':return fit(S['tasset1' if y<680 else 'tasset2'],W,H)
    if n=='Fauld inset':return S['knee'][1:7,1:5]
    if n=='Fauld':
        return fit(S['fauld_edge'],1,H) if not (face in ('east','west')) else fit(S['knee'],W,H)
    if n=='Helm':
        if face=='north':return S['helm_front']
        if face=='south':return S['helm_back'][:4]
        if flat:return fit(S['helm_back'][[0,1,2,3,3,2,1,0]],W,H,0)*(1 if face=='up' else .6)
        return fit(S['helm_back'][:4],W,4,0)
    if n=='Brow' and face=='south':return S['helm_back'][3:4]
    if n=='Nape' and face=='south':return S['helm_back'][4:12]
    if n=='Nape trim' and not flat:return fit(S['helm_back'][12:13],W,1)
    if n in ('Temple','Helmet skirt','Nape'):
        if face=='north':return S['stem'] if n=='Temple' else fit(S['stem'],1,H)*.55
        if not flat:
            a=fit(S['helm_back'][7:12,:],W,H,0).copy()
            if n!='Nape':
                a[:,-1]=fit(S['stem'],1,H)[:,0]*(.95 if n=='Temple' else .8)
            grey=fit(S['helm_back'][12:13],W,1)[0]*.85
            if n=='Temple' and face=='east':a[-1,-4:]=grey[-4:];a[-2,-2:]=grey[-2:]
            if n=='Helmet skirt' and face=='east':
                # Grey border steps around the dark cheek opening.
                a[-1]=grey;a[:,-4]=grey[-4];a[0,-4:]=grey[-4:]
                a[1:,-3:]=S['shin'][:H-1,:3]
                a[1,-1]=grey[-1]
            return a
    if n=='Skirt edge':return fit(S['stem'],W,H)*.6
    if n=='Mandible':
        if not flat:return S['jaw'] if face=='north' else fit(S['jaw'][2:],W,H,0)
    if n in ('Jaw hinge','Jaw rail','Chin guard'):
        return fill(S['jaw'][2:],W,H,seed(n,face)) if n!='Chin guard' else S['jaw'][1:3,:2]
    if n=='Digit':return S['shin'][:min(H,7),:W]
    if n=='Mouth lining' and face in ('north','east'):return S['gum']
    if n=='Hand guard' and face!='north':return fill(S['rim'],W,H,seed(n,face))*(.6 if face=='down' else 1)
    if n=='Boot':return fill(S['greave'],W,H,seed(n,face))
    if n=='Sole':return S['toe'][3:4]*.85
    if n in FULL and not flat:
        a=S[FULL[n]]
        if n in ('Nasal','Cheek plate') and face in ('east','west'):return fit(a,W,H)
        return a
    if n=='Edging' and face in ('east','west'):return fit(S['pauldron'],W,H)
    if n in ('Rolled edge','Edging','Binding','Tasset trim') or mat=='rim':
        k=.55 if face=='down' else 1
        if n=='Edging' and not flat:return fit(S['tasset1'][:,-1:],W,H)*k
        if not flat and H<=2:
            return fit(S['tasset1'][-1:] if n=='Tasset trim' else S['pauldron'][-1:],W,H)*k
        return fill(S['rim'],W,H,seed(n,face,round(y)))*k
    if mat=='iron':return fill(S['stone'],W,H,seed(n,face,round(y)))*(.65 if face=='down' else 1)
    if mat in ('skin','black'):return fill(S['shin'],W,H,seed(n,face,round(y)))*(.8 if mat=='black' else 1)
    return None
