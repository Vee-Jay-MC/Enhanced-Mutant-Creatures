"""Full body melee. Every blow coils, accelerates into contact, overshoots, then sticks.

Contact lands at full speed: the extreme of each swing comes just after it, never on it.
"""
import numpy as np

# Seconds from clip start, before any playback speed adjustment.
IMPACTS = dict(punch_left=.5, punch_heavy=.8, backhand=.5, uppercut=.65,
               cannon_bash=.55, shoulder_bash=.45, stomp_left=.65,
               stomp_right=.65, ground_slam=1.05)

EASE = {'io': lambda u: u*u*(3-2*u), 'in': lambda u: u**2.4, 'out': lambda u: 1-(1-u)**2.6, 'lin': lambda u: u}
# The hips start a swing and the arm trails it.
LEAD = dict(z=.045, drop=.03, yaw=.03, lean=.025, x=.04)

def track(points, base):
    """Keys are (time, pose[, ease into it]). Missing controls fall back to the combat stance."""
    times = np.array([k[0] for k in points], float)
    values = np.array([list((base|k[1]).values()) for k in points], float)
    eases = [EASE[k[2] if len(k)>2 else 'io'] for k in points]
    lead = np.array([LEAD.get(k,0) for k in base])
    def at(t):
        i = min(len(times)-1,max(1,int(np.searchsorted(times,t,'left'))))
        u = np.clip((t-times[i-1])/(times[i]-times[i-1]),0,1)
        return values[i-1]+(values[i]-values[i-1])*eases[i](u)
    def curve(t):
        end = times[-1]
        fade = min(1,8*t/end,8*(end-t)/end)
        return np.array([at(min(end,t+k*fade))[i] if k else v for i,(k,v) in enumerate(zip(lead,at(t)))])
    return curve

# Aim a limb by eye: upper arm elevation from straight down, then elbow bend.
def arm_l(lean, raise_, bend):
    l = raise_+lean+12
    return dict(l=l, el=bend-46-.25*max(0,l))
def arm_r(lean, raise_, bend):
    r = raise_+lean+12
    return dict(r=r, er=bend-46-.25*max(0,r))

