"""Time short public test cases without dropping a two-second warm-up."""
from pathlib import Path
import csv
import os
import random
import subprocess

root = Path(__file__).resolve().parent
exe = 'probe.exe' if os.name == 'nt' else 'probe'
with (root/'probes.csv').open('x', newline='') as out:
    w = csv.writer(out, lineterminator='\n')
    w.writerow('input lap case blocks active mean_us p99_us status'.split())
    for f in sorted((root/'inputs').iterdir()):
        if f.suffix not in ('.xm', '.xrns'):
            continue
        reference = None
        cases = ['before','current','split']
        if f.suffix == '.xm':
            cases.append('xmp')
        for lap in range(5):
            for case in random.Random(f.name+str(lap)).sample(cases, len(cases)):
                wd = root/('current' if case == 'xmp' else case)
                cmd = [str(wd/exe), 'xmp' if case == 'xmp' else 'odin', str(f)]
                r = subprocess.run(cmd, cwd=wd, text=True, capture_output=True, timeout=20)
                if r.returncode:
                    w.writerow([f.name,lap,case,0,0,'','',r.returncode])
                    continue
                blocks, active, mean, p99, digest = r.stdout.strip().splitlines()[-1].split()
                if case != 'xmp':
                    if reference is None:
                        reference = (blocks,digest)
                    if reference != (blocks,digest):
                        raise RuntimeError('PCM mismatch '+f.name)
                w.writerow([f.name,lap,case,blocks,active,mean,p99,0])
        print(f.name, 'matched' if reference else 'no output', flush=True)
        out.flush()
print('done')
