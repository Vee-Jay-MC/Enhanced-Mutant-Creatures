"""Combat, abilities and shutdown. Local model axes. Each sequence uses seconds."""
from math import sin, cos, pi
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.spatial.transform import Rotation
from melee import melee, track, arm_l, arm_r

# Contact times for the future gameplay controllers, in local clip time.
HITS = dict(saw_slash_horizontal=.55, saw_slash_reverse=.45, saw_slash_vertical=.85,
            saw_thrust=.50, rampage_impact=.10, crusher_impact=.15, grab_close=.15,
            grab_crush=.4, grab_throw=.4, grab_slam=.5, overload_release=.15)
SHOTS = dict(cannon_fire=(.1,),cannon_burst=(.1,.55,1.),cannon_charged_fire=(.1,),
             turret_fire=(0,),turret_burst=(0,.2,.4),barrage_fire_loop=(.1,.9))

# Two-handed cannon hold, solved by brace.py: barrel level and dead ahead, left palm under the
# housing. Both shoulders stay square, so pitching the pair together moves gun and hand as one.
AIM = dict(UpperArm_R=(80.5, 10.25, -3.17),
           Forearm_R=(-3.43, 8.81, -15.24),
           UpperArm_L=(73.37, -9.73, 6.43),
           Forearm_L=(-30.88, 9.67, 45.67),
           Hand_L=(-20.87, 36.02, -25.17))

KNEEL = dict(drop=12.3,back=15,lift=6,tilt=-67,lz=11,lean=9,yaw=-32,nod=3,look=6,side=3,x=1,aim=1,grip=.55,flare=0)

