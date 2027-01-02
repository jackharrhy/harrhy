"""Check a completed trial from its sender, SSH and receiver logs."""

import re
import json
import argparse
from pathlib import Path


def rows(log, prefix):
    return [
        line.split()[1:] for line in log.splitlines() if line.startswith(prefix + " ")
    ]


def terminal(rows):
    return len(rows) == 1 and bool(set(rows[0]) & {"state=09", "state=0e", "state=1b"})


def capture(sender):
    frames = rows(sender, "GX")
    assert frames and frames[0][0] == "header"
    initial = int(frames.pop(0)[1])
    assert frames and all(int(frame[0]) == i for i, frame in enumerate(frames))
    assert "verified=1" in sender and "CPU handoff" in sender
    end = rows(sender, "FINAL")
    assert terminal(end)
    gx = sum(int(s[2]) for s in frames) + initial + 4
    opus = sum(int(s[3]) for s in frames)
    return frames, end, gx, opus, initial


def playback(viewer, n, size):
    rx, plays = rows(viewer, "RX"), rows(viewer, "PLAY")
    assert n >= 2 and n == len(rx) == len(plays)
    for i, (r, p) in enumerate(zip(rx, plays)):
        assert int(r[0]) == int(p[0]) == i
    finished = rows(viewer, "END")
    assert len(finished) == 1
    info = dict(part.split("=") for part in finished[0])
    assert int(info["frames"]) == int(info["presents"]) == n
    assert int(info["nonzero"]) > 0
    sizes = rows(viewer, "DRAWABLE")
    if sizes:
        assert all(a == ["3840", "2160"] for a in sizes)
    else:
        targets = rows(viewer, "METAL")
        assert targets and all(a[-2:] == ["target", "3840x2160"] for a in targets)
    assert size == int(rx[-1][2]) + 4
    return rx, plays, info


def room_report(viewer):
    # The operator forwards only the station receipt from the private sender.
    # The meter counts encrypted datagrams in both directions on the first hop.
    receipts = rows(viewer, "GX_CAPTURE")
    results = rows(viewer, "FINAL")
    assert len(receipts) == 1 and terminal(results)
    frames, gx, audio, duration = receipts[0]
    n, size = int(frames), int(gx) + int(audio)
    rx, plays, info = playback(viewer, n, size)
    samples = 0
    for r, p in zip(rx, plays):
        count = int(r[3])
        assert count >= 0 and count % 960 == 0
        samples += count
        assert int(p[2]) == samples
    assert samples > 0 and samples == int(info["samples"])
    assert rows(viewer, "Provider") == [["drops", "image=0", "audio=0"]]
    assert f"PASS verified room replay {size} bytes in " in viewer
    meters = [json.loads(line.removeprefix("Publisher UDP ")) for line in viewer.splitlines()
              if line.startswith("Publisher UDP ")]
    assert len(meters) == 1
    m = meters[0]
    assert m["sent"] >= size and m["received"] > 0 and m["elapsedMs"] > 0
    times = [float(p[1]) for p in plays]
    # The decoder and playback threads log to the same stream, but their
    # clocks start at different instants. Compare order across the two,
    # and use only the playback clock to measure presentation gaps.
    events = viewer.splitlines()
    decoded = [i for i, line in enumerate(events) if line.startswith("RX ")]
    presented = [i for i, line in enumerate(events) if line.startswith("PLAY ")]
    intervals = [b - a for a, b in zip(times, times[1:])]
    holds = [i for i, gap in enumerate(intervals, 1) if gap > 100]
    ready = sum(decoded[i] < presented[i-1] for i in holds)
    gaps = sorted(intervals)
    assert gaps[0] >= 0
    seconds = n * 1001 / 60000
    return dict(
        result=results[0], frames=n, nominal_seconds=round(seconds, 3),
        played_seconds=round(times[-1]/1000, 3),
        playback_drift_seconds=round((times[-1] - times[0])/1000 - (n-1)*1001/60000, 3),
        sender_seconds=round(float(duration)/1000, 3),
        gx_bytes=int(gx), audio_bytes=int(audio),
        nominal_mbps=round(size*8/seconds/1e6, 4),
        publisher_udp=m,
        nominal_udp_mbps=round(m["sent"]*8/seconds/1e6, 4),
        observed_udp_mbps=round(m["sent"]*8/m["elapsedMs"]/1000, 4),
        peak_second_udp_mbps=round(m["peakSecond"]*8/1e6, 4),
        gap_p99_ms=round(gaps[len(gaps)*99//100], 3),
        gap_max_ms=round(gaps[-1], 3),
        gaps_over_100ms=len(holds),
        gaps_already_decoded=ready,
        gaps_not_yet_decoded=len(holds)-ready,
        samples=samples,
    )


def report(folder):
    sender, viewer = [
        (folder / f).read_text(errors="replace") for f in ["run.log", "viewer.log"]
    ]
    ssh = (folder / "ssh.log").read_text() if (folder / "ssh.log").exists() else None
    frames, end, gx, opus, initial = capture(sender)
    n = len(frames)
    rx, plays, info = playback(viewer, n, gx + opus)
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
    parser.add_argument("--room", action="store_true", help="read a metered live room log")
    args = parser.parse_args()
    result = room_report(args.folder.read_text(errors="replace")) if args.room else report(args.folder)
    print(json.dumps(result, indent=2))
