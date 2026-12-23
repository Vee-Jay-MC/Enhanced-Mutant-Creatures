from animate import *
from flicker import world
els=model['elements']
half=np.array([(np.array(e['to'])-e['from'])/2 for e in els])
def clusters():
    owners={}
    names={g['uuid']:n for n,g in groups.items()}
    def visit(items,owner='body'):
        for item in items:
            if isinstance(item,str):owners[item]=owner
            else:
                n=names[item['uuid']]
                visit(item['children'],n if n.startswith(('Arm','Thigh')) else owner)
    visit(model['outliner'])
    return np.array([owners[e['uuid']] for e in els])
owners=clusters()
# Shoulder sockets are deliberately buried under the upper plate.
owners[np.array([e['name'] in ('Shoulder joint','Pauldron 0') for e in els])]='body'
i,j=np.where(np.triu((owners[:,None]!=owners[None,:])&(owners[:,None]!='body')&(owners[None,:]!='body')))
def clearance(p):
    W=world(model,p)
    centers,axes=zip(*(W[e['uuid']] for e in els))
    C=np.array(centers)
    R=np.array(axes)
    size=np.einsum('ijk,ik->ij',abs(R),half)
    ground=(C-size)[:,1]
    # Broad phase followed by the 15 separating axes for each candidate.
    hit=np.all(abs(C[i]-C[j])<size[i]+size[j],axis=1)
    a,b=i[hit],j[hit]
    A=R[a].transpose(0,2,1)
    B=R[b].transpose(0,2,1)
    A,B=[X/np.linalg.norm(X,axis=2,keepdims=True) for X in (A,B)]
    cross=np.cross(A[:,:,None],B[:,None,:]).reshape(len(a),9,3)
    cross/=np.maximum(1e-12,np.linalg.norm(cross,axis=2,keepdims=True))
    axes=np.concatenate([A,B,cross],axis=1)
    def radius(idx):return np.einsum('ijk,ik->ij',abs(axes@R[idx]),half[idx])
    depth=radius(a)+radius(b)-abs(np.einsum('ijk,ik->ij',axes,C[a]-C[b]))
    depth[np.linalg.norm(axes,axis=2)<.5]=np.inf
    return ground.min(),max([(round(float(v),2),owners[l],els[l]['name'],owners[r],els[r]['name']) for v,l,r in zip(depth.min(axis=1),a,b) if v>.1],default=(0,))

def sample(clip,t):
    result={n:[0,0,0] for n in groups}
    result.update(offsets(0))
    for uid,anim in clip['animators'].items():
        name=anim['name']
        assert groups[name]['uuid']==uid
        for channel in ('position','rotation','scale'):
            keys=[k for k in anim['keyframes'] if k['channel']==channel]
            if not keys:continue
            times=[k['time'] for k in keys]
            assert times==sorted(set(times)) and 0<=times[0]<=times[-1]<=clip['length']
            key=name+('' if channel=='rotation' else '.'+channel)
            i=max(0,sum(x<=t for x in times)-1)
            j=min(i+1,len(keys)-1)
            # A split keyframe holds the incoming value first and the outgoing value last.
            a,b=[np.array([float(q[x]) for x in 'xyz']) for q in (keys[i]['data_points'][-1],keys[j]['data_points'][0])]
            result[key]=a if i==j else a+(b-a)*max(0,t-times[i])/(times[j]-times[i])
    return result

if __name__=='__main__':
    clips={a['name'].removeprefix(prefix):a for a in model['animations']}
    def matches(a,b):
        for k in a:assert np.allclose(a[k],b[k],atol=.001),k
    first={n:sample(clips[n],0) for n in durations}
    last={n:sample(clips[n],d) for n,d in durations.items()}
    for n in loops:matches(first[n],last[n])
    for n in ('walk','run'):
        matches(first['idle'],first[n+'_start'])
        matches(last[n+'_start'],first[n])
        matches(last[n],first[n+'_stop'])
        matches(last[n+'_stop'],first['idle'])
    for n in ('land_heavy','land_light'):
        matches(last['fall'],first[n])
        matches(last[n],first['idle'])
    matches(last['jump'],first['fall'])
    matches(last['aggro'],first['combat_idle'])
    matches(last['disengage'],first['idle'])
    print('Loop and transition checks passed')
    for n,d in durations.items():
        hits=[clearance(sample(clips[n],t)) for t in np.linspace(0,d,25)]
        floor=min(h[0] for h in hits)
        worst=max(h[1] for h in hits)
        print(n,round(float(floor),3),*worst)
        assert floor>-.12,n
