"""Private Mac conformance run. Only replay trusted local captures."""

import argparse
import os
import re
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
COMPUTER = HERE.parents[1] / "computer"
PAGE = 32768
WARM = 8


def samples(log, start):
    frames = {}
    for line in log.splitlines():
        if line.startswith(("PIXEL ", "PCM ")):
            kind, at, count, crc = line.split()
            key = (kind, int(at))
            if key[1] < start:
                continue
            if key in frames:
                raise ValueError(f"Duplicate {key}")
            frames[key] = (int(count), crc)
    return frames


def compare(original, resumed, start):
    expected = samples(original, start)
    actual = samples(resumed, start)
    count = int(re.search(r"END frames=(\d+)", original)[1]) - start
    if count < 2:
        raise ValueError("Choose a checkpoint earlier in the recording")
    for kind in ("PIXEL", "PCM"):
        keys = {(kind, i) for i in range(start, start + count)}
        if keys != {k for k in expected if k[0] == kind}:
            raise ValueError(f"Incomplete reference {kind} checksums")
        if kind == "PIXEL":
            if any(expected[k][0] != 3840 * 2160 * 4 for k in keys):
                raise ValueError("Reference was not a 4K drawable")
            if len({expected[k][1] for k in keys}) < 2:
                raise ValueError("Reference image was static")
        if kind == "PCM" and not any(expected[k][0] for k in keys):
            raise ValueError("Reference audio missing")
    differences = [k for k in sorted(expected.keys() | actual.keys())
                   if expected.get(k) != actual.get(k)]
    if differences:
        raise ValueError(f"{len(differences)} mismatched records, first {differences[:5]}")
    return count


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("receiver", type=Path)
    parser.add_argument("recording", type=Path)
    parser.add_argument("projection", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--frame", type=int, default=1200)
    args = parser.parse_args()
    boundary = args.frame - WARM
    if boundary < 1:
        parser.error("insufficient warm-up")
    os.umask(0o077)
    out = args.output.resolve()
    out.mkdir(mode=0o700)
    receiver = args.receiver.resolve()
    indexed = out / "indexed.gx"
    suffix = out / "suffix.gx"
    env = {k: v for k, v in os.environ.items() if not k.startswith("GX_") and k not in
           {"REPLAY_SSH", "FAST", "CHECK_IMAGE"}}
    env.update(GX_RESTART=str(boundary), GX_CHECKPOINT=str(boundary),
               GX_PROOF="1", GX_PROOF_FROM=str(args.frame), GX_PROVIDER="1", LEAD="0")
    with args.recording.open("rb") as source, indexed.open("xb") as target:
        subprocess.run([receiver, "--repack"], stdin=source, stdout=target,
                       check=True, cwd=out, env=env)

    def play(name, stream, resume=False):
        log = out / (name + ".log")
        active = env.copy()
        if name == "reference":
            del active["GX_CHECKPOINT"]
            del active["GX_RESTART"]
        if resume:
            active["GX_RESUME"] = "1"
        with log.open("xb") as errors:
            subprocess.run(["sh", HERE / "watch.sh", receiver], cwd=out, stdin=stream,
                           env=active,
                           stdout=subprocess.DEVNULL, stderr=errors, check=True)
        return log.read_text()

    with args.recording.open("rb") as source:
        reference = play("reference", source)
    with indexed.open("rb") as source:
        original = play("save", source)
    compare(reference, original, args.frame)
    anchor = re.search(r"CHECKPOINT save frame=(\d+) offset=(\d+).*", original)
    if not anchor or int(anchor[1]) != boundary:
        raise ValueError("Missing anchor")
    print(re.search(r"CHECKPOINT pause .*", original)[0])
    print(anchor[0], flush=True)
    offset = int(anchor[2])
    # Only the sender and the verification harness have the original.
    # The new process is given the suffix after the grant and digest checks.
    subprocess.run(["node", "tools/verify/resources/replay.mjs", args.projection.resolve(),
                    indexed, str(offset // PAGE), suffix], check=True, cwd=COMPUTER, env=env)
    with suffix.open("rb") as source:
        source.seek(offset % PAGE)
        resumed = play("restore", source, True)
    print(re.search(r"CHECKPOINT restore .*", resumed)[0])
    print("PASS matching 4K and PCM checksums on", compare(reference, resumed, args.frame),
          "frames after", WARM, "warm-up frames")


if __name__ == "__main__":
    main()
