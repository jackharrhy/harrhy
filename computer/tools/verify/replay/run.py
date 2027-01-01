"""Offline, aggregate-only measurements on two user-supplied files."""
import argparse
import json
import os
from pathlib import Path
import statistics
import subprocess
import tempfile
import time
import xml.etree.ElementTree as ET
import zipfile


def summary(path):
    with zipfile.ZipFile(path) as archive:
        root = ET.fromstring(archive.read('Song.xml'))
        return dict(patterns=len(root.findall('./PatternPool/Patterns/Pattern')),
                    orders=len(root.findall('.//SequenceEntry')),
                    mutes=len(root.findall('.//MutedTrack')),
                    effects=len(root.findall('.//EffectColumn')),
                    plugins=len(root.findall('.//AudioPluginDevice')),
                    samples=sum(s.lower().endswith(('.flac', '.wav')) for s in archive.namelist()))


def execute(args):
    start = time.perf_counter()
    p = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
    ms = (time.perf_counter() - start) * 1000
    if p.returncode:
        raise RuntimeError(f'{args[0]} exited with {p.returncode}: {p.stderr[-160:]!r}')
    return p.stdout.decode(errors='replace').splitlines(), ms


def convert(args):
    print('input', json.dumps(summary(args.xrns)), flush=True)
    with tempfile.TemporaryDirectory(dir='.') as temporary:
        directory = Path(temporary)
        for src, target in [(args.xm, 'module.xrns'), (args.xrns, 'test.dawproject'),
                            (directory / 'test.dawproject', 'roundtrip.xrns')]:
            dest = directory / target
            times = []
            for _ in range(args.repeat):
                dest.unlink(missing_ok=True)
                _, cost = execute([args.swift, src, '-o', dest])
                times.append(round(cost, 3))
            counts = summary(dest) if dest.suffix == '.xrns' else {}
            print(target, times, counts, flush=True)


def play(args):
    items = [('mpt', args.xm), ('xmp', args.xm), ('odin', args.xm),
             ('xrns', args.xrns), ('odin', args.xrns)]
    exe = Path('compare.exe' if os.name == 'nt' else 'compare').resolve()
    metrics = {}
    for lap in range(args.repeat):
        start = (lap * 2) % len(items)
        for engine, path in items[start:] + items[:start]:
            rows, _ = execute([exe, engine, path, str(args.seconds)])
            row, = [r for r in rows if r.startswith('RESULT ')]
            key = engine + path.suffix
            values = list(map(float, row.split()[1:]))
            metrics.setdefault(key, []).append(values)
            print(lap, key, row, flush=True)
    print('median load_ms mean_us p95_us p99_us max_us misses RMS peak active_blocks')
    for key in sorted(metrics):
        columns = list(zip(*metrics[key]))
        if any(min(c) != max(c) for c in columns[6:]):
            print('WARNING: signal metrics vary', key)
        print(key, *[statistics.median(col) for col in columns], flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--xm', type=Path, default=Path('test.xm'))
    parser.add_argument('--xrns', type=Path, default=Path('test.xrns'))
    parser.add_argument('--repeat', type=int, default=3)
    parser.add_argument('--seconds', type=int, default=180)
    parser.add_argument('--swift', help='Run conversion tests only with this xrnsdaw binary')
    options = parser.parse_args()
    (convert if options.swift else play)(options)
