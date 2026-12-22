from floor import *
an=next(a for a in m['animations'] if a['name'].endswith('.death'))
for time in [.83,1.46]:
 p=pose(an,time)
 p.update(Thigh_R=[33,0,0],Thigh_L=[29,0,0],Shin_R=[-122,0,0],Shin_L=[-118,0,0],Foot_L=[-55,0,0],Foot_R=[-55,0,0])
 p['@Pelvis']=[0,-14,-3]
 if time==1.46:
  p.update(UpperArm_R=[12,0,53],Forearm_R=[-36,0,0],UpperArm_L=[12,0,-52],Forearm_L=[-15,0,0],Skull=[7,21,-12],Armor_R=[0,0,-20],Armor_L=[0,0,21])
 print(time,sorted(floor(p).items(),key=lambda x:x[1])[:24])
