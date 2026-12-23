"""Author the four-arm boss's first 30 clips. Run after build.py, or on the existing rig."""
import json, uuid, sys
from pathlib import Path
from math import sin, cos, atan2, acos, sqrt, degrees, radians, pi, tau
import numpy as np
from scipy.spatial.transform import Rotation
root=Path(__file__).resolve().parents[1]
path=next(root.glob('*.bbmodel'))
model=json.loads(path.read_text())
from mouth import install, offsets
install(model)
groups={g['name']:g for g in model['groups']}
prefix='animation.mutant_enderman_four_arms.'
durations=dict(spawn=2.4,spawn_roar=2.2,idle=6,idle_look_around=5.4,idle_head_twitch=1.6,
    idle_finger_flex=3.6,idle_knuckle_crack=3.8,idle_armor_adjust=3.4,idle_inspect_hand=4.6,
    idle_stretch=4.4,aggro=1.6,combat_idle=3.6,disengage=2,
    walk_start=.8,walk=1.6,walk_stop=.8,run_start=.6,run=.8,run_stop=.6,
    combat_walk=1.2,walk_backward=1.6,strafe_left=1.4,strafe_right=1.4,
    turn_left=1.2,turn_right=1.2,turn_180=2,jump=.6,fall=1,land_light=.6,land_heavy=1.2)
# Travel per full cycle, in model units. Entity translation is external.
gaits={'walk':(0,-28,5),'run':(0,-48,10),'combat_walk':(0,-24,6),
       'walk_backward':(0,22,4),'strafe_left':(-14,0,4),'strafe_right':(14,0,4)}
loops={'idle','combat_idle','fall',*gaits}
def ease(x):
    x=max(0,min(1,x))
    return x*x*(3-2*x)
def ramp(t,a,b):return ease((t-a)/(b-a))
def hold(t,a,b,c,d):return ramp(t,a,b)-ramp(t,c,d)
def wave(t):return sin(tau*t)
def mix(x,y,w):return x+(y-x)*w

def leg(p,L,s,px,drop,x,y,z,pitch,yaw):
    # Two-link inverse kinematics in a rolled sagittal plane. The ankle
    # cancels the shin's world rotation, keeping the boot flat on support.
    a,b=202/12,244/12
    lateral=s*20/12
    dx=lateral+x-px
    down=a+b-drop-y
    v=sqrt(down*down+dx*dx-lateral*lateral)
    roll=atan2(dx,down)-atan2(lateral,v)
    c=(v*v+z*z-a*a-b*b)/(2*a*b)
    assert -1<c<1,(L,c,drop,x,y,z)
    knee=-acos(c)
    hip=atan2(-z,v)-atan2(b*sin(knee),a+b*cos(knee))
    p['Thigh'+L]=[degrees(hip),0,degrees(roll)]
    p['Shin'+L]=[degrees(knee),0,0]
    shin=Rotation.from_euler('xz',[hip+knee,roll])
    boot=Rotation.from_euler('xy',[pitch,yaw],degrees=True)
    p['Foot'+L]=(shin.inv()*boot).as_euler('xyz',degrees=True).tolist()
    p['Toe'+L]=[-pitch*.55,0,0]
    p['Kneeguard'+L]=[-degrees(knee)*.24,0,0]
    p['Tasset'+L]=[degrees(hip)*.12,0,s*(2+y*.35)]
    p['Fauld'+L]=[degrees(hip)*.17,0,s*(1+y*.55)]
    return degrees(hip)

