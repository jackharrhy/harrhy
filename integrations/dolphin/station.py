"""Run a private GX producer over a ComputerJack room or the TCP baseline."""

import argparse
from contextlib import ExitStack, contextmanager
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import time


def endpoint(address):
    if ipaddress.ip_address(address) not in ipaddress.ip_network("100.64.0.0/10"):
        raise ValueError("Use the private Tailscale address")
    return address


@contextmanager
def publication(args):
    if args.room:
        replay, ticket, pin, viewer = args.room
        # The emulator never reads the host invitation. Only
        # the local ComputerJack participant owns the QUIC connection.
        command = [str(Path(replay).resolve()), "send", ticket, pin, viewer, "-", "--resume"]
        if args.live_key:
            command.extend(["--live-key", str(args.live_key)])
        # Leave space for QUIC overhead and uneven delivery on a 5 Mbit/s link.
        command.extend(["--rate-kbps", str(args.rate_kbps or 4300)])
        # An unbuffered pipe avoids flushing failed data again on exit.
        # The underlying write may complete only part of a packet.
        with subprocess.Popen(command, stdin=subprocess.PIPE, bufsize=0) as participant:
            def write_all(data):
                remaining = memoryview(data)
                while remaining:
                    n = participant.stdin.write(remaining)
                    if not n:
                        raise BrokenPipeError("ComputerJack publisher closed")
                    remaining = remaining[n:]

            try:
                yield write_all
                participant.stdin.close()
                code = participant.wait(timeout=60)
                if code:
                    raise RuntimeError(f"ComputerJack publisher exited {code}")
            except BaseException:
                participant.kill()
                raise
    else:
        with socket.create_connection((args.peer, args.port), timeout=30) as conn:
            conn.settimeout(90)
            yield conn.sendall


def send_recording(args):
    # Use the same paced pipe and participant as a live match. The replay
    # publisher never sees a path to the original disc or a saved profile.
    with args.recording.open("rb") as recording, publication(args) as publish:
        while data := recording.read1(65536):
            publish(data)


def sender(args):
    root = Path.cwd()
    out = root / args.run
    out.mkdir()
    exe = (args.emulator or root / "build/Binaries/DolphinNoGUI.exe").resolve()
    assert exe.is_file()
    src = Path(__file__).resolve().parent
    disc = root / "disc.iso"
    if (
        hashlib.file_digest(disc.open("rb"), "sha256").hexdigest()
        != "815a85eced671ae5203a64c4bc59993bedb1ead8ea3d27b0d0c88c9a5d145a22"
    ):
        raise ValueError("Expected the verified RMBE01 Rev 0 dump")
    profile = out / "profile"
    cfg = profile / "Config"
    cfg.mkdir(parents=True)
    (cfg / "WiimoteNew.ini").write_text(
        "[Wiimote1]\nSource = 1\nExtension = None\n"
        + "".join(f"[Wiimote{i}]\nSource = 0\n" for i in range(2, 5))
    )
    shutil.copy(src / "exhibition.tsv", out)
    with (out / "lineups").open("wb") as f:
        subprocess.run(
            [sys.executable, "-B", src / "lineup.py", args.fixture or src / "match.json"],
            check=True,
            stdout=f,
        )
    switches = [
        "Dolphin.DSP.Backend=No Audio Output",
        "Dolphin.Core.CPUThread=False",
        "Dolphin.Core.EmulationSpeed=0.0",
        "Graphics.Hacks.ImmediateXFBEnable=True",
        "Graphics.Hacks.CapImmediateXFB=False",
        "Dolphin.Interface.UsePanicHandlers=False",
        "Dolphin.Analytics.Enabled=False",
        "Dolphin.Core.WiiSDCard=False",
        "Dolphin.Core.WiiKeyboard=False",
        "Dolphin.DSP.Volume=0",
    ]
    command = [exe, "-p", "headless", "-u", profile, "-v", "Null"]
    for flag in switches:
        command.extend(["-C", flag])
    command.extend(["-e", disc])
    start = time.monotonic()
    with (
        ExitStack() as stack,
        (out / "run.log").open("wb") as log,
    ):
        with subprocess.Popen(
            command,
            stdout=subprocess.PIPE,
            stderr=log,
            cwd=out,
            env={**os.environ, "GX_NULL_ONLY": "1", "INNINGS": str(args.innings)},
        ) as emu:
            pacer = None
            stream = emu.stdout
            if not args.room:
                pacer = stack.enter_context(subprocess.Popen(
                    [sys.executable, "-B", src / "throttle.py"],
                    stdin=stream,
                    stdout=subprocess.PIPE,
                ))
                stream.close()
                stream = pacer.stdout
            try:
                # Boot and menu automation may take longer than the idle timer.
                # Advertise only when the first replay bytes are available.
                publish = None
                while data := stream.read1(65536):
                    if publish is None:
                        publish = stack.enter_context(publication(args))
                    publish(data)
                if publish is None:
                    raise RuntimeError("Dolphin produced no replay data")
                if emu.wait() or (pacer and pacer.wait()):
                    raise RuntimeError("match producer failed")
            except BaseException:
                if pacer:
                    pacer.kill()
                emu.kill()
                raise
    print("match sent", time.monotonic() - start)
    if args.room:
        from report import capture

        frames, end, gx, opus, _ = capture((out / "run.log").read_text(errors="replace"))
        print("FINAL", *end[0], file=sys.stderr)
        print("GX_CAPTURE", len(frames), gx, opus, frames[-1][1], file=sys.stderr)
        return
    # Out-of-band validation data is excluded from the media byte count.
    with socket.create_connection((args.peer, args.port), timeout=15) as stats:
        with (out / "run.log").open("rb") as f:
            stats.sendfile(f)


