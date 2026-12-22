"""In-place base motion and independent machinery for the iron golem.
Blockbench local axes, +X right, -Z forward. Times in seconds.
"""
from math import pi, sin, cos
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.spatial.transform import Rotation

def matrix(v):
    return Rotation.from_euler('xyz', v, degrees=True).as_matrix()

def frame(axis, pole):
    y = axis / np.linalg.norm(axis)
    x = np.cross(y, pole)
    x /= np.linalg.norm(x)
    return np.column_stack((x, y, np.cross(x, y)))

def animate(groups, uid, chain_point, half, heights, only=None):
    origins = {g['name']: np.array(g['origin']) for g in groups}
    rest = {g['name']: np.array(g['rotation']) for g in groups}
    library = []

    def legs(p):
        # Intersect the hip and ankle reach spheres. Keep the knee facing forward.
        for side in 'RL':
            t,k,f = [n+'_'+side for n in ('Thigh','Shin','Foot')]
            a,b = origins[k]-origins[t], origins[f]-origins[k]
            dx,h,dz,pitch,yaw = p.pop('#'+side,(0,)*5)
            base_t = matrix(rest[t])
            base_k = base_t @ matrix(rest[k])
            base_goal = base_t@a+base_k@b
            goal = base_goal+[dx,h,dz]-p['@Pelvis']
            d = np.linalg.norm(goal)
            u = goal/d
            base_normal = np.cross(base_goal,base_t@a)
            pole = np.cross(base_normal,base_goal)
            v = pole-u*(pole@u)
            along = (d*d+a@a-b@b)/(2*d)
            assert along**2 <= a@a+1e-5, (side,goal)
            knee = along*u + np.sqrt(max(0,a@a-along**2))*v/np.linalg.norm(v)
            # Rotate both segments in their common bend plane.
            normal = np.cross(goal,knee)
            thigh = frame(knee,normal) @ frame(base_t@a,base_normal).T @ base_t
            shin = frame(goal-knee,normal) @ frame(base_k@b,base_normal).T @ base_k
            for bone,r in ((t,thigh),(k,thigh.T@shin),(f,shin.T@matrix((pitch,yaw,0)))):
                p[bone] = Rotation.from_matrix(r).as_euler('xyz',degrees=True)-rest[bone]
        return p

    def add(name, duration, sample, loop=False, ticks=20, hold=False):
        if only and name not in only: return  # partial builds for previews
        clip = dict(name='animation.mutant_iron_golem.'+name,uuid=uid('clip.'+name),
                    length=duration,loop='loop' if loop else 'hold' if hold else 'once',
                    snapping=100,animators={})
        times = np.round(np.linspace(0,duration,round(duration*ticks)+1),2)
        poses = [sample(i/(len(times)-1)) for i in range(len(times))]
        for key in sorted(poses[0]):
            bone = key.lstrip('@*')
            channel = {'@':'position','*':'scale'}.get(key[0],'rotation')
            data = np.round([p[key] for p in poses],5)+0.
            if np.all(data == (1 if channel=='scale' else 0)): continue
            animator = clip['animators'].setdefault(uid(bone),dict(name=bone,type='bone',keyframes=[]))
            for i,(t,value) in enumerate(zip(times,data)):
                if 0<i<len(times)-1 and np.all(data[i-1:i+2]==value): continue
                animator['keyframes'].append(dict(uuid=uid(f'{name}.{key}.{i}'),time=float(t),
                    channel=channel,interpolation='linear',data_points=[dict(zip('xyz',map(str,value)))]))
        library.append(clip)

    # Pose controls: crouch, sway, lean, twist, head pitch/yaw, cannon, saw, elbows, flare.
    def body(drop=0,x=0,lean=0,yaw=0,nod=0,look=0,right=0,left=0,elbow=0,flare=0):
        p = {'@Pelvis':np.array([x,-drop,0]),'Spine':(-lean*.65,yaw*.6,-x*.65),
             'Chest':(-lean*.35,yaw*.4,x*.4),'Neck':(lean*.45,look*.25,0),
             'Head':(lean*.4+nod,look*.75-yaw*.65,x*.25)}
        for s,d,swing in [('R',1,right),('L',-1,left)]:
            p['Shoulder_'+s]=(swing*.2,-d*flare*.35,d*flare*.55)
            p['UpperArm_'+s]=(swing*.8,0,d*(flare*.45+drop*.48))
            p['Forearm_'+s]=(elbow+max(0,swing)*.25,0,0)
        return p

    def sequence(name, keys, loop=False):
        # Shape preserving interpolation keeps hydraulic stops crisp.
        curve = PchipInterpolator([k[0] for k in keys],[k[1] for k in keys])
        length = keys[-1][0]
        add(name,length,lambda u: legs(body(*curve(u*length))),loop)

    neutral = (0,)*10
    ready = (2,0,6,-5,1,0,18,10,13,4)
    sequence('spawn',[
        (0,(9,0,20,0,-28,0,19,18,22,12)),(.55,(9,0,20,0,-28,0,19,18,22,12)),
        (.75,(8,0,19,0,-8,7,20,19,23,12)),(1.1,(8,0,19,0,-10,3,20,19,23,12)),
        (1.55,(7,1,15,5,-4,1,23,18,25,12)),(1.85,(8,1,15,5,-4,1,21,13,21,12)),
        (2.45,(.6,0,-3,-2,4,0,6,9,5,7)),(2.7,(2,0,3,0,-3,0,2,3,6,4)),
        (3.1,(.25,0,0,0,1,0,1,1,1,1)),(3.5,neutral)])
    def idle(u,combat):
        a,b = sin(2*pi*u),1-cos(2*pi*u)
        return legs(body(*(np.array(ready if combat else neutral)+
            [.45*b,1.1*a,.85*b,1.8*a,-.65*b,-2*a,1.7*a,1.3*b,.9*b,.55*b])))
    add('idle',4,lambda u:idle(u,False),True)
    sequence('idle_inspect',[(0,neutral),(.45,(1,-1,1,5,-6,-17,12,0,7,4)),
        (1.15,(1,-1,2,11,-15,-29,41,0,27,6)),(1.6,(1,-1,2,11,-13,-31,41,0,27,6)),
        (1.85,(1,-1,2,7,-10,-22,36,0,17,5)),(2.6,(.5,0,0,0,0,0,0,1,1,2)),(3,neutral)])
    sequence('idle_scan',[(0,neutral),(.4,(0,0,0,-5,1,-32,1,0,0,0)),
        (.95,(0,0,0,-6,-3,-34,1,0,0,0)),(1.45,(0,0,0,6,3,38,0,1,0,0)),
        (1.98,(0,0,0,6,0,35,0,1,0,0)),(2.5,neutral)])
    sequence('idle_vent',[(0,neutral),(.42,(2,0,6,0,-5,0,4,4,4,4)),
        (.65,(0,0,-5,0,8,0,1,1,2,10)),(1.2,(.25,0,-3,0,4,0,0,0,1,7)),
        (1.65,(1,0,2,0,-2,0,1,1,2,2)),(2,neutral)])
    sequence('aggro',[(0,neutral),(.18,(.4,0,1,0,6,0,0,0,0,0)),
        (.5,(3,0,9,3,-3,0,6,5,8,8)),(.85,(1,0,2,-8,4,0,24,16,17,9)),
        (1.12,(2.5,0,7,-5,0,0,17,9,12,3)),(1.4,ready)])
    add('combat_idle',2.4,lambda u:idle(u,True),True)
    sequence('disengage',[(0,ready),(.38,(1,0,2,-3,2,0,14,6,8,3)),
        (.85,(.9,0,1,0,-2,0,0,0,1,1)),(1.2,neutral)])

    # Each supporting foot travels linearly opposite the entity's velocity.
    def gait(u,stride,lift,lean,depth,swing,lateral=0,combat=False):
        a = 2*pi*u
        shift = sin(a)
        shock = (1+cos(2*a-.65))*.5
        drive = cos(a-.32)*swing
        p = body(depth+shock*lift*.28,shift*1.95,lean+shock*2,
                 -drive*.42,1.3*sin(2*a),0,(16 if combat else 4)-drive,
                 (9 if combat else 5)+drive, (10 if combat else 4)+2*shock,3+shock*2)
        for side,phase in [('R',u),('L',(u+.5)%1)]:
            r = phase%1*2
            swing_phase = max(0,r-1)
            h = sin(pi*swing_phase)**1.45
            travel = 1-2*r if r<=1 else -cos(pi*swing_phase)
            p['#'+side] = (lateral*travel,lift*h,-stride*travel,
                           -12*h*cos(pi*swing_phase)*np.sign(stride),0)
        return p

    def blend(p,q,w):
        return {k:np.array(p.get(k,np.zeros_like(q[k]) if k in q else 0))*(1-w)
                +np.array(q.get(k,np.zeros_like(p[k]) if k in p else 0))*w for k in p.keys()|q.keys()}

    for name,length,args in [('walk',1.6,(7,5,3,1.4,15)),('run',.9,(10,8,11,3.5,24)),
            ('combat_walk',1.3,(6,5,7,2,7,0,True)),('walk_backward',1.6,(-5,4,1,1.3,-9)),
            ('strafe_left',1.3,(0,4,5,2,4,-3.5,True)),('strafe_right',1.3,(0,4,5,2,4,3.5,True))]:
        add(name,length,lambda u:legs(gait(u,*args)),True)
        if name not in ('walk','run'): continue
        def transition(u,stop):
            w = u*u*(3-2*u)
            wave = sin(pi*u)**2
            p = blend(body(),gait(0,*args),1-w if stop else w)
            p['@Pelvis'] += np.array([(-1 if not stop else 1)*1.7,-wave*(3 if stop else 2),0])*[wave,1,1]
            p['Forearm_L'][0] += wave*10
            p['Spine'][0] -= wave*(8 if stop else 4)
            p['#'+('L' if stop else 'R')][1] += 3*wave
            return legs(p)
        add(name+'_start',.35,lambda u:transition(u,False))
        add(name+'_stop',.6 if name=='run' else .45,lambda u:transition(u,True))

    def turn(u,angle):
        # Entity yaw supplies the rotation. Counter-rotate each planted foot.
        steps = 4 if abs(angle)>90 else 2
        phase = u*steps
        index = min(steps-1,int(phase))
        r = phase-index
        h = sin(pi*r)**2
        sign = np.sign(angle)
        p = body(2.5*sin(pi*u)**2+h,1.7*sign*sin(pi*phase),4*h,
                 sign*9*sin(2*pi*u),0,sign*23*sin(pi*u),5*h,7*h,3*h,4*h)
        for s in 'RL':
            moving = (s=='L') == ((index%2==0)==(angle>0))
            start = 0 if index==1 else index
            end = min(steps,index+2)
            foot_phase = start+(end-start)*r*r*(3-2*r) if moving else (index+1 if index else 0)
            yaw = (foot_phase-phase)*angle/steps
            hip = np.array([11 if s=='R' else -11,5.4,1.2])
            dx,_,dz = matrix((0,yaw,0))@hip-hip
            p['#'+s]=(dx,6*h if moving else 0,dz,0,yaw)
        return legs(p)
    for label,angle in [('left',90),('right',-90),('180',180)]:
        add('turn_'+label,1 if angle==180 else .65,lambda u:turn(u,angle),ticks=100 if angle==180 else 50)

    def fall(u):
        a = sin(2*pi*u)
        p = body(0,0,4,0,-12,0,6+3*a,10-3*a,6,19+2*a)
        p['#R']=(1,2.5+a,-4,10,0)
        p['#L']=(-1,4-a,4,14,0)
        return legs(p)
    add('fall',1,fall,True)
    for kind,length,force in [('light',.4,4),('heavy',.9,10)]:
        compression = PchipInterpolator([0,.23,.61,.8,1],[0,1,.06,.16,0])
        def land(u):
            c = force*float(compression(u))
            return legs(body(c,0,c*1.45,0,-c,0,c*1.6,c*1.3,c*1.7,c*1.4+12*(1-u)**5))
        add('land_'+kind,length,land,ticks=50)

    # Independent machine layers. Rest shutters are open.
    for mode,length,strength in [('idle',1.2,.08),('combat',.8,.17)]:
        add('engine_'+mode,length,lambda u:{'@Boiler':(0,strength*sin(10*pi*u),0),
            '@Chest':(0,strength*.45*sin(10*pi*u),strength*.3*sin(6*pi*u))},True)
    def pair(u,kind):
        p = {}
        for s,d in [('L',-1),('R',1)]:
            stroke = (1-cos(2*pi*u))*.5
            if kind=='pistons':
                p['Cylinder_'+s]=(3*stroke,0,0)
                p['@PistonRod_'+s]=(0,1.25*stroke,0)
            else:
                p['Pauldron_'+s]=(0,0,d*6*sin(3*pi*u)*(1-u)**2)
        return p
    add('pistons',.6,lambda u:pair(u,'pistons'))
    add('shoulder_suspension',.45,lambda u:pair(u,'pads'))
    add('exhaust_idle',1.2,lambda u:{'Exhaust_'+str(i):(1.8*sin(6*pi*u)*(-1)**i,0,0) for i in (1,2)},True)
    pressure = PchipInterpolator([0,.15,.35,.65,1],[0,1,.6,.78,0])
    add('exhaust_pressure',.65,lambda u:{'Exhaust_'+str(i):(-7*float(pressure(u)),0,(-1)**i*3*float(pressure(u))) for i in (1,2)})
    def shutters(v):
        return {'@Shutter_R':(-3.36*v,0,0),'@Shutter_L':(3.36*v,0,0),
                '*Shutter_R':(1+1.53*v,1,1),'*Shutter_L':(1+1.53*v,1,1)}
    add('furnace_open',.4,lambda u:shutters((1-u)**2*(1+2*u)),hold=True)
    add('furnace_close',.35,lambda u:shutters(u*u*(3-2*u)),hold=True)
    add('furnace_pulse',1.6,lambda u:shutters(.095*(1-cos(4*pi*u))),True)

    # A full lap returns every link to its own pivot, even on start and stop.
    def saw(lap):
        p = {'SawBlade':(720*lap,0,0)}
        for i in range(24):
            key = f'Link_{i:02}'
            x,a = chain_point(2*half*i/24)
            y,b = chain_point(2*half*(i/24+lap))
            p['@'+key]=y-x
            p[key]=(b-a,0,0)
        return p
    add('saw_start',1.6,lambda u:saw(u*u),ticks=50)
    add('saw_idle',3.2,lambda u:saw(u),True)
    add('saw_active',.8,lambda u:saw(u),True,ticks=50)
    add('saw_stop',1.6,lambda u:saw(2*u-u*u),ticks=50)
    def actuator(name,bone,vector,keys):
        curve=PchipInterpolator(*zip(*keys))
        length=keys[-1][0]
        add(name,length,lambda u:{bone:np.array(vector)*curve(u*length)})
    actuator('cannon_recoil','@CannonBarrel',(0,2.65,0),[(0,0),(.05,1),(.12,.93),(.35,.12),(.45,0)])
    actuator('cannon_reload','@CannonBarrel',(0,1.8,0),[(0,0),(.25,1),(.55,1),(.65,.05),(.7,.13),(.8,0)])
    add('turret_scan',4,lambda u:{'TurretYaw':(0,32*sin(2*pi*u)**3,0),
        'TurretPitch':(3*(cos(4*pi*u)-1),0,0)},True)
    add('turret_track',.4,lambda u:{'TurretYaw':(0,16*u*(2-u),0),
        'TurretPitch':(-9*u*(2-u),0,0)},hold=True)
    def recoil(u):
        a=np.interp(u,[0,1/3,1],[0,1,0])
        return {'@TurretBarrel':(0,0,3.3*a),'TurretBase':(5*a,0,0),'@TurretBase':(0,-.45*a,1.65*a)}
    add('turret_recoil',.15,recoil,False,40)
    actuator('ammo_feed','@AmmoFeed',(.53,.13,0),[(0,0),(.05,.25),(.1,1),(.2,0)])
    def hand(u):
        p = {}
        for i in range(1,5):
            t = np.clip((u-.07*(i-1))/.76,0,1)
            w = t*t*(3-2*t)
            p[f'Finger{i}_L']=(0,(i-2.5)*3*w,-19*w)
            p[f'Finger{i}Tip_L']=(0,0,-77*w)
        p['Thumb_L']=(0,-12*u,19*u)
        p['ThumbTip_L']=(0,0,20*u)
        return p
    add('hand_open',.4,hand,hold=True)
    add('hand_close',.3,lambda u:hand(1-u),hold=True)
    from combat import combat
    combat(add,body,legs,rest,matrix,hand,shutters,gait,heights)
    assert only or len(library)==144
    return library

