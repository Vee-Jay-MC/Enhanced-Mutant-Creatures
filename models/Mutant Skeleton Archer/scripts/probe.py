from storm import *
for init in [[160,90,-30,40],[145,85,-10,-55],[220,80,-45,45]]:
 res=least_squares(lambda a:np.r_[palm(fire|left(*a))-[3,51,7],.009*(a-init)],init)
 print(res.x,palm(fire|left(*res.x)),point(fire|left(*res.x),'Forearm_L'))