def listen(args):
    with socket.socket() as server:
        server.bind((args.local, args.port))
        server.listen(2)

        def accept():
            server.settimeout(420)
            while True:
                sock, addr = server.accept()
                if addr[0] == args.peer:
                    sock.settimeout(240)
                    return sock
                sock.close()

        print("waiting for sender", flush=True)
        with accept() as sock:
            begin = None
            total = 0
            with (
                Path("viewer.log").open("wb") as log,
                subprocess.Popen(
                    [
                        "sh",
                        Path(__file__).with_name("watch.sh"),
                        args.receiver,
                        "macos",
                    ],
                    stdin=subprocess.PIPE,
                    stderr=log,
                    stdout=log,
                ) as viewer,
            ):
                with viewer.stdin as dst:
                    while data := sock.recv(65536):
                        if begin is None:
                            begin = time.monotonic()
                        total += len(data)
                        dst.write(data)
                        dst.flush()
                if not total:
                    raise RuntimeError("no frames")
                Path("network.json").write_text(
                    json.dumps(
                        dict(payload_bytes=total, span_s=time.monotonic() - begin)
                    )
                )
                with accept() as logs, Path("run.log").open("xb") as f:
                    while part := logs.recv(65536):
                        f.write(part)
                if viewer.wait():
                    raise RuntimeError("viewer failed")
        print("received", total, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("peer", type=endpoint, nargs="?")
    parser.add_argument("port", type=int, nargs="?")
    parser.add_argument("--room", nargs=4, metavar=("REPLAY", "TICKET", "GAME_PIN", "VIEWER"))
    parser.add_argument("--emulator", type=Path)
    parser.add_argument("--recording", type=Path)
    parser.add_argument("--live-key", type=Path)
    parser.add_argument("--rate-kbps", type=int, help="room publisher page rate (default 4300)")
    parser.add_argument("--fixture", type=Path)
    parser.add_argument("--run", default="match")
    parser.add_argument("--innings", type=int, default=1)
    parser.add_argument("--local", type=endpoint)
    parser.add_argument("--receiver")
    args = parser.parse_args()
    if args.rate_kbps is not None and (not args.room or args.rate_kbps <= 0):
        parser.error("--rate-kbps requires a positive rate and --room")
    if args.room:
        if args.peer or args.port is not None or args.local or args.receiver:
            parser.error("use either a private room or the historical TCP endpoints")
        if not args.room[3].isdecimal() or int(args.room[3]) < 1:
            parser.error("expected a positive viewer number")
    elif args.live_key:
        parser.error("--live-key requires a private room")
    elif not (args.peer and args.port):
        parser.error("supply --room or the two TCP arguments")
    if args.recording:
        if not args.room or args.fixture or args.emulator:
            parser.error("use --recording with --room only")
        send_recording(args)
    elif args.receiver:
        listen(args)
    else:
        sender(args)
