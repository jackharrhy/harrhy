"""Run a private GX producer over a ComputerJack room or the TCP baseline."""

import argparse
from contextlib import contextmanager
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
    pacer = Path(__file__).with_name("throttle.py")
    with args.recording.open("rb") as recording, publication(args) as publish:
        with subprocess.Popen(
            [sys.executable, "-B", pacer], stdin=recording, stdout=subprocess.PIPE
        ) as paced:
            try:
                while data := paced.stdout.read1(65536):
                    publish(data)
            except BaseException:
                paced.kill()
                raise
        if paced.returncode:
            raise RuntimeError(f"pacer exited {paced.returncode}")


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
        publication(args) as publish,
        (out / "run.log").open("wb") as log,
    ):
        with subprocess.Popen(
            command,
            stdout=subprocess.PIPE,
            stderr=log,
            cwd=out,
            env={**os.environ, "GX_NULL_ONLY": "1", "INNINGS": str(args.innings)},
        ) as emu:
            with subprocess.Popen(
                [sys.executable, "-B", src / "throttle.py"],
                stdin=emu.stdout,
                stdout=subprocess.PIPE,
            ) as paced:
                emu.stdout.close()
                try:
                    while data := paced.stdout.read1(65536):
                        publish(data)
                except BaseException:
                    paced.kill()
                    emu.kill()
                    raise
            if emu.wait() or paced.returncode:
                raise RuntimeError(f"sender {emu.returncode} pacer {paced.returncode}")
    print("match sent", time.monotonic() - start)
    if args.room:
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
    parser.add_argument("--fixture", type=Path)
    parser.add_argument("--run", default="match")
    parser.add_argument("--innings", type=int, default=1)
    parser.add_argument("--local", type=endpoint)
    parser.add_argument("--receiver")
    args = parser.parse_args()
    if args.room:
        if args.peer or args.port is not None or args.local or args.receiver:
            parser.error("use either a private room or the historical TCP endpoints")
        if not args.room[3].isdecimal() or int(args.room[3]) < 1:
            parser.error("expected a positive viewer number")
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
