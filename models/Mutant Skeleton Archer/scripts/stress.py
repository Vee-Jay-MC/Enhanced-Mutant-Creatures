import copy
from audit import *
s=open('scripts/rig.py',encoding='utf-8-sig').read()
exec(s[s.index('groups={'):s.index('def node')]+s[s.index('def pose'):s.index('poses=[')])
for angle in [35,65,95,120]:
 print(angle)
 test(dict(Shin_L=[-angle,0,0],Shin_R=[-angle,0,0],Forearm_L=[angle,0,0],Forearm_R=[angle-20,0,0],Skull=[0,angle*.55,0],Mandible=[-angle*.35,0,0],Chest=[angle*.23,0,0],Lumbar=[angle*.15,0,0],Hand_L=[-angle*.45,0,0],Foot_L=[angle*.35,0,0],Hand_R=[angle*.3,0,0]))