def combat(add,body,legs,rest,matrix,hand,shutters,gait,heights):
    # Blank fields inherit the combat stance. Curves interpolate the controls
    # before solving the legs, so world foot targets stay fixed during blends.
    base=dict(drop=2,x=0,lean=6,yaw=-5,nod=1,look=0,r=18,l=10,bend=13,flare=4,
              z=0,er=0,el=0,yr=0,yl=0,roll=0,mount=0,grip=0,heat=0,
              lift=0,back=0,tilt=0,turn=0,head=0,shim=0,
              # left foot, spine roll, arm spread, saw extension
              lz=0,lh=0,lp=0,side=0,ar=0,al=0,ext=0,
              # blend into the two-handed cannon hold, and its elevation
              aim=0,elev=0)
    ready={}
    def solve(v):
        v=dict(v)
        # Sink rather than overreach when the hips lunge past a planted foot.
        for h,z,x in [(v['lift'],-v['back'],8.5),(v['lh'],v['lz'],-8.5)]:
            reach=np.hypot(v['z']-z,v['x'])
            v['drop']=max(v['drop'],31.7-h-np.sqrt(max(1,32.6**2-reach**2)))
        p=body(*(v[k] for k in list(base)[:10]))
        p['Spine']=np.array(p['Spine'])+[0,0,v['side']]
        p['UpperArm_R']=np.array(p['UpperArm_R'])+[0,0,v['ar']]
        p['UpperArm_L']=np.array(p['UpperArm_L'])-[0,0,v['al']]
        if v['grip']>0:p.update(hand(v['grip']))
        p['@SawBar']=(0,-v['ext'],0)
        p['@Pelvis'][2]-=v['z']
        for side in 'RL':
            sh='Shoulder_'+side
            fa='Forearm_'+side
            a,b,c=p[sh]
            p[sh]=(a,b+v['y'+side.lower()],c)
            p[fa]=(p[fa][0]+v['e'+side.lower()],0,0)
        # Roll about the forearm's own longitudinal axis to change cutting plane.
        fa='Forearm_L'
        m=matrix(rest[fa]+p[fa])@matrix((0,v['roll'],0))
        p[fa]=Rotation.from_matrix(m).as_euler('xyz',degrees=True)-rest[fa]
        p['SawMount']=(v['mount'],0,0)
        for bone,hold in AIM.items():
            p[bone]=np.array(p.get(bone,(0,0,0)))*(1-v['aim'])+np.array(hold)*v['aim']
        for sh in ('Shoulder_R','Shoulder_L'):
            p[sh]=np.array(p[sh])*(1-v['aim'])+[v['elev'],0,0]
        p['Head']=np.array(p['Head'])+[0,0,v['head']]
        p['#R']=(0,v['lift'],v['back'],v['tilt'],0)
        p['#L']=(0,v['lh'],-v['lz'],v['lp'],0)
        if v['turn']:
            phase=v['turn']/45
            index=min(7,int(phase))
            t=phase-index
            for s in 'RL':
                moving=(s=='R')==(index%2==0)
                start=0 if index==1 else index
                end=min(8,index+2)
                step=start+(end-start)*t*t*(3-2*t) if moving else (index+1 if index else 0)
                yaw=(phase-step)*45
                foot=np.array([11 if s=='R' else -11,5.4,1.2])
                dx,_,dz=matrix((0,yaw,0))@foot-foot
                p['#'+s]=(dx,6*sin(pi*t)**2 if moving else 0,dz,0,yaw)
        p['Root']=(0,-v['turn'],0)
        return legs(p)

    def clip(name,length,start,end,keys=(),*,loop=False,hold=False,extra=None,upper=False,ticks=40,floor=None):
        points=[(0,start),*keys,(length,end)]
        # Neighbouring clips share poses, so whole families get the same floor correction.
        if not floor and name.startswith(('saw_','grab_','cannon_','barrage_')):
            floor=lambda p,v:grounded(p,v,'LR' if name.startswith(('saw_','grab_')) else 'L')
        used=set().union(*(k[1] for k in points))
        assert used<=base.keys(),used-base.keys()
        if any(len(k)>2 for k in points):
            curve=track(points,base)
        else:
            curve=PchipInterpolator([t for t,_ in points],[list((base|v).values()) for _,v in points])
        def sample(u):
            t=u*length
            v=dict(zip(base,curve(t)))
            p=solve(v)
            if floor:p=floor(p,v)
            if 'grip' in used:p.update(hand(v['grip']))
            if 'heat' in used:p.update(shutters(v['heat']))
            if upper:
                p={b:a for b,a in p.items() if not b.startswith(('Root','@Pelvis','Thigh','Shin','Foot'))}
            if extra:extra(p,t,u)
            return p
        add(name,length,sample,loop,ticks,hold)
    def grounded(p,v,arms='LR',bite=0):
        # Heels peel off the floor on their toes; fists and barrels never pass through it.
        v=dict(v)
        for _ in range(6):
            low=heights(p)
            r,l=(min(0,low['Foot_'+s]) for s in 'RL')
            knee=min(low['Shin_R'],low['Shin_L'])
            if r>-.02 and l>-.02 and knee>-.05:break
            if knee<0:v['drop']+=1.2*knee
            v['lift']-=1.15*r; v['lh']-=1.15*l
            p=solve(v)
        for side in arms:
            parts=('Hand_L','Finger1Tip_L','Finger4Tip_L','Finger1_L','ThumbTip_L','Forearm_L','SawBlade') if side=='L' else ('CannonBarrel',)
            for _ in range(30):
                low=heights(p)
                sunk=-min(low[k]+(bite if k=='SawBlade' else 0) for k in parts)
                if sunk<=.03:break
                p['UpperArm_'+side]=np.array(p['UpperArm_'+side])+[max(.1,min(6,.8*sunk)),0,0]
        return p
    melee(clip,ready,grounded)

    def cycle(name,length,pose,extra):
        clip(name,length,pose,pose,loop=True,extra=extra)
    def offset(p,bone,x=0,y=0,z=0):
        p[bone]=np.array(p.get(bone,(0,0,0)))+[x,y,z]
    def kick(t,shots,duration):
        # Short acceleration into a hard stop and a longer hydraulic return.
        return sum(np.interp((t-s)/duration,[0,.19,.34,1],[0,1,.84,0]) for s in shots)

    # Cutting. Chain and disc rotation come solely from the saw_active layer.
    # The bar shoots out of its housing on the rev and stays out until saw_recover.
    out=13
    saw=dict(drop=4,lean=10,yaw=8,l=32,el=4,yl=9,flare=9,mount=12,ext=out,z=1)
    stowed=saw|dict(ext=0)
    clip('saw_rev',.65,ready,saw,[
        (.2,dict(drop=9,lean=20,yaw=24,l=6,el=24,flare=11,z=-4,nod=-6),'out'),
        (.34,saw|dict(drop=1,lean=-8,yaw=-10,l=70,el=10,mount=22,nod=9,flare=18,ext=17,z=3),'in'),
        (.46,saw|dict(drop=2,lean=-5,yaw=-6,l=64,el=12,mount=17,nod=7,flare=15,ext=out),'lin')])
    wide=dict(drop=8,x=-4,lean=6,yaw=52,l=70,el=-22,yl=42,flare=14,roll=69,z=-6,side=-8,ext=out,r=34)
    cut=dict(drop=8,lean=18,yaw=-8,l=96,el=-52,yl=23,flare=5,roll=72,z=13,r=4,ext=17,lz=10,tilt=-26)
    cross=dict(drop=11,x=4,lean=24,yaw=-58,l=84,el=-46,yl=-34,flare=0,roll=68,z=18,r=-28,side=10,ext=16,lz=10,tilt=-42)
    clip('saw_slash_horizontal',1.2,saw,saw,[
        (.27,wide,'out'),(.39,wide|dict(yaw=57,z=-8,drop=9),'lin'),(.55,cut,'in'),(.65,cross,'out'),
        (.80,cross|dict(yaw=-55,z=17),'lin'),(1.0,saw|dict(drop=8,yaw=-16,lean=17,l=44,z=7,lz=4))])
    uncut=cut|dict(yaw=-26,yl=-34,lz=0,tilt=0,back=-10,lp=-26)
    clip('saw_slash_reverse',1,saw,saw,[
        (.20,cross|dict(z=2,yaw=-54,lz=0,tilt=0),'out'),(.31,cross|dict(z=0,yaw=-59,lz=0,tilt=0,drop=12),'lin'),(.45,uncut,'in'),
        (.55,wide|dict(z=13,yaw=62,lean=-6,drop=6,side=-12,ext=16,back=-10,lp=-36,flare=20),'out'),
        (.68,wide|dict(z=12,yaw=58,lean=-4,drop=6,side=-10,back=-10,lp=-34,flare=18),'lin'),
        (.85,saw|dict(drop=7,yaw=22,z=6,back=-5,lp=-10))])
    overhead=dict(drop=-5,x=-3,lean=-24,yaw=22,l=158,el=-30,yl=6,flare=12,nod=12,z=-8,ext=out,side=-6,
                  lh=6,lp=-30,lift=14,back=-8,tilt=16,r=40)
    down=dict(drop=14,lean=42,yaw=-24,l=74,el=-48,yl=-6,z=17,r=-22,er=24,nod=-12,mount=5,ext=17,flare=4,back=-14,lp=-38,side=6)
    clip('saw_slash_vertical',1.45,saw,saw,[
        (.38,overhead,'out'),(.66,overhead|dict(l=168,lean=-29,drop=-7,z=-10,lh=8),'lin'),
        (.85,down|dict(l=92,drop=11,lean=32,yaw=-14),'in'),(.92,down,'out'),(1.12,down|dict(l=77),'lin'),
        (1.3,saw|dict(l=48,lean=18,drop=9,z=7,back=-6,lp=-10))],
        floor=lambda p,v:grounded(p,v,bite=9))
    thrust=dict(drop=10,lean=30,yaw=-38,l=100,el=-70,yl=25,z=19,r=-24,er=32,mount=7,ext=20,flare=3,lp=-38,back=-16,side=4)
    clip('saw_thrust',1.1,saw,saw,[
        (.22,saw|dict(x=-5,yaw=44,l=-26,el=48,z=-10,lean=8,drop=10,r=50,ext=6,side=-6),'out'),
        (.36,saw|dict(x=-5,yaw=50,l=-34,el=54,z=-12,lean=6,drop=11,r=54,ext=4,side=-8),'lin'),
        (.5,thrust,'in'),(.56,thrust|dict(z=22,yaw=-44,lean=34,ext=22),'out'),(.70,thrust|dict(z=20,yaw=-41),'lin'),
        (.90,saw|dict(x=-1,yaw=4,l=34,el=10,z=8,drop=7,back=-7,lp=-10))])
    grind=thrust|dict(drop=10,lean=28,l=92,el=-58,z=15,r=27,er=4,nod=-8,ext=15,yaw=-30,lp=-34,back=-14)
    clip('saw_grind_start',.6,saw,grind,[(.22,saw|dict(drop=9,lean=4,el=30,l=10,yaw=30,z=-6),'out'),(.44,thrust,'in')])
    def resistance(p,t,u):
        a=sin(12*pi*u)
        b=sin(6*pi*u)
        offset(p,'Forearm_L',1.7*a,0,.6*b)
        offset(p,'Shoulder_L',-.85*a,b)
        offset(p,'Spine',.85*b)
        offset(p,'Head',-.7*b)
        p['@PistonRod_L']=(0,.4*(1-cos(6*pi*u)),0)
    cycle('saw_grind_loop',.8,grind,resistance)
    clip('saw_grind_end',.65,grind,saw,[(.1,grind|dict(z=17,drop=11),'out'),
        (.26,wide|dict(lean=-16,drop=4,l=112,yaw=58,z=2,flare=20,back=-8,lp=-20),'in'),
        (.40,wide|dict(lean=-13,drop=4,l=108,yaw=54,z=2,flare=18,back=-6,lp=-14),'lin')])
    spin=wide|dict(x=0,yaw=0,yl=24,l=84,el=-46,r=70,ar=22,er=-20,lean=17,drop=11,z=0,side=-7,ext=19)
    clip('saw_spin',1.8,saw,saw|dict(turn=360),[
        (.32,wide|dict(yaw=26)),(.55,spin|dict(turn=45)),(.97,spin|dict(turn=180)),
        (1.39,spin|dict(turn=315)),(1.61,cross|dict(turn=360,z=4,lz=0,tilt=0,drop=11)),(1.73,saw|dict(turn=360,yaw=-4))],ticks=100)
    clip('saw_recover',.5,saw,ready,[(.2,dict(drop=5,lean=13,l=18,flare=8,ext=0)),(.39,dict(l=8,lean=5))])

    # Ranged attacks. Down on the right knee, left hand under the housing, barrel dead ahead.
    aim=dict(KNEEL)
    def firing(name,duration,recoil=1,slide=3.4):
        def apply(p,t,u):
            # Barrel and arms jump first, the torso and hips follow a beat later.
            a,b=kick(t,SHOTS[name],duration),kick(t-.03,SHOTS[name],duration)
            p['@CannonBarrel']=(0,slide*a,0)
            for sh in ('Shoulder_R','Shoulder_L'):offset(p,sh,17*a*recoil)
            offset(p,'Spine',11*b*recoil,-5*b*recoil,-2*b)
            offset(p,'Head',-6*b*recoil,3*b)
            offset(p,'Pauldron_R',0,0,9*b)
        return apply
    clip('cannon_raise',.7,ready,aim,[(.2,dict(drop=5,lean=16,yaw=8,r=40,l=30,flare=10,lz=6,z=2,grip=.5),'out'),
        (.46,aim|dict(drop=13.2,lean=13,elev=-9),'in'),(.56,aim|dict(elev=3,lean=8),'out')])
    def steady(p,t,u):
        for sh in ('Shoulder_R','Shoulder_L'):offset(p,sh,.45*sin(2*pi*u))
        offset(p,'Head',-.4*sin(2*pi*u))
    clip('cannon_aim',1.6,aim,aim,loop=True,extra=steady)
    for name,length in [('cannon_fire',.75),('cannon_burst',1.5)]:
        clip(name,length,aim,aim,extra=firing(name,.42))
    brace=aim|dict(drop=12.7,lean=14,z=2,nod=0,elev=5.3)
    clip('cannon_charge_start',.7,aim,brace,[(.38,brace|dict(lean=17,nod=-4,elev=0))])
    def charge(p,t,u):
        h=1-cos(4*pi*u)
        offset(p,'Cannon',.38*sin(12*pi*u))
        p['@CannonBarrel']=(0,.43*h,0)
        p['@PistonRod_R']=(0,.5*h,0)
        offset(p,'Pauldron_R',0,0,2*h)
    cycle('cannon_charge_loop',1,brace,charge)
    # Blown back off the front foot, barrel to the sky, then dropped onto the target again.
    clip('cannon_charged_fire',1.1,brace,aim,[
        (.145,brace),(.24,aim|dict(drop=9,lean=-30,yaw=-34,z=-9,elev=44,nod=10,side=-6,lh=8,lp=22),'out'),
        (.34,aim|dict(drop=9,lean=-27,yaw=-32,z=-10,elev=41,nod=9,side=-5,lh=7,lp=20),'lin'),
        (.62,aim|dict(drop=13.3,lean=19,elev=-10,nod=-6),'in'),(.80,aim|dict(lean=7,elev=4))],
        extra=lambda p,t,u:p.update({'@CannonBarrel':(0,6*kick(t,SHOTS['cannon_charged_fire'],.6),0)}))
    clip('cannon_reload_body',1.2,aim,aim,[(.33,aim|dict(elev=30,look=-14,nod=-10,lean=3)),
        (.67,aim|dict(elev=27,look=-14,nod=-9,lean=5)),(.79,aim|dict(elev=36,nod=-4,lean=1)),(.98,aim|dict(elev=-5,lean=12),'in')])
    clip('cannon_lower',.6,aim,ready,[(.24,dict(drop=9,lean=18,r=36,l=30,flare=9,z=3,lz=6,back=5,grip=.3,aim=.35),'in'),
        (.42,dict(drop=0,lean=1,flare=8,r=24,l=16))])
    clip('cannon_overheat',1.6,aim,ready,[(.22,aim|dict(elev=-22,lean=17,nod=-9)),
        (.61,aim|dict(elev=-28,lean=20,nod=-15,look=-6,flare=8)),
        (.88,dict(drop=8,r=30,l=26,lean=16,flare=12,nod=-8,lz=6,back=5,grip=.3,aim=.2)),
        (1.15,dict(drop=2,r=25,lean=-2,flare=12,nod=7))])

    # Turret pose controller owns yaw and pitch. The burst layer only kicks
    # the barrel and cycles the feed, leaving both axes free for live aim.
    park=(0,0,0,0)
    up=(14,4,0,0)
    lock=(16,-9,0,0)
    def turret(name,points,loop=False,hold=False):
        curve=PchipInterpolator(*zip(*points))
        length=points[-1][0]
        def sample(u):
            yaw,pitch,retract,feed=curve(u*length)
            return dict(TurretYaw=(0,yaw,0),TurretPitch=(pitch,0,0),
                        **{'@TurretBarrel':(0,0,retract),'@AmmoFeed':(.53*feed,.13*feed,0)})
        add('turret_'+name,length,sample,loop,40,hold)
    turret('activate',[(0,park),(.23,(16,7,0,0)),(.35,up)],hold=True)
    turret('lock',[(0,up),(.16,(16.5,-10,0,0)),(.25,lock)],hold=True)
    for name,length in [('turret_fire',.15),('turret_burst',.6)]:
        def shots(u):
            t=u*length
            a=kick(t,SHOTS[name],.15)
            b=kick(t-.025,SHOTS[name],.125)
            return {'TurretBase':(6*a-1.6*b,0,0),'@TurretBase':(0,-.45*b,1.65*a),'@TurretBarrel':(0,0,3.3*a),'@AmmoFeed':(.53*b,.13*b,0)}
        add(name,length,shots,name=='turret_burst',40)
    turret('reload',[(0,lock),(.25,(8,8,1,0)),(.43,(8,8,1,1)),(.61,(8,8,0,-.2)),(.9,lock)])
    turret('overheat',[(0,lock),(.23,(12,-18,.9,0)),(.62,(10,-17,.5,0)),(.88,(15,-5,0,0)),(1.2,lock)])
    turret('deactivate',[(0,lock),(.19,(14,2,0,0)),(.45,park)])

    # Directional reactions remain additive over attacks and movement.
    for label,length,bones in [
        ('light',.20,dict(Chest=(2,-1,1),Head=(-3,2,0))),
        ('front',.35,dict(Spine=(7,0,0),Head=(5,0,0),Shoulder_R=(-3,0,2))),
        ('back',.35,dict(Spine=(-6,0,0),Head=(-7,0,0),Shoulder_L=(4,0,-3))),
        ('left',.35,dict(Chest=(1,8,-6),Head=(0,5,-4),Shoulder_L=(-5,0,-5))),
        ('right',.35,dict(Chest=(1,-8,6),Head=(0,-5,4),Shoulder_R=(-5,0,5))),
        ('furnace',.70,dict(Chest=(9,-3,0),Head=(-11,0,0),Spine=(-4,0,0))),
        ('cannon',.50,dict(UpperArm_R=(9,-14,10),Forearm_R=(12,0,0),Pauldron_R=(0,0,9))),
        ('saw',.50,dict(UpperArm_L=(11,13,-9),Forearm_L=(14,0,0),SawMount=(-14,0,0)))]:
        pulse=PchipInterpolator([0,.19,.37,.66,1],[0,1,.71,-.21,0])
        def reaction(u):
            p={k:np.array(v)*pulse(u) for k,v in bones.items()}
            if label=='furnace':p.update(shutters(.88*max(0,pulse(u))))
            return p
        add('hurt_'+label,length,reaction,ticks=40)
    recoil=dict(drop=4,lean=-5,x=1,yaw=6,nod=7,r=27,l=20,flare=10,z=-4)
    buckle=dict(drop=8,lean=18,x=-2,nod=-13,r=25,l=22,flare=12,z=2)
    clip('stagger_light',.65,ready,ready,[(.12,recoil),(.39,dict(drop=5,lean=12,flare=8,l=16,r=24))])
    clip('stagger_heavy',1.2,ready,ready,[(.18,recoil|dict(lean=-11,lift=6,back=4)),
         (.39,recoil|dict(back=9,z=-6,drop=6)),(.65,buckle|dict(back=9,z=-4)),
         (.89,dict(drop=5,lift=5,back=4,r=22,l=19))])
    disabled=buckle|dict(drop=7,lean=21,yaw=3,nod=-25,l=19,r=22,head=-7,flare=9)
    clip('stun_start',.75,ready,disabled,[(.14,recoil),(.48,buckle|dict(nod=-20,drop=9))])
    def twitch(p,t,u):
        a=sin(12*pi*u)*sin(pi*u)**8
        offset(p,'Head',4*a,2*a)
        offset(p,'Forearm_L',3*a)
        offset(p,'Pauldron_R',0,0,5*a)
        offset(p,'Spine',.85*sin(2*pi*u))
    cycle('stun_loop',1.4,disabled,twitch)
    clip('stun_end',1,disabled,ready,[(.26,disabled|dict(nod=2,head=0)),(.42,buckle),
                                      (.74,dict(drop=1,lean=-2,flare=10,l=18,r=25))])
    clip('knockback',.6,ready,ready,[(.13,recoil|dict(z=-6,lean=-9)),(.36,buckle|dict(z=-4,lean=10))])
    clip('attack_interrupt',.4,ready,ready,[(.12,dict(drop=4,lean=11,r=28,l=22,flare=10,nod=-6)),
                                          (.26,dict(drop=3,lean=4,l=14,flare=6))])

    # Hydraulic Rampage. Phase zero is double support, matching start and impact.
    winding=dict(drop=8,lean=19,r=32,l=27,flare=13,nod=-9,z=-3,yaw=14)
    ram=dict(drop=5,lean=24,yaw=17,nod=3,r=26,l=32,flare=10,z=3,er=7,el=9)
    brake=dict(drop=6,lean=17,r=30,l=26,flare=10,nod=-8,z=2)
    clip('rampage_windup',1,ready,winding,[(.37,dict(lean=1,flare=12,l=21,r=31)),
        (.78,winding|dict(drop=9,nod=-15))])
    def stride(p,t,u):
        # Replace legs using a fixed-speed stance and a high return arc.
        phase=2*pi*u
        a=sin(phase)
        q={'@Pelvis':p['@Pelvis']+[1.8*a,-1.8*a*a,0]}
        for s,v in [('R',u),('L',(u+.5)%1)]:
            h=max(0,-sin(v*2*pi))**1.5
            travel=1-4*v if v<=.5 else cos(v*2*pi)
            q['#'+s]=(0,9*h,-10*travel,-7*h,0)
        p.update(legs(q))
        offset(p,'Spine',-2*a*a,4*a,2*a)
        offset(p,'Head',2*a*a,-3*a)
        offset(p,'Shoulder_L',6*a)
        offset(p,'Shoulder_R',-5*a)
    def split_step(p,k):
        q={'@Pelvis':p['@Pelvis'],'#R':(0,0,-10*k,0,0),'#L':(0,0,10*k,0,0)}
        p.update(legs(q))
    clip('rampage_start',.35,winding,ram,[(.19,ram|dict(drop=7,z=0))],
         extra=lambda p,t,u:split_step(p,u*u*(3-2*u)))
    cycle('rampage_loop',.7,ram,stride)
    def stop_step(p,t,u):
        k=min(1,u*2)
        split_step(p,1-k*k*(3-2*k))
    clip('rampage_impact',.65,ram,brake,[(.1,ram|dict(drop=8,r=40,lean=29,z=5,yaw=28)),
         (.28,recoil|dict(drop=6,z=-2))],extra=stop_step)
    clip('rampage_wall_crash',1.3,ram,brake,[(.1,ram|dict(drop=8,r=40,lean=30,z=5)),
         (.32,recoil|dict(lean=-14,drop=6,z=-5)),(.65,disabled),(.96,disabled|dict(head=5))],extra=stop_step)
    clip('rampage_recover',.9,brake,ready,[(.37,brake|dict(drop=4,nod=5)),(.68,dict(lean=2,l=14))])

    # Seismic Crusher. Entity physics supplies vertical travel.
    coil=winding|dict(yaw=0,drop=10,r=36,l=32,flare=15)
    launch_coil=winding|dict(yaw=0,drop=13,lean=29,r=24,l=23,flare=20,nod=-16)
    air=dict(drop=4,lean=-15,yaw=14,nod=-18,l=151,r=114,flare=23,el=-23,lift=15,back=-9,tilt=-18,lh=6,lz=-10,lp=-32)
    descent=dict(drop=1,lean=19,nod=-13,l=112,r=82,flare=14,el=-26)
    crush=dict(drop=10,lean=25,yaw=-13,r=47,l=55,el=-24,mount=53,flare=14,nod=-16,z=5)
    clip('crusher_crouch',.8,ready,launch_coil,[(.26,dict(lean=-4,l=25,r=32,flare=12)),(.54,launch_coil|dict(drop=8,lean=19)),(.73,launch_coil)])
    clip('crusher_launch',.35,launch_coil,air,[(.10,dict(drop=0,lean=-9,l=63,r=47,flare=22)),(.21,air|dict(lift=6,back=6,lh=3,lean=-20))])
    def airborne(p,t,u):
        a=sin(2*pi*u)
        offset(p,'UpperArm_L',4*a)
        offset(p,'UpperArm_R',-5*a)
        offset(p,'Head',2*a)
        offset(p,'Spine',-2*a,3*a)
    cycle('crusher_airborne',.9,air,airborne)
    clip('crusher_descend',.35,air,descent,[(.14,air|dict(lean=-7,l=161,lift=12)),(.28,descent|dict(l=143,r=101,lift=3))])
    clip('crusher_impact',.65,descent,crush,[(.15,crush|dict(drop=14,lean=33,nod=-8,flare=18)),(.24,crush|dict(drop=13,lean=31,nod=-5)),
        (.47,crush|dict(drop=8,lean=21))])
    clip('crusher_recover',1.1,crush,ready,[(.32,crush|dict(nod=2)),(.72,dict(drop=3,lean=3,l=32,r=31,flare=9))])

    # Grab. Positive grip opens the fingers. Release clips leave an empty palm.
    reach=dict(drop=8,lean=24,yaw=-30,l=86,el=-52,yl=-4,z=13,r=-6,flare=5,grip=1,mount=103,nod=-5,back=-12,lp=-26)
    caught=reach|dict(grip=0,drop=5)
    held=dict(drop=3,lean=4,yaw=-16,l=78,el=-13,yl=-3,r=14,flare=7,mount=105,look=6,nod=5)
    released=dict(drop=5,lean=13,yaw=-12,l=40,el=-7,flare=8,grip=1,mount=75,r=22)
    clip('grab_reach',.55,ready,reach,[(.24,stowed|dict(grip=.85,mount=56,yaw=34,l=0,el=36,z=-7,drop=8),'out'),(.46,reach|dict(z=16),'in')])
    clip('grab_close',.2,reach,caught,[(.15,caught|dict(z=15))])
    clip('grab_lift',.65,caught,held,[(.19,caught|dict(drop=10,el=-42,z=9,back=-6,lp=-14)),(.53,held|dict(l=84,lean=1))])
    def strain(p,t,u):
        a=sin(2*pi*u)
        offset(p,'Forearm_L',1.5*a)
        offset(p,'UpperArm_L',-.6*a)
        offset(p,'Head',1.1*a)
    cycle('grab_hold',1.2,held,strain)
    clip('grab_crush',.8,held,held,[(.24,held|dict(l=71,el=0,grip=.16)),
        (.4,held|dict(l=75,el=8,lean=13,nod=-9)),(.53,held|dict(l=74,el=7,lean=12,nod=-9))])
    clip('grab_throw',.75,held,released,[(.24,held|dict(yaw=46,l=104,el=-5,lean=-16,z=-9,side=-8,drop=6),'out'),
        (.4,reach|dict(l=112,el=-66,yaw=-24,z=15),'in'),(.48,reach|dict(yaw=-54,l=92,z=20,lean=34,drop=10,side=8),'out')])
    clip('grab_slam',.9,held,released,[(.26,overhead|dict(mount=100,ext=0),'out'),
        (.5,down|dict(l=80,mount=100,grip=.5,ext=0),'in'),(.65,down|dict(l=82,mount=100,grip=1,ext=0),'lin')])
    clip('grab_miss',.65,reach,released,[(.17,caught|dict(lean=21)),(.44,released|dict(look=12,nod=-16))])
    clip('grab_recover',.55,released,ready,[(.25,stowed|dict(grip=.32,mount=34))])

    # Furnace Overload. Recessed shutters expose the hot grille at discharge.
    seal=dict(drop=7,lean=17,heat=.97,nod=-13,r=32,l=27,flare=11)
    blast=dict(drop=2,lean=-8,nod=13,flare=23,r=15,l=17,yaw=0)
    clip('overload_start',1.2,ready,seal,[(.34,dict(lean=1,flare=11,heat=.38)),(.92,seal|dict(drop=8))])
    def pressure(p,t,u):
        a=sin(8*pi*u)
        p.update(shutters(.97-.075*(1-cos(4*pi*u))))
        offset(p,'Boiler',a)
        offset(p,'Spine',.85*a)
        offset(p,'Shoulder_L',0,0,-2*a)
        offset(p,'Shoulder_R',0,0,2*a)
    cycle('overload_charge',1,seal,pressure)
    clip('overload_release',.75,seal,blast,[(.08,seal),(.15,blast|dict(lean=-12,flare=27)),
        (.34,blast|dict(drop=4,lean=-3)),(.53,blast|dict(lean=-9))])
    clip('overload_vent',1.5,blast,disabled,[(.55,blast|dict(lean=2,flare=16)),
        (1.08,disabled|dict(lean=17))])
    clip('overload_recover',.9,disabled,ready,[(.4,brake),(.72,dict(lean=2,l=16))])

    # Artillery. Absolute full-body aim so the turret can alternate with the arm.
    deploy=brace|dict(elev=-14,lean=16)
    battery=brace|dict(elev=26,lean=3)
    def artillery(p,t,u):
        firing('barrage_fire_loop',.42,.8)(p,t,u)
        k=kick(t,(.48,.68,1.28,1.48),.12)
        p['@TurretBarrel']=(0,0,3.3*k)
        p['@AmmoFeed']=(.53*k,.13*k,0)
        offset(p,'TurretBase',5*k)
        p['@TurretBase']=(0,-.45*k,1.65*k)
    clip('barrage_deploy',.9,ready,deploy,[(.24,dict(drop=5,lean=16,yaw=8,r=40,l=30,flare=12,lz=6,z=2,grip=.5),'out'),(.6,deploy|dict(drop=13.2,elev=-20),'in')])
    clip('barrage_aim',.65,deploy,battery,[(.48,battery|dict(elev=32))])
    cycle('barrage_fire_loop',1.6,battery,artillery)
    clip('barrage_finish',.7,battery,deploy,[(.2,battery|dict(lean=0,elev=30))])
    clip('barrage_recover',.8,deploy,ready,[(.3,dict(drop=9,lean=18,r=36,l=30,flare=9,z=3,lz=6,back=5,grip=.3,aim=.35)),(.55,dict(drop=1,l=18,r=24,flare=8))])

    # Operating phases. Reuse the same contact convention as the base run.
    hot=dict(drop=4,lean=12,yaw=-8,l=22,r=30,flare=9,nod=-3,el=5)
    critical=hot|dict(x=1.5,yaw=6,head=-6,r=24,l=29,lean=15,nod=-8)
    clip('enrage_start',1,ready,coil,[(.24,dict(drop=2,nod=9,lean=1)),(.69,winding)])
    clip('enrage_powerup',1.8,coil,blast,[(.32,coil|dict(heat=.86)),
        (.87,coil|dict(heat=.91,nod=-16,flare=17)),(1.06,blast|dict(lean=-12,flare=29)),
        (1.32,blast|dict(lean=-4,flare=20))])
    clip('enrage_end',.6,blast,hot,[(.29,hot|dict(drop=6,lean=17)),(.47,hot|dict(lean=10))])
    def surge(p,t,u):
        a=sin(4*pi*u)
        offset(p,'Spine',2*a,2*sin(2*pi*u))
        offset(p,'Head',-1.6*a)
        offset(p,'Shoulder_R',2*a,0,a)
        offset(p,'Shoulder_L',-2*a,0,-a)
        offset(p,'Boiler',.8*sin(16*pi*u))
    cycle('overdrive_idle',1.8,hot,surge)
    add('overdrive_run',.75,lambda u:legs(gait(u,11,9,15,4.5,22,0,True)),True,ticks=40)
    clip('critical_transition',2.5,hot,critical,[
        (.3,recoil|dict(head=9)),(.62,disabled),(.87,disabled|dict(head=8,er=13)),
        (1.04,disabled|dict(head=-9)),(1.45,disabled|dict(heat=.75)),(1.68,blast),
        (2.1,hot|dict(drop=6,lean=18))])
    def uneven(p,t,u):
        twitch(p,t,u)
        offset(p,'Chest',1.3*sin(4*pi*u)+.7*sin(10*pi*u))
        offset(p,'TurretYaw',4*sin(6*pi*u)*sin(pi*u)**4)
        offset(p,'Exhaust_1',3*sin(8*pi*u))
    cycle('critical_idle',1.6,critical,uneven)
    clip('critical_malfunction',.9,critical,critical,[(.16,disabled|dict(x=-3,head=13)),
        (.34,disabled|dict(look=16,head=-4)),(.43,disabled|dict(head=12,el=17)),(.68,hot)])
    clip('emergency_vent',1.3,critical,critical,[(.26,coil|dict(heat=.78)),
         (.4,blast),(.78,blast|dict(lean=-2)),(1.1,disabled)])

    # Terminal sequence. Model-space support points determine ground contact.
    # The root pitches forward about the floor with the arms trailing behind.
    seized=recoil|dict(head=-10,heat=.3)
    failed=disabled|dict(x=2,head=11,heat=.62)
    kneel=dict(drop=12.23,lean=18,yaw=7,x=2,nod=-17,r=50,l=41,el=6,er=7,
               flare=18,back=15,lift=6,tilt=-67,heat=.7,head=8)
    off=kneel|dict(nod=-32,head=13,heat=1,lean=23,r=47,l=40)
    wreck=dict(drop=4,lean=2,nod=-15,r=-4,l=-2,bend=2,flare=19,
               yaw=1,heat=1,head=12,back=3,lift=2,tilt=-10)
    def failure(p,t,u):
        twitch(p,t,u)
        p['TurretYaw']=(0,29*u+6*sin(6*pi*u),0)
        p['TurretPitch']=(-18*u,0,0)
    def settle(p,angle):
        p['TurretYaw']=(0,29,0)
        p['TurretPitch']=(-18,0,0)
        p['Root']=(-angle,0,0)
        low=min(heights(p).values())
        p['@Root']=(0,-low,0)
    def downed(p,t,u):settle(p,0)
    clip('death_start',.7,ready,seized,[(.13,recoil|dict(lean=-11,flare=15)),(.38,brake|dict(head=8))])
    clip('death_malfunction',1.1,seized,failed,[(.24,disabled|dict(look=13,el=12)),
        (.37,brake|dict(head=12)),(.61,disabled|dict(head=-10)),(.79,failed|dict(er=9))],extra=failure)
    clip('death_kneel',.85,failed,kneel,[(.26,failed|dict(drop=10,lift=6,back=8,tilt=-30,r=33,l=32)),
        (.56,kneel|dict(drop=12.31,nod=-23)),(.69,kneel|dict(drop=11.65))],extra=downed,ticks=100)
    clip('death_shutdown',1.2,kneel,off,[(.4,kneel|dict(nod=-12,heat=.82)),(.75,off)],extra=downed)
    pitch=PchipInterpolator([0,.24,.52,.81,.91,1],[0,4,25,74,70,71.93])
    clip('death_collapse',1,off,wreck,[(.24,off|dict(lean=29)),
        (.52,off|dict(drop=10,lean=14,r=9,l=9,flare=22)),(.81,wreck)],
        extra=lambda p,t,u:settle(p,float(pitch(u))),ticks=100)
    def final(p,t,u):
        a=sin(3*pi*u)*(1-u)**2
        offset(p,'Pauldron_R',0,0,7*a)
        offset(p,'Pauldron_L',0,0,-5*a)
        offset(p,'Head',3*a)
        settle(p,71.93+1.4*a)
    clip('death_settle',.5,wreck,wreck,extra=final,ticks=100)
    clip('death_hold',.1,wreck,wreck,extra=lambda p,t,u:settle(p,71.93),hold=True)

