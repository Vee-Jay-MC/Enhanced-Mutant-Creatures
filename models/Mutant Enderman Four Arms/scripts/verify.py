from pathlib import Path
import base64, json
from PIL import Image
root=Path(__file__).resolve().parents[1]
m=json.loads(next(root.glob('*.bbmodel')).read_text())
tex=m['textures'][0]
data=(root/tex['relative_path']).read_bytes()
assert data==base64.b64decode(tex['source'].split(',')[1])
im=Image.open(root/tex['relative_path'])
assert im.size==(tex['uv_width'],tex['uv_height'])
im.verify()
ids={e['uuid'] for e in m['elements']}
bones={g['uuid'] for g in m['groups']}
assert len(ids)==len(m['elements']) and len(bones)==len(m['groups'])
def walk(items):
    for n in items:
        if isinstance(n,str):ids.remove(n)
        else:
            bones.remove(n['uuid'])
            walk(n['children'])
walk(m['outliner'])
assert not ids and not bones
for e in m['elements']:
    assert all(a<b for a,b in zip(e['from'],e['to']))
    assert len(e['faces'])==6
    for f in e['faces'].values():
        a,b,c,d=f['uv']
        assert a!=c and b!=d and f['texture']==0
        assert all(0<=k<=512 for k in f['uv'])
print('Rig, face UVs, cube dimensions, embedded texture and PNG verified.')
