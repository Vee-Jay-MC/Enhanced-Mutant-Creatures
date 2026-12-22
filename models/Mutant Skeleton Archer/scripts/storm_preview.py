from pathlib import Path
src=Path('scripts/reel.py').read_text(encoding='utf-8-sig').split("order='")[0]
src=src.replace("float(k['data_points'][0][c])","(0 if 'query.' in k['data_points'][0][c] else float(k['data_points'][0][c]))").replace("a=np.tile(np.eye(4)","if n.endswith('_loop'):r[names.index('Lumbar'),2]=.65*math.sin(math.radians(clock*165))*math.sin(math.radians(t*1200))**2\n a=np.tile(np.eye(4)").replace("ctx.viewport=","at=[3,31,-11] if not j else [0,31,-20];span=78 if not j else 84\n  ctx.viewport=").replace("(.22,1.38)","(.39,1.42)")
exec(src)
fps=60
proc=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s','1280x720','-r','60','-i','-','-c:v','libx264','-crf','16','-preset','veryfast','-pix_fmt','yuv420p','-movflags','+faststart','renders/Bolt-storm.mp4'],stdin=subprocess.PIPE)
sheet=Image.new('RGB',(1024,3*288));sel=[54,58,63,67,82,144]
for f in range(186):
 clock=f/60
 n,t,i=('start',clock,1) if f<54 else ('loop',((f-54)%18)/60,2+(f-54)//18) if f<126 else ('end',(f-126)/60,6)
 k='bolt_storm_'+n
 im=frame(k,t,i,clips[k][0])
 if f in sel:
  a=sel.index(f);sheet.paste(im.resize((512,288)),(a%2*512,a//2*288))
 proc.stdin.write(im.tobytes())
proc.stdin.close();assert proc.wait()==0
sheet.save('renders/Bolt-storm-check.jpg')
