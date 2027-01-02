#!/usr/bin/env python3
"""Exercise unreachable-in-practice counters in temporary, separately compiled variants."""
from pathlib import Path
from struct import pack
import os
import shutil
import subprocess
import tempfile

BASE = Path(__file__).resolve().parent
ROOT = Path(os.environ.get("INFERNODE_ROOT", BASE.parent / "toolchain/infernode")).resolve()
SOURCE = (BASE / "documents.b").read_text()


def packet(body):
    return pack("<I", len(body)) + body


def status(code=0, data=b""):
    return packet(pack("<i", code) + data)


def run(name, setup, cases):
    with tempfile.TemporaryDirectory(dir=BASE) as tmp:
        work = Path(tmp)
        for script in ["build.sh", "serve", "profiles.b", "guest.b", "bytes.b", "client.b"]:
            shutil.copy(BASE / script, work)
        anchor = "opens = array[8] of ref Cursor;"
        assert SOURCE.count(anchor) == 1
        (work / "documents.b").write_text(SOURCE.replace(anchor, anchor + "\n" + setup))
        env = dict(os.environ, INFERNODE_ROOT=str(ROOT))
        subprocess.run([work / "build.sh"], check=True, env=env)
        frames = b"".join(packet(q) for q, _ in cases)
        expected = b"".join(r for _, r in cases)
        out = subprocess.run([work / "serve"], input=frames, capture_output=True,
                             timeout=3, check=True, env=env)
        assert (out.stdout, out.stderr) == (expected, b""), (out, expected)
        print(name, "passed")


if __name__ == "__main__":
    notes = b"\x02\x07\x00notes"
    clock = b"\x02\x05\x00clock"
    run("u32 sign boundary", "lastid = 2147483647;", [
        (notes, status(0, pack("<I", 1 << 31))),
        (pack("<BI", 6, 1 << 31), status(0, b"\0"))])
    run("u32 exhaustion", "lastid = -2;", [
        (notes, status(0, pack("<I", 0xffffffff))),
        (clock, status(-7)),
        (pack("<BI", 7, 0xffffffff), status()),
        (notes, status(-7))])
    for end in [1 << 63, (1 << 64) - 1]:
        start = pack("<Q", end - 1)
        setup = "notes.revision = decode(array[] of {" + ",".join("byte %d" % n for n in start) + "});"
        setup += " clock.revision = notes.revision; clock.data = number(notes.revision, 8);"
        cases = [(notes, status(0, pack("<I", 1))), (clock, status(0, pack("<I", 2))),
                 (pack("<BIQ", 5, 1, end - 1) + b"x", status()),
                 (pack("<BI", 6, 2), status(0, b"\1")),
                 (pack("<BIQ", 5, 1, end) + b"x", status())]
        if end == (1 << 64) - 1:
            cases += [(pack("<BIQ", 5, 1, end) + b"y", status(-7))]
        cases += [(pack("<BI", 6, 2), status(0, b"\0")),
                  (pack("<BIQI", 4, 2, 0, 8), status(0, pack("<Q", end))),
                  (pack("<BIQI", 4, 1, 0, 8), status(0, b"x"))]
        run(f"u64 commit at {end}", setup, cases)
