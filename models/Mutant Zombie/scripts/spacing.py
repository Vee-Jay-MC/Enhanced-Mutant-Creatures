def separate_faces(M):
    # Move individual local bounds only. Keep pivots, UVs and texture data intact.
    from check_faces import scan
    E=M['elements']
    def adjust(i,j,sign,d):
        e=E[i]
        key='from' if sign<0 else 'to'
        e[key][j]+=sign*d
    def depth(i,d):
        for s in (-1,1): adjust(i,2,s,d)
    for i,e in enumerate(E):
        n=e['name']
        if n=='Frayed hem':
            adjust(i,2,1,.14)
            depth(i,.075 if i%2 else 0)
        elif n=='Trapezius':adjust(i,2,1,-.12)
        elif n=='Torn edge':
            if i==14:adjust(i,0,-1,-.09)
            depth(i,-.055 if i in (15,17,18) else 0)
        elif n=='Rib cavity':
            if i!=19:depth(i,.047)
        elif n=='Infected tissue':
            adjust(i,2,1,.11)
            adjust(i,0,-1,-.05)
        elif n=='Vertebra':
            depth(i,.095 if ((i-39)//5)%2 else 0)
            if i==69:adjust(i,1,-1,-.12)
        elif n=='Branch':
            depth(i,([.055,-.045,-.145,.055] if i<110 else [.15,.05,-.05,.15])[((i-74)%36)//6])
        elif i in (106,142):depth(i,-.11)
        elif n=='Foot':adjust(i,1,-1,-.25)
        elif n=='Thumb claw':adjust(i,2,-1,.09)
        elif n in ('Joint','Crook'):depth(i,-.055)
        elif n=='Lower lid':
            depth(i,.07)
            adjust(i,1,1,-.06)
        elif n=='Maw':adjust(i,1,1,-.08)
        elif n=='Jaw':adjust(i,2,-1,-.095)
        elif n=='Venom pool':adjust(i,2,1,.07)
        elif n=='Lip':adjust(i,2,1,.1)
    # Resolve remaining parallel surfaces in either rotation convention.
    for step in range(12):
        pending={}
        for order in ('xyz','zyx'):
            for a,b,d,v,t in scan(M,.035,order):
                if t>0 or d<.0001:
                    pending[b]=-.082
        if not pending:return
        for (i,j,sign),delta in pending.items():
            e=E[i]
            assert e['to'][j]-e['from'][j]>.18,(i,j)
            adjust(i,j,sign,delta)
    raise ValueError("Unresolved coincident surfaces")

