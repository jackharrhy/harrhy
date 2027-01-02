"""Benchmark and capture separately. All paths use tick-indexed HID input."""

import hashlib
import os
import sys
import zlib

from run import root, run

release = os.environ.get("WORLD_RELEASE", "computer/target/bake")
scenes = {
    "workshop": "angles 0 -18",
    "atrium": "noclip; setpos -9 1.1 0 -90 15",
    "chess": "noclip; setpos 0 3.8 6.0 0 -31",
}
configs = {
    "full": "",
    "raw": "; r_grain_table 0",
    "adaptive": "; r_shadow_filter 3",
    "depth": "; r_depth_receiver 1",
    "both": "; r_depth_receiver 1; r_shadow_filter 3",
}
frames = [40, 50, 60, *range(67, 83), 90, 110, 132]


def play(scene, variant, mode):
    opts = ["--button-at", "28=1,1", "--button-at", "29=0,2"]
    for i in range(40, 140):
        direction = 1 if i < 65 or i >= 115 else -1
        dx = (3 if scene == "workshop" else 2) * direction
        dy = direction if scene == "workshop" and i % 2 == 0 else 0
        opts.extend(["--look-at", f"{i}={dx},{dy}"])
    if mode == "gpu":
        opts.append("--gpu-profile")
    if mode == "shot":
        for t in frames if scene == "workshop" else [40, 65, 115]:
            opts.extend(["--capture-at", f"{t}=shots/{scene}_{variant}_{t}.bgra"])
    run(
        release,
        scene + "_" + variant + "_" + mode,
        configs[variant],
        pose=scenes[scene],
        device=opts,
        scene=scene,
    )


def pack():
    for t in frames:
        base = int.from_bytes(
            (root / "shots" / f"workshop_full_{t}.bgra").read_bytes(), "little"
        )
        for v in configs:
            if v == "full":
                continue
            p = root / "shots" / f"workshop_{v}_{t}.bgra"
            data = p.read_bytes()
            diff = (base ^ int.from_bytes(data, "little")).to_bytes(len(data), "little")
            p.with_suffix(".xor").write_bytes(zlib.compress(diff, 2))


if __name__ == "__main__":
    (root / "pack.sha").write_text(
        hashlib.sha256((root / release / "play/game.pack").read_bytes()).hexdigest()
    )
    if "timing" in sys.argv:
        items = [(s, "full") for s in scenes] + [
            ("workshop", k) for k in list(configs)[1:]
        ]
        for mode in ["a", "b", "gpu"]:
            for s, k in reversed(items) if mode == "b" else items:
                play(s, k, mode)
        for s in scenes:
            play(s, "full", "c")
    if "shots" in sys.argv:
        for k in configs:
            play("workshop", k, "shot")
        for s in ["atrium", "chess"]:
            play(s, "full", "shot")
        pack()
