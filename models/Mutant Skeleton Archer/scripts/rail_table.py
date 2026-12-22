"""Rail exit (right, up, forward) per game tick for HARPOON_CFG in archer.js. Run after the pipeline."""
from validate_clips import *
for name,clip_,ticks in [('shot','harpoon_shot',range(13,21)),('reel','harpoon_reel',range(10)),('yank','harpoon_yank',range(12))]:
 tr=tracks(clip_)
 rows=[(point(at(tr,t/20),'Crossbow',(0,5.47-19.13333,-5.2))*[1,1,-1]).round(2).tolist() for t in ticks]
 print(f'    {name}:'+json.dumps(rows,separators=(',',':'))+',')
