"""Repeat a real key and pointer gesture on the same car in a private Workshop.

From computer/, run python3 tools/verify/race/play.py after check.sh.
The comparison assumes the same Metal device and display settings.
"""
from hashlib import sha256
import os
from pathlib import Path
import subprocess
import sys
import tempfile

player = Path(sys.argv[1] if len(sys.argv)>1 else 'target/track/native/player').resolve()

def drive(root, name, x, wasm=False):
    panel, track = [root/(name+'-'+kind+'.bgra') for kind in ('panel','track')]
    env = dict(os.environ, HOME=str(root), TMPDIR=str(root), XDG_CACHE_HOME=str(root))
    env.pop('COMPUTER_PROJECT_DIR', None)
    env.pop('COMPUTER_EXECUTOR', None)
    if wasm:
        env['COMPUTER_EXECUTOR'] = 'wasm'
    log = subprocess.check_output([
        player, 'play', '--map','workshop','--headless','--quality','high',
        '--resolution','1600x900','--exec','angles 0 -22','--quit-after','120',
        '--key-at','22=8,1','--key-at','23=8,0',
        '--cursor-at',f'47={x},544','--button-at','50=1,1','--button-at','54=0,2',
        '--capture-at',f'68={panel}', '--key-at','78=41,1','--key-at','80=41,0',
        '--capture-bgra',track],env=env,text=True)
    assert ('boot wasmtime' if wasm else 'boot native') in log
    assert 'visible 1 faults 0' in log
    data = [path.read_bytes() for path in (panel,track)]
    assert all(len(v)==1600*900*4 for v in data)
    # Include only the racing surface, excluding Stitch on the wall.
    data[1] = data[1][360*6400:520*6400]
    print(name, *(sha256(v).hexdigest() for v in data))
    return data

with tempfile.TemporaryDirectory() as path:
    root=Path(path)
    hold=drive(root,'hold',696)
    attack=drive(root,'attack',1090)
    portable=[drive(root,'wasm-hold',696,True), drive(root,'wasm-attack',1090,True)]
    assert hold[0]!=attack[0]
    for local, other in zip((hold,attack), portable):
        assert local[0]==other[0], 'Inspector pixels differ'
        # Allow last-bit rounding in the rendered track. Reject
        # even one channel outside a single 8-bit quantization step.
        diff=[abs(a-b) for a,b in zip(local[1],other[1])]
        print('Track changed pixels',sum(any(diff[i:i+4]) for i in range(0,len(diff),4)),
              'of',len(diff)//4,'max channel difference',max(diff))
        assert max(diff)<=1
    def response(x,y):
        return {i//4 for i,(a,b) in enumerate(zip(x[1],y[1])) if abs(a-b)>35}
    changed=response(hold,attack)
    assert changed and changed==response(*portable)
    print('Identical Hold vs Attack response masks,',len(changed),'track pixels')