def pose(n,t):
    p={}
    def h(*args):return hold(t,*args)
    def r(a,b):return ramp(t,a,b)
    g=n.split('_')[0] if n.endswith(('_start','_stop')) else n
    move=g in gaits
    turn=n.startswith('turn')
    run=g=='run'
    power=r(0,1) if n.endswith('_start') else 1-r(0,1) if n.endswith('_stop') else 1
    phase=t
    span=durations[n]/durations[g] if move else 1
    if n.endswith('_start'):phase=(t-1)*span
    if n.endswith('_stop'):phase=t*span
    stride=power if move else 0
    combat=float(n in ('combat_idle','combat_walk','strafe_left','strafe_right','walk_backward'))
    if n=='aggro':combat=r(.06,.32)
    if n=='disengage':combat=1-r(.12,.94)
    breathing=(wave(t*(2 if n=='idle' else 1))-.19*wave(t*(4 if n=='idle' else 2))) if n in ('idle','combat_idle') else 0
    sway=wave(t) if n in ('idle','combat_idle') else 0
    if n.startswith('idle_'):
        breathing=.6*wave(t)*sin(pi*t)**2
        sway=.28*wave(2*t)*sin(pi*t)**2
    emerge=1-r(.10,.91) if n=='spawn' else 0
    roar=h(.13,.34,.57,.92) if n in ('spawn_roar','aggro') else 0
    prep=h(0,.13,.13,.31) if n in ('spawn_roar','aggro') else 0
    stretch=h(.05,.48,.65,.98) if n=='idle_stretch' else 0
    inspect=h(.04,.36,.68,.98) if n=='idle_inspect_hand' else 0
    adjust=h(.04,.35,.64,.98) if n=='idle_armor_adjust' else 0
    crack=h(.03,.34,.69,.98) if n=='idle_knuckle_crack' else 0
    squeeze=h(.36,.42,.44,.53)+h(.54,.6,.62,.69) if crack else 0
    air=1 if n=='fall' else r(.29,.85) if n=='jump' else 1-r(0,.22) if n.startswith('land') else 0
    load=h(0,.35,.35,.7)*7 if n=='jump' else 0
    if n.startswith('land'):load=h(0,.2,.24,1)*(14 if n=='land_heavy' else 5)
    crouch=emerge*14+load
    beat=cos(2*tau*phase)
    swing=cos(tau*phase)
    px=.68*sway+stride*1.48*wave(phase)
    drop=2.45+combat*1.85-.38*breathing+crouch+prep*2.6-1.3*stretch-.85*roar
    drop+=stride*((4.5 if run else 1.15)+(1.55 if run else .76)*beat)
    hips=[]
    if turn:
        direction=-1 if n=='turn_right' else 1
        cycles=2 if n=='turn_180' else 1
        px=direction*1.55*wave(t*cycles)
        drop+=1.15*wave(t*cycles)**2
    for s,L in ((1,'R'),(-1,'L')):
        x=.85*s
        z=-1.9*s
        y=pitch=yaw=0
        if move:
            dx,dz,lift=gaits[g]
            u=(phase+(0 if s==1 else .5))%1
            # Constant-speed stance, then a smooth return matching stance velocity.
            w=max(0,2*u-1)
            travel=.25-u+ease(w)
            x+=stride*(dx*travel+(1.6*s if dx else 0))
            z=mix(z,dz*travel,stride)
            y=stride*lift*sin(pi*w)**2
            if run:y+=stride*1.35*max(0,-beat)**3
            pitch=-y*1.9*wave(w)
        if turn:
            u=t*cycles
            lead=s==(-direction)
            start=0 if lead else .5
            step=min(1,max(0,2*((u%1)-start)))
            yaw=direction*90*(ease(step)-ease(u%1))
            angle=radians(yaw)
            radius=s*64/12+x
            x,z=radius*cos(angle)+z*sin(angle)-s*64/12,z*cos(angle)-radius*sin(angle)
            y=4*sin(pi*step)**2
        y+=air*(7+3*s+(.8*wave(t) if n=='fall' else 0))
        z-=air*(2+5*s)
        pitch-=air*(22-7*s)
        hips.append(leg(p,L,s,px,drop,x,y,z,pitch,yaw))
    p['Pelvis.position']=[px,-drop,0]
    p['ApronFront']=[max(hips)*.84+1.3*stride*wave(phase*2),0,-px*1.3]
    p['ApronBack']=[min(0,min(hips))*.9-4-3*combat-1.6*breathing-crouch,0,px]
    twist=stride*swing*(12 if run else 7)
    lean=9+combat*9+stride*(19 if run else 4)+crouch*2.35+prep*12-roar*15-stretch*19-breathing*1.7
    look=tilt=nod=0
    if n=='idle_look_around':
        look=46*h(.04,.24,.38,.56)-54*h(.42,.63,.8,1)
        nod=-8*h(.21,.34,.4,.58)+6*h(.55,.69,.78,.98)
    if n=='idle_head_twitch':
        tilt=23*h(.15,.23,.46,.55)-12*h(.5,.56,.64,.85)
        look=17*h(.15,.22,.34,.48)-9*h(.45,.53,.62,.78)
    if turn:look=direction*48*h(0,.18,.72,1)
    look-=inspect*30+adjust*15
    p['Spine']=[-.4*lean,twist*.36+look*.18,-px*.85]
    p['Chest']=[-.6*lean,twist*.64+look*.18+2*sway,-px*1.3+adjust*5]
    p['Neck']=[lean*.32-5+roar*9,look*.19,-sway*2]
    p['Head']=[lean*.54+nod+roar*17-11*inspect-14*crack-3*breathing,
               look*.45-twist-2*sway,tilt+3*sway+9*inspect-6*combat]
    p['Jaw']=[-roar*(26+2*wave(7*t)),0,0]
    p.update(offsets(roar))
    for s,L in ((1,'R'),(-1,'L')):
        for upper,kind in ((True,'Upper'),(False,'Lower')):
            tag=kind+L
            delay=.09*s+(.31 if upper else 0)
            drift=(wave(t+delay)-wave(delay)) if n in ('idle','combat_idle','fall') else 0
            drive=stride*s*wave(phase+.22 if upper else phase-.18)
            lift=stretch*(1 if upper else .4)+air*.38+roar*.56
            shoulder=drive*(-34 if run else -19)*(1 if upper else .62)
            arm=[(-13 if upper else 6)+shoulder+lean*.63+drift*2-12*roar,
                 s*((-9 if upper else 1)+drift*2),
                 s*((-4 if upper else 3)+lift*67+combat*5+drift*1.8+stride*(19 if upper else (11 if run else 5)))]
            elbow=[(24 if upper else 35)+combat*(13 if upper else 22)+stride*(27 if run else 6)
                   -drive*7-12*lift+drift*3,s*(4 if upper else 0),s*(-5 if upper else -3)]
            wrist=[-12-4*drift+5*drive,s*4*drift,s*(4+drive*6)]
            clav=[breathing*2,drive*4*s,s*(breathing*2+lift*7+drift)]
            if n=='land_heavy' or n=='spawn':
                weight=crouch/14
                if not upper:
                    arm[2]+=s*29.45*weight
                    arm[0]=mix(arm[0],24,weight)
                    elbow[0]=mix(elbow[0],9,weight)
                    wrist[0]=mix(wrist[0],16,weight)
                else:arm[2]+=s*weight*30
            # Contact poses in chest space. Keep the clavicle still during contact.
            def reach(weight,target):
                if weight:
                    for i,part in enumerate((arm,elbow,wrist)):
                        for j in range(3):
                            part[j]=mix(part[j],target[3*i+j]*(1 if j==0 else s),weight)
            if s==1:
                if upper:
                    reach(crack,[16.6,7.2,4.5,91,-8.6,-21.3,1.5-squeeze*6,0,-8])
                    arm[2]+=adjust*6+18*4*crack*(1-crack)
                    elbow[0]+=10*4*crack*(1-crack)+2*squeeze
                else:
                    reach(crack,[-1.7,-11.7,3,91.2,5.3,-2.6,12+squeeze*5,2,-2])
                    reach(inspect,[24,-10,9,119,-6,0,7,16*wave(t*2),2])
                    reach(adjust,[-8,-31,-1,149,-1,-9,60+8*wave(4*t),15,-17])
            p['Clavicle'+tag]=clav
            p['Arm'+tag]=arm
            p['Forearm'+tag]=elbow
            p['Hand'+tag]=wrist
            if upper:p['Pauldron'+tag]=[-arm[0]*.29,0,-s*(lift*15+drive*3+drift)]
            for i in (1,2,3):
                offset=.045*i+.17*(s<0)+.1*upper
                flex=hold(t,offset,offset+.18,offset+.31,offset+.55) if n=='idle_finger_flex' else 0
                curl=14+3*i+combat*11+stride*(18 if run else 7)+drift*3+flex*48-11*roar
                if s==1:
                    curl=mix(curl,32 if upper else 18,crack)+squeeze*7
                    if not upper:curl=mix(curl,12+9*wave(2*t+i*.09),inspect)
                for part,k in (('',.9),('Mid',1.13),('Tip',.78)):
                    p['Finger'+tag+str(i)+part]=[-curl*k,0,s*(i-2)*(4+8*roar-3*flex) if not part else 0]
                if i==2:
                    p['Thumb'+tag]=[-curl*.56,0,s*5]
                    p['Thumb'+tag+'Tip']=[-curl*.68,0,0]
    p['Pelvis.position'][1]+=.12  # heel extends just below the bind plane
    return p

