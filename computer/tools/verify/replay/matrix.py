"""Native, offline. Run in a staged target directory with before/ and both inputs."""
import ctypes as ct
import hashlib
import os
from pathlib import Path
import subprocess
import sys

CASES = (
    ('old', 'odin', 'xm'), ('fast', 'odin', 'xm'), ('import', 'odin', 'xm'),
    ('scope', 'odin', 'xm'), ('libxmp', 'xmp', 'xm'), ('openmpt', 'mpt', 'xm'),
    ('old-xrns', 'odin', 'xrns'), ('fast-xrns', 'odin', 'xrns'),
)


def digest(ext):
    suffix = {'darwin': 'dylib', 'linux': 'so', 'win32': 'dll'}[sys.platform]
    lib = ct.CDLL(str(Path('graph.' + suffix).resolve()))
    lib.bench_open.argtypes = (ct.c_char_p, ct.c_ssize_t, ct.c_int)
    data = Path(sys.argv[2]).read_bytes()
    if lib.bench_open(data, len(data), int(ext == 'xm')) != 1:
        raise RuntimeError('open failed')
    block = (ct.c_float * 256)()
    h = hashlib.sha256()
    for i in range(375 * 1200):
        ok = lib.bench_render(block)
        h.update(block)
        if not ok:
            print(i + 1, h.hexdigest())
            return
    raise RuntimeError('no end of song')


def run():
    files = {ext: str(Path('test.' + ext).resolve()) for ext in ('xm', 'xrns')}
    exe = 'compare.exe' if os.name == 'nt' else './compare'
    suffix = {'darwin': 'dylib', 'linux': 'so', 'win32': 'dll'}[sys.platform]
    lib = Path('graph.' + suffix)
    if lib.read_bytes() == (Path('before') / lib).read_bytes():
        raise RuntimeError('identical benchmark binaries')
    reference = {}
    for lap in range(3):
        offset = 3 * lap
        for name, engine, ext in CASES[offset:] + CASES[:offset]:
            wd = 'before' if name.startswith('old') else '.'
            env = os.environ.copy()
            env.pop('REPLAY_LIVE', None)
            env.pop('REPLAY_IMPORT_XMP', None)
            if name == 'import':
                env['REPLAY_IMPORT_XMP'] = '1'
            if name == 'scope':
                env['REPLAY_LIVE'] = '1'
            if lap == 0 and engine == 'odin':
                command = [sys.executable, str(Path(__file__).resolve()), ext, files[ext]]
                signal = subprocess.check_output(command, env=env, cwd=wd, timeout=120)
                if signal != reference.setdefault(ext, signal):
                    raise RuntimeError('PCM changed in ' + name)
                print('PCM OK', name, flush=True)
            args = [str((Path(wd) / exe).resolve()), engine, files[ext], '180']
            output = subprocess.check_output(args, env=env, cwd=wd, timeout=120, text=True)
            result, = [s for s in output.splitlines() if s.startswith('RESULT ')]
            print(lap, name, result, flush=True)


if __name__ == '__main__':
    if len(sys.argv) > 1:
        digest(sys.argv[1])
    else:
        run()
