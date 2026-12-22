from pathlib import Path
src=Path('scripts/reel.py').read_text(encoding='utf-8-sig').split("order='")[0]
src=src.replace("if name!='look_at_target':","if name.endswith(('_upper','_fast','_quick')):").replace(' a=np.tile(np.eye(4)',''' if gait:
  data=lower[gait]
  u=clock%data['animation_length']
  for bone,chs in data['bones'].items():
   for channel,track in chs.items():
    v=np.array([np.interp(u,list(map(float,track)),[x[i] for x in track.values()]) for i in range(3)]) if isinstance(track,dict) else np.array(track)
    if channel=='rotation':r[names.index(bone)]+=v*[-1,-1,1]
    else:p[names.index(bone)]+=v*[-1,1,1]
 a=np.tile(np.eye(4)''').replace("ctx.viewport=","at=[3,32,-10 if not j else -21];span=78 if not j else 86\n  ctx.viewport=").replace("'MUTANT SKELETON ARCHER     /     '","((gait or 'standing').upper().replace('_',' ')+'     /     ')")
exec(src)
lower={k.split('.')[-1][:-6]:v for k,v in json.load(open('exports/moving_lower.animation.json'))['animations'].items()}
sheet=Image.new('RGB',(960,1080))
idx=0
for title,gaits,actions in [('Moving-fire',['strafe_left','run'],['aim_upper','shoot_upper','reload_upper','rapid_shot_upper','reload_upper']),('Quick-fire',[None],['shoot_quick','reload_fast'])]:
 proc=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s','1280x720','-r','60','-i','-','-c:v','libx264','-crf','16','-preset','veryfast','-pix_fmt','yuv420p','-movflags','+faststart','renders/'+title+'.mp4'],stdin=subprocess.PIPE)
 for gait in gaits:
  tick=0
  for i,n in enumerate(actions):
   d=clips[n][0]
   for f in range(round(60*d)):
    clock=tick/60
    im=frame(n,f/60,i+1,d)
    if (gait=='run' and tick in (26,34,61,74,118,135)) or (not gait and tick in (15,57)):
     sheet.paste(im.resize((480,270)),(idx%2*480,idx//2*270));idx+=1
    proc.stdin.write(im.tobytes());tick+=1
 proc.stdin.close();assert proc.wait()==0
sheet.save('renders/Moving-check.jpg')