def reduce_keys(values,tolerance):
    # Preserve contact and timing while removing redundant linear samples.
    keep={0,len(values)-1}
    def visit(a,b):
        if b-a<2:return
        delta=values[a:b+1]-np.linspace(values[a],values[b],b-a+1)
        error=np.max(np.abs(delta),axis=1)
        j=int(np.argmax(error))
        if error[j]>tolerance:
            keep.add(a+j)
            visit(a,a+j)
            visit(a+j,b)
    visit(0,len(values)-1)
    return sorted(keep)

def save():
    """Keyframe ids and the default interpolation are left out: Blockbench fills them in, and they were half the file
    (Blocksmith refuses files over 32 MB)."""
    for a in model['animations']:
        for b in a['animators'].values():
            for k in b['keyframes']:
                k.pop('uuid',None)
                if k.get('interpolation')=='linear':del k['interpolation']
                for p in k['data_points']:
                    for c,v in p.items():
                        if v in ('0.0','-0.0'):p[c]='0'
    temp=path.with_suffix('.tmp')
    temp.write_text(json.dumps(model,separators=(',',':')))
    temp.replace(path)
def uid(key):return str(uuid.uuid5(uuid.NAMESPACE_URL,prefix+key))
def clip(n,d):
    count=round(d*30)
    frames=[pose(n,i/count) for i in range(count+1)]
    animators={}
    for key in frames[0]:
        name,_,channel=key.partition('.')
        channel=channel or 'rotation'
        vals=np.array([f[key] for f in frames])
        if n in loops:assert np.allclose(vals[0],vals[-1]),(n,key)
        if np.max(abs(vals))<.0001:continue
        track=animators.setdefault(groups[name]['uuid'],dict(name=name,type='bone',keyframes=[]))
        tol=.006 if channel=='position' else .025 if name.startswith(('Foot','Shin','Thigh')) else .13
        indices=[0] if np.ptp(vals,axis=0).max()<1e-6 else reduce_keys(vals,tol)
        for i in indices:
            pt={axis:str(round(float(v),4)) for axis,v in zip('xyz',vals[i])}
            track['keyframes'].append(dict(channel=channel,time=round(i/30,7),uuid=uid(f'{n}/{key}/{i}'),
                interpolation='linear',data_points=[pt]))
    return dict(name=prefix+n,uuid=uid(n),loop='loop' if n in loops else 'hold',length=d,
                override=False,snapping=30,animators=animators)

if __name__=='__main__':
    clips=[clip(n,d) for n,d in durations.items()]
    other=[a for a in model['animations'] if a['name'] not in {c['name'] for c in clips}]
    model['animations']=other+clips
    if '--save' in sys.argv:
        save()
    print(len(clips),'clips;',sum(len(b['keyframes']) for a in clips for b in a['animators'].values()),'keys')

