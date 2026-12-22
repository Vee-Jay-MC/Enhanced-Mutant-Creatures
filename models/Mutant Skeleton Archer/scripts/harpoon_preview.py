from pathlib import Path
src=Path('scripts/reel.py').read_text(encoding='utf-8-sig').split('def frame(')[0]
exec(src.replace("if name!='look_at_target':","if name.startswith('harpoon_'):").replace('names.index(parent)]','(names.index(parent) if parent in names else 79)]').replace('/2048','/tex.width'))
assets={}
for name in ('Harpoon','Chain'):
 folder=Path('../Mutant Skeleton '+name)
 obj=json.loads(next(folder.glob('*.bbmodel')).read_bytes())
 E.update({e['uuid']:e for e in obj['elements']+obj['groups']})
 tex=Image.open(next((folder/'textures').glob('*.png'))).convert('RGB')
 texture=ctx.texture(tex.size,3,tex.tobytes());texture.filter=(gl.NEAREST,gl.NEAREST)
 verts=[];mesh(obj['outliner'])
 assets[name]=(texture,ctx.vertex_array(prog,[(ctx.buffer(np.array(verts,'f').tobytes()),'3f 3f 2f 1f','pos','normal','uv','index')]))
def draw(name,p,axis,scale=1):
 z=axis/np.linalg.norm(axis);x=np.cross([0,1,0],z);x/=np.linalg.norm(x)
 M[-1,:3,:3]=np.stack([x,np.cross(z,x),z*scale],1);M[-1,:3,3]=p
 if name=="Harpoon":M[-1,:3,:3]=M[-1,:3,:3]@Rotation.from_euler("z",68,degrees=True).as_matrix()
 prog['bone'].write(M.transpose(0,2,1).astype('f').tobytes())
 tex,meshobj=assets[name];tex.use();meshobj.render()
def ease(v):
 v=np.clip(v,0,1);return v*v*(3-2*v)
proc=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s','1280x720','-r','60','-i','-','-c:v','libx264','-crf','16','-preset','veryfast','-pix_fmt','yuv420p','-movflags','+faststart','renders/Harpoon-chain.mp4'],stdin=subprocess.PIPE)
sheet=Image.new('RGB',(960,1080));sel=[37,53,78,92,167,185,209,262]
for f in range(282):
 clock=f/60;zipline=f>=198
 n,t=('shot',clock) if f<60 else ('reel',((f-60)%30)/60) if f<150 else ('yank',clock-2.5) if f<198 else ('zip',min(.9,clock-3.3))
 M=matrices('harpoon_'+n,t)
 if zipline:M[:,:3,3]+=[0,10*math.sin(math.pi*ease((t-.12)/.64)),-76*ease((t-.12)/.64)]
 fb.use();fb.clear(.834,.824,.792);ctx.enable(gl.DEPTH_TEST);ctx.viewport=(0,0,W,H)
 cam=camera(1.26,[4,34,-62],186);cam[1]*=W/H
 prog['cam'].write(cam.T.astype('f').tobytes());prog['bone'].write(M.transpose(0,2,1).astype('f').tobytes());atlas.use();vao.render()
 rail=(M[names.index('Crossbow')]@[15.2,5.47,-5.2,1])[:3]
 y=40+19*ease((clock-2.59)/.24)-48*ease((clock-2.88)/.17)
 goal=np.array([12.6,y,-143+55*np.clip((clock-.93)/1.57,0,1)+13*ease((clock-2.7)/.35)])
 if zipline:goal=np.array([12.6,44,-147])
 if .65<=clock<3.12 or zipline and t<.73:
  tip=goal if zipline else np.array([12.61,40.98,-52])+ease((clock-.65)/.24)*(goal-[12.61,40.98,-52])
  z=(rail-tip)/np.linalg.norm(rail-tip)
  draw('Harpoon',tip,z)
  length=np.linalg.norm(rail-tip)-30
  if length>0:
   count=max(1,round(length/8))
   for j in range(count):draw('Chain',rail-z*j*length/count,z,length/(count*8))
 ctx.copy_framebuffer(out,fb)
 img=Image.frombytes('RGB',(W,H),out.read(components=3,alignment=1)).transpose(Image.Transpose.FLIP_TOP_BOTTOM)
 dr=ImageDraw.Draw(img)
 X,Y=(cam@np.r_[goal,1])[:2];x,y=(X+1)*640,(1-Y)*360
 if zipline:dr.rectangle((x,76,x+22,632),fill='#595554')
 else:
  dr.rectangle((x+40,y-45,x+64,y+50),fill='#694531')
  for radius,col in [(62,'#382c23'),(56,'#b48353'),(45,'#ece0c5'),(35,'#924336'),(21,'#ece0c5'),(11,'#924336')]:
   dr.ellipse((x,y-radius,x+radius*1.25,y+radius),fill=col)
 dr.rectangle((0,0,W,65),fill='#202728')
 dr.text((28,13),'HARPOON   /   '+n.upper(),fill='#f4efe2',font=bold)
 dr.text((1250,24),'WALL ANCHOR' if zipline else 'SIMULATED TARGET',anchor='ra',fill='#a7d8d3',font=mono)
 if f in sel:
  i=sel.index(f);sheet.paste(img.resize((480,270)),(i%2*480,i//2*270))
 proc.stdin.write(img.tobytes())
proc.stdin.close();assert proc.wait()==0
sheet.save('renders/Harpoon-check.jpg')
