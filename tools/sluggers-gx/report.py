"""Check a completed trial from its sender, SSH and receiver logs."""

import re
import json
import argparse
from pathlib import Path


def rows(log, prefix):
    return [
        line.split()[1:] for line in log.splitlines() if line.startswith(prefix + " ")
    ]


def report(folder):
    sender, viewer = [
        (folder / f).read_text(errors="replace") for f in ["run.log", "viewer.log"]
    ]
    ssh = (folder / "ssh.log").read_text() if (folder / "ssh.log").exists() else None
    frames = rows(sender, "GX")
    initial = int(frames.pop(0)[1])
    rx, plays = rows(viewer, "RX"), rows(viewer, "PLAY")
    n = len(frames)
    assert n and n == len(rx) == len(plays)
    for i, (s, r, p) in enumerate(zip(frames, rx, plays)):
        assert int(s[0]) == int(r[0]) == int(p[0]) == i
    assert "verified=1" in sender and "CPU handoff" in sender
    end = rows(sender, "FINAL")
    assert len(end) == 1
    info = dict(part.split("=") for part in rows(viewer, "END")[0])
    assert int(info["frames"]) == int(info["presents"]) == n
    assert int(info["nonzero"]) > 0
    assert rows(viewer, "DRAWABLE") and all(
        a == ["3840", "2160"] for a in rows(viewer, "DRAWABLE")
    )
    gx = sum(int(s[2]) for s in frames) + initial + 4
    opus = sum(int(s[3]) for s in frames)
    assert gx + opus == int(rx[-1][2]) + 4
    ssh_down = (
        int(re.search(r"Transferred: sent \d+, received (\d+) bytes", ssh).group(1))
        if ssh
        else None
    )
    if not ssh:
        network = json.loads((folder / "network.json").read_text())
        assert network["payload_bytes"] == gx + opus

    def metrics(x):
        x = sorted(x)
        return dict(
            p50=x[len(x) // 2],
            p95=x[len(x) * 95 // 100],
            p99=x[len(x) * 99 // 100],
            max=x[-1],
        )

    def mbps(num):
        return round(num * 8 / seconds / 1e6, 4)

    seconds = n * 1001 / 60000
    rates = [int(x[2]) + int(x[3]) for x in frames]
    rates[0] += initial
    costs = [0]
    for x in rates:
        costs.append(costs[-1] + x)
    delays = [float(v[1]) / 1000 - i * 1001 / 60000 for i, v in enumerate(rx)]
    intervals = [float(b[1]) - float(a[1]) for a, b in zip(plays, plays[1:])]

    # A client running at 59.94 Hz has 5 s of credit plus whatever the
    # narrow link has managed to deliver since the console produced frame 0.
    def reserve(bps):
        finish = 0.0
        worst = 0.0
        for i, size in enumerate(rates):
            t = i * 1001 / 60000
            finish = max(finish, t) + 8 * size / bps
            worst = max(worst, finish - t)
        return round(worst, 4)

    return dict(
        buffer_needed_at_4700kbps_s=reserve(4700000),
        buffer_needed_at_5Mbps_s=reserve(5000000),
        result=end[0],
        frames=n,
        nominal_s=seconds,
        sender_s=float(frames[-1][1]) / 1000,
        played_s=float(plays[-1][1]) / 1000,
        pcm_s=int(info["samples"]) / 48000,
        cpu_verified=True,
        queue_empty=int(info["dry"]),
        gx_bytes=gx,
        audio_bytes=opus,
        ssh_down_bytes=ssh_down,
        gx_mbps=mbps(gx),
        audio_mbps=mbps(opus),
        combined_mbps=mbps(gx + opus),
        with_ssh_mbps=mbps(ssh_down) if ssh else None,
        sender_fps=round(n * 1000 / float(frames[-1][1]), 3),
        average_during_receive_mbps=round((gx + opus) * 8 / float(rx[-1][1]) / 1000, 3),
        late_fraction=round(sum(t > 5 for t in delays) / n, 4),
        peak_300_mbps=max(
            (costs[i] - costs[i - 300]) * 8 / 5005000 for i in range(300, n + 1)
        ),
        max_ready_s=max(delays),
        late_at_five_s=sum(t > 5 for t in delays),
        encode_ms=metrics(float(x[6]) for x in frames),
        play_interval_ms=metrics(intervals),
        peak_pose_bytes=max(int(x[9]) for x in frames),
        peak_matrix_bytes=max(int(x[10]) for x in frames),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    print(json.dumps(report(parser.parse_args().folder), indent=2))
