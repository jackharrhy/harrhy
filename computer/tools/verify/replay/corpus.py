"""Compare staged before/current/split native builds with trusted local XM and XRNS inputs."""
import csv
import ctypes as ct
import hashlib
import os
from pathlib import Path
import random
import subprocess
import sys

ROOT = Path(__file__).resolve().parent
EXE = 'compare.exe' if os.name == 'nt' else 'compare'
EXT = {'darwin':'dylib', 'linux':'so', 'win32':'dll'}[sys.platform]
BUILDS = ('before', 'current', 'split')


def digest(path, seconds):
    dll = ct.CDLL(str(Path('graph.' + EXT).resolve()))
    dll.bench_open.argtypes = (ct.c_char_p, ct.c_ssize_t, ct.c_int)
    data = path.read_bytes()
    if not dll.bench_open(data, len(data), path.suffix == '.xm'):
        raise RuntimeError('open failed')
    buf = (ct.c_float * 256)()
    h = hashlib.sha256()
    for _ in range(seconds * 375):
        if not dll.bench_render(buf):
            raise RuntimeError('premature stop')
        h.update(buf)
    print(h.hexdigest())


def run(long=False):
    durations = {'e1.xm': 229, 'mini.xm': 62, 'original.xrns': 90}
    env = os.environ.copy()
    env.pop('REPLAY_IMPORT_XMP', None)
    env.pop('REPLAY_LIVE', None)
    files = sorted(f for f in (ROOT/'inputs').iterdir() if f.suffix in ('.xm', '.xrns'))
    if long:
        files = [ROOT/'inputs'/name for name in durations]
    with (ROOT/('long.csv' if long else 'result.csv')).open('x', newline='') as log:
        w = csv.writer(log, lineterminator='\n')
        w.writerow('input lap case seconds load_ms mean_us p95_us p99_us max_us late rms peak active'.split())
        for f in files:
            xm = f.suffix == '.xm'
            seconds = durations[f.name] if long else (24 if xm else 12)
            digests = []
            for build in BUILDS:
                command = [sys.executable, str(Path(__file__).resolve()), str(f), str(seconds)]
                digests.append(subprocess.check_output(command, cwd=ROOT/build, env=env, timeout=45))
            if len(set(digests)) != 1:
                raise RuntimeError('PCM discrepancy in '+f.name)
            print('exact', f.name, flush=True)
            cases = list(BUILDS)+(['xmp', 'mpt'] if xm else ['xrns'])
            for lap in range(7 if long else 5):
                for case in random.Random(str(343+lap)+f.name).sample(cases, len(cases)):
                    wd = ROOT/(case if case in BUILDS else 'current')
                    cmd = [str(wd/EXE), 'odin' if case in BUILDS else case, str(f), str(seconds)]
                    r = subprocess.run(cmd, cwd=wd, env=env, text=True, capture_output=True, timeout=45)
                    result = [s.split()[1:] for s in r.stdout.splitlines() if s.startswith('RESULT ')]
                    if r.returncode or len(result)!=1:
                        print('failed', f.name, case, r.returncode, r.stderr[:80], flush=True)
                        continue
                    w.writerow([f.name,lap,case,seconds,*result[0]])
                    log.flush()
    print('done', flush=True)


if __name__ == '__main__':
    if len(sys.argv) == 3:
        digest(Path(sys.argv[1]), int(sys.argv[2]))
    else:
        run(sys.argv[1:] == ["--long"])
