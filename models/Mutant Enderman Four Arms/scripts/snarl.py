"""Sculpt the helmet, eyes and resting snarl in the existing head's coordinates."""
import copy, uuid

def sculpt(m):
    if any(e['name']=='Visor ridge' for e in m['elements']):return
    groups={g['name']:g for g in m['groups']}
    nodes={}
    def walk(items):
        for o in items:
            if isinstance(o,dict):
                nodes[o['uuid']]=o['children']
                walk(o['children'])
    walk(m['outliner'])
    def children(n):return nodes[groups[n]['uuid']]
    def shift(o,y,z=0):
        for k in ('origin','from','to'):
            if k in o:
                o[k][1]=round(o[k][1]+y,5)
                o[k][2]=round(o[k][2]+z,5)
    old=m['elements'][:]
    src={e['name']:e for e in old if e['origin'][0]>=0}
    def reshape(e,x,y,z,w,h,d,a=0,rx=0):
        e['origin']=[x,y,z]
        e['rotation']=[rx,0,a]
        for k,s in [('from',-1),('to',1)]:
            e[k]=[round(c+s*size/2,5) for c,size in zip(e['origin'],(w,h,d))]
    def add(bone,name,material,s,*args):
        e=copy.deepcopy(src[material])
        e['name']=name
        e['uuid']=str(uuid.uuid5(uuid.NAMESPACE_URL,'four-arms/'+name+str(s)))
        reshape(e,*args)
        m['elements'].append(e)
        children(bone).append(e['uuid'])
    shift(groups['Jaw'],-2.55)
    for e in old:
        n=e['name']
        s=1 if e['origin'][0]>0 else -1
        if e['uuid'] in children('Jaw'):shift(e,-2.55)
        if e['uuid'] in children('MouthInterior'):shift(e,-3.1,-2.25)
        if n in ('Tooth','Fang','Incisor'):
            children('Jaw' if n=='Tooth' else 'Head').remove(e['uuid'])
            m['elements'].remove(e)
        if n=='Brow':reshape(e,0,82.2,-8.25,13.6,1.05,13.6)
        if n=='Nasal':reshape(e,0,83.44,-8.7,2.25,5.95,13.98)
        if n=='Eye':
            reshape(e,s*3.43,79.97,-14.98,4.46,1.2,.62,10*s)
            groups['EyeR' if s==1 else 'EyeL']['origin']=e['origin'][:]
        if n=='Eye socket':reshape(e,s*3.34,79.91,-14.24,5.88,3.46,1.48,7*s)
        if n=='Upper lip':reshape(e,0,78.04,-14.27,9.3,2.12,1.48)
        if n=='Cheek plate':reshape(e,s*5.65,77.42,-14.26,2.08,3.88,2.64,-15*s)
        if n=='Mouth lining':reshape(e,s*4.86,74.55,-12.62,1.64,6.54,3.45)
        if n=='Jaw root':reshape(e,0,74.44,-8.3,8.6,5.1,3.86)
        if n=='Jaw hinge':reshape(e,s*5.84,72.65,-10.47,2.3,4.04,8.93,-8*s)
        if n=='Mandible':reshape(e,0,72.12,-11.64,10.8,3.72,8.08,0,-4)
        if n=='Lower gum':reshape(e,0,74.12,-13.48,8.91,1.81,4.6)
        if n=='Chin guard':reshape(e,s*4.21,72.38,-15.58,2.84,1.24,1.1,19*s)
        if n=='Jaw floor':reshape(e,0,73.67,-11.25,8.4,1.11,6.7)
    for s in (1,-1):
        add('Head','Visor ridge','Brow',s,3.64*s,81.42,-15.29,6.13,1.08,1.04,12*s)
        add('Head','Brow shadow','Upper lip',s,3.35*s,80.96,-15.14,5.4,.64,.7,12*s)
        add('Head','Muzzle','Upper lip',s,2.22*s,77.06,-15.06,4.57,1.46,1.12,-3*s)
        add('Head','Canine','Fang',s,3.92*s,76.03,-15.72,.96,2.91,.93,-9*s)
        add('Head','Fang point','Upper lip',s,3.70*s,74.81,-15.81,.59,1.5,.79,-9*s)
        add('Jaw','Lower tusk','Tooth',s,1.77*s,74.86,-15.86,.55,1.94,.86,-5*s)
        add('Jaw','Jaw bevel','Cheek plate',s,5.32*s,71.98,-14.1,2.09,3.88,2.89,-24*s)
    add('Jaw','Chin keel','Nasal',0,0,71.43,-15.66,3.19,2.47,.84)
    # Drop the entire helmet toward the gorget without altering the neck pivot.
    for n in ('Head','EyeL','EyeR','MouthInterior','Jaw'):
        shift(groups[n],-2.4,-.6)
        for e in m['elements']:
            if e['uuid'] in children(n):shift(e,-2.4,-.6)
    # The lip plates continue the line of the upper fangs.
    for s in (1,-1):
        add('Jaw','Lip edge','Upper lip',s,2.12*s,74.92,-15.39,4.31,1.15,.69,1*s)
        shift(m['elements'][-1],-2.4,-.6)
    add('Head','Central fang','Upper lip',0,0,73.93,-16.47,.76,1.2,.94)
    separate(m)
    from mouth import offsets
    test=next(a for a in m['animations'] if a['name'].endswith('.rig_test'))
    angles={k['time']:k['data_points'][0]['x'] for k in test['animators'][groups['Jaw']['uuid']]['keyframes'] if k['channel']=='rotation'}
    for n in ('Jaw','MouthInterior'):
        for k in test['animators'][groups[n]['uuid']]['keyframes']:
            if k['channel']=='position':
                v=offsets(min(1,abs(float(angles[k['time']]))/28))[n+'.position']
                k['data_points']=[dict(zip('xyz',map(str,v)))]

def separate(m):
    # Test head-space overlaps only. The rest of the rig was fitted by build.py.
    from flicker import pairs
    from mouth import offsets
    head=next(g for g in m['groups'] if g['name']=='Head')
    def locate(items):
        for o in items:
            if isinstance(o,dict):
                if o['uuid']==head['uuid']:return o
                found=locate(o['children'])
                if found:return found
    node=locate(m['outliner'])
    def cubes(o):
        for ch in o['children']:
            if isinstance(ch,str):yield ch
            else:yield from cubes(ch)
    ids=set(cubes(node))
    sub=dict(m,outliner=[node],elements=[e for e in m['elements'] if e['uuid'] in ids])
    poses=[{'Jaw':[-a,0,0],**offsets(min(1,a/28))} for a in (0,7,14,21,26,28,42)]
    for _ in range(32):
        moves={}
        for pose in poses:
            for _,_,_,b,axis,sign,_ in pairs(sub,pose):
                moves[b['uuid'],axis,sign]=b
        if not moves:return
        for (_,axis,sign),e in moves.items():
            key='to' if sign>0 else 'from'
            e[key][axis]=round(e[key][axis]+sign*.115,5)
    raise ValueError('Head clearance did not converge')
