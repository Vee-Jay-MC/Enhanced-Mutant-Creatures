"""Contact sheet: python scripts/sheet.py OUT.jpg clip:t,t,t clip:t,t ... (each cell shows front three-quarter and side)."""
from pathlib import Path
import sys
sys.path.insert(0,'scripts')
src=Path('scripts/reel.py').read_text(encoding='utf-8-sig').split("order='")[0]
src=src.replace("float(k['data_points'][0][c])","(0 if 'query.' in k['data_points'][0][c] else float(k['data_points'][0][c]))")
src=src.replace("ctx.viewport=","at=[2,31,-12];span=92\n  ctx.viewport=")
exec(src)
dest=sys.argv[1];rows=[a.split(':') for a in sys.argv[2:]]
cells=[(n,float(t)) for n,ts in rows for t in ts.split(',')]
cols=4;w,h=480,270
sheet=Image.new('RGB',(cols*w,-(-len(cells)//cols)*h))
for i,(n,t) in enumerate(cells):
 im=frame(n,t,0,clips[n][0]);ImageDraw.Draw(im).text((640,20),f'{t:.3f}',fill='#fff',font=bold)
 sheet.paste(im.resize((w,h)),(i%cols*w,i//cols*h))
sheet.save(dest,quality=88)