def melee(clip, start, grounded):
    guard = dict(drop=3,lean=9,yaw=-3,nod=-2,r=22,l=16,er=3,el=4,flare=6,z=1)
    fist = dict(mount=100)
    def pose(lean=0, L=None, R=None, **k):
        out = dict(lean=lean, **k)
        out |= arm_l(lean,*L) if L else {}
        out |= arm_r(lean,*R) if R else {}
        return out
    def attack(name, length, *keys, **kw):
        clip(name,length,start,guard,keys,floor=grounded,**kw)

    attack('punch_left',1.05,
        (.24,pose(-2,(-52,118),(38,75),yaw=40,z=-7,x=-3,drop=7,flare=10,nod=-4,back=2,**fist),'out'),
        (.36,pose(-4,(-58,124),(40,78),yaw=45,z=-8,x=-3,drop=8,flare=11,nod=-5,back=2,**fist),'lin'),
        (.50,pose(24,(74,14),(-18,70),yaw=-32,yl=38,z=13,x=2,drop=7,flare=6,back=-9,lp=-24,**fist),'in'),
        (.56,pose(31,(80,4),(-30,78),yaw=-46,yl=44,z=17,x=2,drop=8,flare=3,side=4,back=-9,lp=-34,**fist),'out'),
        (.68,pose(29,(77,8),(-27,76),yaw=-43,yl=41,z=16,x=2,drop=8,flare=4,side=3,back=-9,lp=-32,**fist),'lin'),
        (.86,pose(15,(35,70),(12,60),yaw=-14,z=7,drop=6,flare=8,back=-5,lp=-8,mount=45)))
    attack('punch_heavy',1.5,
        (.36,pose(-12,(-72,92),(52,60),yaw=54,z=-11,x=-4,drop=9,al=24,flare=13,nod=-4,side=-7,lift=12,back=-3,tilt=14,**fist),'out'),
        (.62,pose(-16,(-82,98),(56,62),yaw=62,z=-13,x=-4,drop=10,al=28,flare=15,nod=-6,side=-9,lift=15,back=-5,tilt=18,**fist),'lin'),
        (.80,pose(32,(76,12),(-32,82),yaw=-38,yl=53,z=19,x=3,drop=10,flare=5,back=-17,lp=-36,**fist),'in'),
        (.88,pose(42,(74,2),(-48,70),yaw=-60,yl=44,z=24,x=4,drop=12,flare=0,side=8,back=-17,lp=-48,nod=6,**fist),'out'),
        (1.04,pose(40,(72,5),(-45,69),yaw=-57,yl=42,z=23,x=4,drop=12,flare=1,side=7,back=-17,lp=-46,nod=5,**fist),'lin'),
        (1.27,pose(20,(30,70),(5,60),yaw=-20,z=11,drop=9,flare=10,back=-10,lp=-14,mount=45)))
    attack('backhand',1.1,
        (.23,pose(16,(62,98),(-15,60),yaw=-46,yl=-30,z=-3,x=3,drop=8,flare=2,nod=-3,side=6,**fist),'out'),
        (.35,pose(18,(66,106),(-20,62),yaw=-52,yl=-36,z=-4,x=3,drop=9,flare=2,nod=-4,side=8,**fist),'lin'),
        (.50,pose(10,(82,14),(18,60),yaw=-22,yl=-32,z=10,drop=6,flare=8,side=-3,lz=9,tilt=-14,**fist),'in'),
        (.60,pose(-4,(86,4),(40,50),yaw=62,yl=40,z=13,x=-3,drop=7,flare=22,side=-10,lz=9,tilt=-30,**fist),'out'),
        (.74,pose(-2,(82,8),(38,52),yaw=58,yl=37,z=12,x=-3,drop=7,flare=20,side=-9,lz=9,tilt=-28,**fist),'lin'),
        (.92,pose(8,(36,60),(20,60),yaw=18,yl=10,z=6,drop=5,flare=10,lz=4,mount=45)))
    attack('uppercut',1.3,
        (.32,pose(34,(-38,46),(35,70),yaw=34,z=-4,x=-4,drop=15,flare=10,nod=10,side=-8,**fist),'out'),
        (.48,pose(38,(-50,42),(38,72),yaw=40,z=-5,x=-4,drop=17,flare=11,nod=12,side=-9,**fist),'lin'),
        (.65,pose(-2,(66,72),(-10,60),yaw=-18,yl=6,z=11,drop=3,flare=4,lp=-20,back=-6,**fist),'in'),
        (.76,pose(-30,(158,22),(-55,60),yaw=-44,yl=4,z=12,x=2,drop=-10,flare=2,nod=-6,side=8,lift=8,back=-6,tilt=-30,lh=13,lp=-42,**fist),'out'),
        (.90,pose(-27,(152,28),(-48,60),yaw=-41,yl=4,z=12,x=2,drop=-7,flare=4,nod=-5,side=7,lift=5,back=-6,tilt=-24,lh=9,lp=-36,**fist),'lin'),
        (1.06,pose(16,(62,66),(10,60),yaw=-14,z=8,drop=10,flare=13,back=-5,mount=50),'in'))
    attack('cannon_bash',1.15,
        (.28,pose(-18,(35,60),(138,72),yaw=-40,z=-9,x=4,drop=5,ar=16,flare=12,nod=6,side=8,lh=10,lz=4,lp=12),'out'),
        (.40,pose(-22,(38,62),(148,80),yaw=-46,z=-11,x=4,drop=5,ar=18,flare=13,nod=8,side=10,lh=13,lz=5,lp=16),'lin'),
        (.55,pose(28,(-25,60),(66,10),yaw=17,yr=-25,z=16,x=-2,drop=9,flare=5,lz=14,tilt=-26),'in'),
        (.63,pose(44,(-45,60),(38,2),yaw=50,yr=4,z=20,x=-3,drop=13,flare=2,side=-8,lz=14,tilt=-42,nod=8),'out'),
        (.76,pose(42,(-42,60),(41,5),yaw=47,yr=4,z=19,x=-3,drop=13,flare=3,side=-7,lz=14,tilt=-40,nod=7),'lin'),
        (.95,pose(20,(5,60),(18,45),yaw=15,z=9,drop=8,flare=9,lz=7)))
    attack('shoulder_bash',.95,
        (.20,pose(12,(-20,70),(-8,58),yaw=-34,z=-10,x=5,drop=12,flare=9,nod=-4,side=8),'out'),
        (.31,pose(14,(-28,72),(-12,62),yaw=-40,z=-12,x=6,drop=14,flare=9,nod=-5,side=10),'lin'),
        (.45,pose(30,(-30,55),(0,62),yaw=46,z=20,x=-3,drop=10,flare=14,side=-8,back=-17,lp=-34),'in'),
        (.52,pose(38,(-52,50),(4,66),yaw=60,z=25,x=-4,drop=11,flare=17,side=-14,back=-17,lp=-46,nod=6),'out'),
        (.64,pose(36,(-48,52),(3,65),yaw=57,z=24,x=-4,drop=11,flare=16,side=-12,back=-17,lp=-44,nod=5),'lin'),
        (.79,pose(16,(0,60),(15,70),yaw=16,z=11,drop=8,flare=10,back=-9,lp=-10)))
    for foot,d in [('left',1),('right',-1)]:
        def raised(h,z,p):
            return dict(lh=h,lz=z,lp=p) if d>0 else dict(lift=h,back=-z,tilt=p)
        attack('stomp_'+foot,1.2,
            (.26,pose(-14,(40,60),(40,60),yaw=14*d,x=6*d,drop=1,flare=26,nod=-10,side=-8*d,z=-4,**raised(24,8,16)),'out'),
            (.50,pose(-19,(52,66),(52,66),yaw=17*d,x=7*d,drop=0,flare=32,nod=-14,side=-10*d,z=-6,**raised(29,10,22)),'lin'),
            (.65,pose(22,(-12,25),(-12,25),yaw=-14*d,x=-2*d,drop=9,flare=18,nod=-14,z=9,**raised(0,11,0)),'in'),
            (.72,pose(32,(-34,20),(-34,20),yaw=-20*d,x=-4*d,drop=14,flare=26,nod=-18,side=6*d,z=11,**raised(0,11,0)),'out'),
            (.84,pose(30,(-30,24),(-30,24),yaw=-18*d,x=-4*d,drop=13,flare=24,nod=-17,side=5*d,z=11,**raised(0,11,0)),'lin'),
            (1.02,pose(12,(8,50),(8,50),yaw=-6*d,drop=6,flare=11,z=5,**raised(0,5,0))))
    # Both arms go over the head and the whole machine leaves the ground behind them.
    attack('ground_slam',1.8,
        (.30,pose(34,(-45,30),(-45,30),yaw=4,z=-3,drop=16,flare=14,nod=12,**fist),'out'),
        (.62,pose(-24,(150,48),(150,48),yaw=4,z=-2,drop=-17,flare=4,nod=8,lift=17,back=5,tilt=-26,lh=20,lz=-7,lp=-34,**fist),'out'),
        (.86,pose(-30,(162,56),(162,56),yaw=4,z=-2,drop=-20,flare=4,nod=10,lift=21,back=7,tilt=-32,lh=24,lz=-10,lp=-40,**fist),'lin'),
        (1.05,pose(46,(17,16),(28,16),yaw=0,z=9,drop=14,flare=8,nod=-14,back=-6,lz=4,yl=-8,yr=8,**fist),'in'),
        (1.12,pose(52,(13,16),(24,16),yaw=0,z=10,drop=17,flare=14,nod=-20,back=-6,lz=4,yl=-8,yr=8,**fist),'out'),
        (1.30,pose(50,(14,16),(25,16),yaw=0,z=10,drop=16,flare=12,nod=-18,back=-6,lz=4,yl=-8,yr=8,**fist),'lin'),
        (1.56,pose(22,(20,55),(20,55),yaw=0,z=6,drop=9,flare=10,nod=-8,back=-3,lz=2,mount=45)))
    clip('melee_recover',.4,guard,start,[(.18,dict(drop=1.7,lean=5,yaw=-6,nod=2,r=17,l=9,flare=3))])
