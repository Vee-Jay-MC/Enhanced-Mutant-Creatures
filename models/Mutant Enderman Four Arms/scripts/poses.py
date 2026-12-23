"""Extreme poses that exercise every joint; values add to the rest rotation.

Limb bones are aligned to the limb, so X is always the hinge: +X swings an arm,
elbow or hip forward; -X bends knees, opens the jaw and curls fingers inward.
"""
def each(**kw):
    out={}
    for k,v in kw.items():
        for s,L in ((1,'R'),(-1,'L')):out[k+L]=[v[0],v[1]*s,v[2]*s]
    return out
def hand(tag,curl,thumb=None,spread=0):
    out={}
    for s,L in ((1,'R'),(-1,'L')):
        for i in (1,2,3):
            for part,k in (('',1),('Mid',1.15),('Tip',.8)):
                out[f'Finger{tag}{L}{i}{part}']=[-curl*k,0,(i-2)*spread*s if not part else 0]
        t=curl*.6 if thumb is None else thumb
        out[f'Thumb{tag}{L}']=[-t,0,0];out[f'Thumb{tag}{L}Tip']=[-t,0,0]
    return out
POSES={
 'fists':{**hand('Upper',75),**hand('Lower',75),**each(ForearmUpper=[95,0,0],ForearmLower=[80,0,0],HandUpper=[-20,0,0],HandLower=[-20,0,0])},
 'claws':{**hand('Upper',28,20,14),**hand('Lower',-12,-10,14),**each(ArmUpper=[70,0,35],ArmLower=[35,0,15],ForearmUpper=[50,20,0],
   ForearmLower=[60,-20,0],HandUpper=[25,0,15],HandLower=[35,0,-15],PauldronUpper=[-25,0,-10],ClavicleUpper=[0,0,10]),
   'Jaw':[-28,0,0],'Head':[14,20,0],'Neck':[8,10,0],'Chest':[-12,10,0],'Spine':[-8,8,0]},
 'crouch':{**each(Thigh=[75,8,6],Shin=[-100,0,0],Foot=[28,0,0],Toe=[0,0,0],Kneeguard=[25,0,0],ForearmUpper=[70,0,0],ForearmLower=[90,0,0],Tasset=[8,0,6]),
   'ApronFront':[70,0,0],'ApronBack':[-12,0,0],'Spine':[-20,0,0],'Chest':[-20,0,0],'Neck':[15,0,0],'Head':[20,0,0]},
 'stride':{'ThighR':[40,0,0],'ShinR':[-20,0,0],'ThighL':[-30,0,0],'ShinL':[-40,0,0],'FootL':[-15,0,0],'ToeL':[30,0,0],
   'ArmUpperR':[-40,0,0],'ArmUpperL':[45,0,0],'ArmLowerR':[35,0,0],'ArmLowerL':[-30,0,0],'ForearmUpperL':[40,0,0],'ForearmUpperR':[30,0,0],
   'ApronFront':[25,0,0],'ApronBack':[-25,0,0],'Pelvis':[0,8,0],'Chest':[0,-14,0]},
 'roar':{'Jaw':[-42,0,0],'Head':[25,0,8],'Neck':[15,0,0],'Chest':[12,0,0],'Spine':[8,0,0],**hand('Upper',20,None,10),**hand('Lower',20,None,10),
   **each(ArmUpper=[20,0,55],ArmLower=[10,0,35],ForearmUpper=[35,0,0],ForearmLower=[35,0,0])}}
