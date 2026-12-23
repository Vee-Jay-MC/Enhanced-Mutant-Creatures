"""Fit the mouth mechanism, then sculpt the visor and jaw."""
import uuid
LIFT=6.85
HIDE=[0,8.0,3.1]

def install(m):
    groups={g['name']:g for g in m['groups']}
    from snarl import sculpt
    if 'MouthInterior' in groups:return sculpt(m)
    def find(items,k):
        for obj in items:
            if isinstance(obj,dict):
                if obj['uuid']==k:return obj['children']
                found=find(obj['children'],k)
                if found is not None:return found
    head,jaw=[find(m['outliner'],groups[n]['uuid']) for n in ('Head','Jaw')]
    def move(e,dy,dz=0):
        for key in ('from','to','origin'):
            if key in e:
                e[key][1]=round(e[key][1]+dy,5)
                e[key][2]=round(e[key][2]+dz,5)
    move(groups['Jaw'],LIFT)
    uid=str(uuid.uuid5(uuid.NAMESPACE_URL,'Mutant Enderman Four ArmsMouthInterior'))
    inside=[]
    head.append(dict(uuid=uid,children=inside))
    m['groups'].append(dict(name='MouthInterior',uuid=uid,rotation=[0,0,0],origin=groups['Jaw']['origin'][:]))
    for e in m['elements']:
        k=e['uuid']
        n=e['name']
        if n in ('Maw','Radiant palate','Mouth rear'):
            (head if k in head else jaw).remove(k)
            inside.append(k)
            if n=='Mouth rear':e['from'][1]+=.95
            move(e,*HIDE[1:])
        elif k in jaw:
            move(e,LIFT)
            if n=='Tooth':
                e['to'][1]=min(e['to'][1],groups['Jaw']['origin'][1]-2.2)
            if n=='Jaw floor':move(e,-.64,.65)
    groups['MouthInterior']=m['groups'][-1]
    finish(m,groups)
    sculpt(m)

def finish(m,groups):
    groups['MouthInterior']['origin']=groups['Head']['origin'][:]
    for e in m['elements']:
        n=e['name']
        if n=='Mouth lining':e['from'][1]+=3.55
        if n=='Jaw hinge':e['to'][1]-=.19
        if n=='Lower gum':e['to'][1]-=.07
        if n=='Jaw floor':
            for k in ('from','to','origin'):e[k][1]-=.39
        if n=='Fang' and abs(e['origin'][0])>4.6:e['from'][1]+=.38
    test=next(a for a in m['animations'] if a['name'].endswith('.rig_test'))
    track=test['animators'][groups['Jaw']['uuid']]
    for name in ('Jaw','MouthInterior'):
        dst=test['animators'].setdefault(groups[name]['uuid'],dict(name=name,type='bone',keyframes=[]))
        dst['keyframes']=[k for k in dst['keyframes'] if k['channel']!='position']
        for key in list(track['keyframes']):
            if key['channel']!='rotation':continue
            amount=min(1,abs(float(key['data_points'][0]['x']))/28)
            val=offsets(amount)[name+'.position']
            dst['keyframes'].append(dict(channel='position',time=key['time'],interpolation='linear',
                uuid=str(uuid.uuid5(uuid.NAMESPACE_URL,name+key['uuid'])),data_points=[dict(zip('xyz',map(str,val)))]))

def offsets(opening):
    return {'Jaw.position':[0,-(LIFT-2.55)*opening,0],
            'MouthInterior.position':[-v*opening for v in (0,4.9,.85)]}

