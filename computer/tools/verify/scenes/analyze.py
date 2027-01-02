import ast
import csv
import json
import re
import sys
import zlib
from pathlib import Path

import numpy as np

from motion import configs, frames, scenes


def analyze(folder):
    p = Path(folder)
    assert (p / "pack.sha").read_text().strip() == Path("pack.sha").read_text().strip()
    shots = p / "shots"

    def load(s, v, t):
        f = shots / f"{s}_{v}_{t}"
        data = f.with_suffix(".bgra")
        if data.exists():
            img = np.fromfile(data, dtype=np.uint8)
        else:
            img = np.fromfile(
                shots / f"{s}_full_{t}.bgra", dtype=np.uint8
            ) ^ np.frombuffer(
                zlib.decompress(f.with_suffix(".xor").read_bytes()), np.uint8
            )
        return img.reshape(900, 1440, 4)[:, :, :3].astype(np.int16)

    def log(s, v, k):
        out = (p / f"{s}_{v}_{k}.log").read_text()
        assert "quality High " in out and "changes 0 " in out
        if s == "workshop":
            assert "faults 0 " in out
        return out

    print(folder)

    def table(file, header, rows):
        with (p / file).open("w") as f:
            writer = csv.writer(f)
            writer.writerow(header.split())
            for row in rows:
                writer.writerow(row)
                print(*row)

    timing = []
    for s in scenes:
        for v in configs if s == "workshop" else ["full"]:
            raw = [
                ast.literal_eval(
                    re.search("^submit_intervals_us (.*)$", log(s, v, k), re.M)[1]
                )
                for k in ("abc" if v == "full" else "ab")
            ]
            data = np.array(raw) / 1000
            assert data.shape[1] == 100
            gpu = re.search(
                "^gpu_pass scene_4x samples (\\d+) unavailable (\\d+) mean_us (\\S+)",
                log(s, v, "gpu"),
                re.M,
            )
            mean = round(float(gpu[3]) / 1000, 3) if gpu else "n/a"
            timing.append(
                [
                    s,
                    v,
                    data.size,
                    *np.round(np.percentile(data, [50, 95]), 3),
                    mean,
                    int(gpu[1]) if gpu else 0,
                    round(np.median(data[0]), 3),
                    round(np.median(data[1]), 3),
                ]
            )
    table(
        "timing.csv",
        "scene mode frames p50_ms p95_ms gpu_scene_mean_ms gpu_samples a_p50 b_p50",
        timing,
    )
    web = []
    for s, v in [(s, "full") for s in scenes] + [("workshop", "both")]:
        txt = (p / f"web-{s}-{v}.log").read_text()
        entry = json.loads(re.search("^" + s + " (.*)$", txt, re.M)[1])
        assert (
            entry["frames"] == 100
            and not entry["fault"]
            and entry["targets"] == ["1440x900"]
            and "pan events 100" in txt
        )
        web.append([s, v, *np.round(entry["ms"], 3)])
    table("web.csv", "scene mode p50_ms p95_ms", web)
    errs = []
    for s in scenes:
        a, b = (40, 67) if s == "workshop" else (40, 65)
        print(
            s,
            "motion MAE",
            np.round(np.mean(np.abs(load(s, "full", a) - load(s, "full", b))), 2),
        )

    def stats(d):
        a = np.abs(d)
        b = a.max(axis=2)
        return [a.mean(), 100 * (b > 8).mean(), 100 * (b > 32).mean(), b.max()]

    for v in list(configs)[1:]:
        delta = []
        changes = []
        prev = None
        for t in frames:
            e = load("workshop", v, t) - load("workshop", "full", t)
            delta.append(stats(e))
            if 68 <= t <= 82:
                changes.append(stats(e - prev))
            prev = e

        def summary(x):
            return [*np.round(np.mean(x, axis=0)[:3], 5), int(np.max(x, axis=0)[3])]

        errs.append([v, *summary(delta), *summary(changes)])
    table(
        "errors.csv",
        "mode mae pct_gt8 pct_gt32 peak interframe_mae interframe_pct_gt8 interframe_pct_gt32 interframe_peak",
        errs,
    )


if __name__ == "__main__":
    for p in sys.argv[1:] or ["."]:
        analyze(p)
