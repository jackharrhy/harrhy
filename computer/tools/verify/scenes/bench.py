from run import run, root
import sys, os
import hashlib

scenes = {
    "workshop": "angles 0 -18",
    "atrium": "noclip; setpos -9 1.1 0 -90 15",
    "chess": "noclip; setpos 0 3.8 6.0 0 -31",
}
folder = os.environ["WORLD_RELEASE"]
if __name__ == "__main__":
    if not set(sys.argv[1:]) & {"matrix", "probe", "hi", "control"}:
        sys.exit("Specify matrix, probe, hi or control")
    if "control" in sys.argv:
        for j in range(2):
            for name in scenes:
                for c in [1, 0] if j == 0 else [0, 1]:
                    run(
                        folder,
                        name + ["all", "cull"][c] + str(j),
                        "; r_visibility " + str(c),
                        pose=scenes[name],
                        scene=name,
                        n=90,
                        warm=40,
                    )
    (root / "pack.sha").write_text(
        hashlib.sha256((root / folder / "play/game.pack").read_bytes()).hexdigest()
    )

    def play(scene, label, cmd="", **kw):
        run(folder, label, cmd, pose=scenes[scene], scene=scene, **kw)

    if "matrix" in sys.argv:
        order = list(scenes)
        for r in range(3):
            for scene in order[r:] + order[:r]:
                play(scene, scene + str(r))
        for s in order:
            play(s, s + "gpu", device=["--gpu-profile"], warm=30, n=60)
            play(s, s + "shot", warm=50, n=50, shot=True)
            if s != "workshop":
                play(s, s + "direct", "; r_visibility 0", warm=50, n=50, shot=True)
    if "probe" in sys.argv:
        tests = [
            ("start", ""),
            ("no_msaa", "; r_msaa 0"),
            ("no_shadow", "; r_shadows 0"),
            ("no_post", "; r_ssao 0; r_ssil 0; r_glow 0"),
            ("flat_room", "; r_probe_flat 1"),
            ("flat_models", "; r_probe_flat 2"),
            ("flat_both", "; r_probe_flat 3"),
            ("flat_1x", "; r_probe_flat 3; r_msaa 0"),
            ("light", "; r_lightmap 1"),
            ("small", ""),
            ("smallflat", "; r_probe_flat 3"),
            ("end", ""),
        ]
        for name, cmd in tests:
            play(
                "workshop",
                "probe_" + name,
                cmd,
                size="960x600" if name.startswith("small") else "1440x900",
                device=["--gpu-profile"],
                warm=30,
                n=60,
            )
    if "hi" in sys.argv:
        for s in scenes:
            play(s, s + "1440", size="2560x1440", warm=60, n=40, shot=True)
