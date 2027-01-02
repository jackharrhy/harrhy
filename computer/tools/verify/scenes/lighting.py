"""Isolate Workshop receiver costs using the release selected by WORLD_RELEASE."""
import os
from run import run

folder = os.environ["WORLD_RELEASE"]
tests = {
    "start": "",
    "raw": "r_grain_table 0",
    "pre": "r_depth_receiver 1",
    "lattice": "r_grain_table 2",
    "stock": "r_probe_flat 4",
    "wall": "r_probe_flat 5",
    "floor": "r_probe_flat 6",
    "noshadow": "r_shadow_filter 0",
    "one": "r_shadow_filter 1",
    "two": "r_shadow_filter 2",
    "adapt": "r_shadow_filter 3",
    "end": "",
}


def profile(label, cmd, capture):
    run(
        folder, label, "; " + cmd if cmd else "", warm=30, n=60,
        device=["--gpu-profile"], shot=capture,
    )


if __name__ == "__main__":
    for name, cmd in tests.items():
        profile("test_" + name, cmd, True)
    for name, cmd in reversed(list(tests.items())):
        profile("reverse_" + name, cmd, False)
    combinations = [""] + [
        f"r_depth_receiver 1; r_shadow_filter {mode}" for mode in (3, 2, 1)
    ]
    for index, cmd in enumerate(combinations):
        profile(f"combo{index}", cmd, True)
    for index in reversed(range(len(combinations))):
        cmd = combinations[index]
        run(folder, f"combo{index}b", "; " + cmd if cmd else "", warm=30, n=60)
