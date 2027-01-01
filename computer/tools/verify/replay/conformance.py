"""Run the pinned, locally supplied engineering cases without fetching media."""
import csv
import hashlib
import io
import re
import subprocess
import sys
from pathlib import Path


def check(probe, folder, reference, case):
    path = folder / case["input"]
    if hashlib.sha256(path.read_bytes()).hexdigest() != case["sha256"]:
        raise ValueError("unexpected input digest")
    xm = path.suffix == ".xm"
    command = [probe, path] + ([reference] if xm else [])
    result = subprocess.run(command, capture_output=True, text=True, timeout=60)
    if result.returncode:
        raise ValueError(result.stderr.strip())
    banks = list(csv.DictReader(io.StringIO(result.stdout)))
    if [b["bank"] for b in banks] != ["pcm16", "compact"]:
        raise ValueError("missing bank results")
    a, b = banks
    for key in ("frames", "rows", "ticks", "voices_started", "voice_drops"):
        if a[key] != b[key]:
            raise ValueError(f"bank mismatch in {key}")
    if int(a["frames"]) < 1 or int(a["voice_drops"]):
        raise ValueError("empty render or dropped voices")
    if (float(a["peak"]) == 0) != (path.name == "DelayCombination.xm"):
        raise ValueError("unexpected presence or absence of signal")
    # The probe checks every row start and final duration against libopenmpt.
    # Track waveform fidelity separately. These thresholds cover retrigger bugs.
    audio = re.search(r"waveform cosine (\S+)", result.stderr)
    floor = {"E90.xm": 0.99, "PatternDelay-NoteDelay.xm": 0.96}.get(path.name)
    if floor and (not audio or not float(audio[1]) >= floor):
        raise ValueError("XM retrigger waveform diverged")
    if xm and "libopenmpt frames" not in result.stderr:
        raise ValueError("no reference timing comparison")
    print(path.name, a["frames"], "frames", "cosine " + audio[1] if audio else
          ("silent" if xm else "bank comparison only"))


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit("usage: conformance.py PROBE INPUT_DIRECTORY LIBOPENMPT")
    files = Path(__file__).with_name("probe-sources.tsv")
    failed = 0
    with files.open() as stream:
        for row in csv.DictReader(stream, delimiter="\t"):
            try:
                check(sys.argv[1], Path(sys.argv[2]), sys.argv[3], row)
            except (ValueError, OSError, subprocess.TimeoutExpired) as error:
                print(row["input"], error, file=sys.stderr)
                failed += 1
    if failed:
        sys.exit(f"{failed} conformance cases failed")
