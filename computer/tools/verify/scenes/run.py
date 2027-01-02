import subprocess as sp, os, ast, statistics as s, json, pathlib

root = pathlib.Path.cwd()
home = root / "profile"
(home / "tmp").mkdir(parents=True, exist_ok=True)
(root / "shots").mkdir(exist_ok=True)
env = dict(
    os.environ, HOME=str(home), TMPDIR=str(home / "tmp"), XDG_CACHE_HOME=str(home)
)
for k in ("COMPUTER_EXECUTOR", "COMPUTER_PROJECT_DIR"):
    env.pop(k, None)


def run(
    folder,
    label,
    cmd="",
    size="1440x900",
    warm=40,
    n=100,
    pose="angles 0 -18",
    shot=False,
    device=(),
    scene="workshop",
):
    exe = (root / folder / ("player.exe" if os.name == "nt" else "player")).resolve()
    args = [
        str(exe),
        "play",
        "--headless",
        "--map",
        scene,
        "--resolution",
        size,
        "--quality",
        "high",
        "--exec",
        pose + cmd,
        "--warmup",
        str(warm),
        "--quit-after",
        str(n),
        "--profile",
        *device,
    ]
    if shot:
        args += ["--capture-bgra", str(root / "shots" / (label + ".bgra"))]
    p = sp.run(args, text=True, env=env, stdout=sp.PIPE, stderr=sp.STDOUT, timeout=150)
    (root / (label + ".log")).write_text(p.stdout)

    def get(key):
        return next(
            (
                l[len(key) + 1 :]
                for l in p.stdout.splitlines()
                if l.startswith(key + " ")
            ),
            "",
        )

    if (
        p.returncode
        or not get("submit_intervals_us")
        or not get("quality").startswith("High ")
        or "changes 0 " not in get("quality")
        or (get("display") and "faults 0" not in get("display"))
    ):
        print(label, p.returncode, p.stdout[-540:], flush=True)
        raise RuntimeError(label)

    def stats(a):
        return [round(t, 3) for t in (s.median(a), sorted(a)[int(len(a) * 0.95)])]

    tick, poll, submit = zip(*ast.literal_eval(get("tick_poll_submit_ns")))
    print(
        json.dumps(
            dict(
                name=label,
                frames=n,
                ms=stats(
                    [x / 1000 for x in ast.literal_eval(get("submit_intervals_us"))]
                ),
                tick=stats([x / 1e6 for x in tick]),
                submit=stats([x / 1e6 for x in submit]),
                inst=int(get("tx_op world 3 DRAW_INST").split()[-1]) // n,
                display=get("display")[:75],
                hash=get("BGRA")[:11],
            )
        ),
        flush=True,
    )
