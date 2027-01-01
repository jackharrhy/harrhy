"""Stage source-only checkouts at the tested commits. No user songs in this tree."""
from pathlib import Path
import shutil
import subprocess
import sys

contrib, stage = map(Path, sys.argv[1:])
pins = {
    "openmpt": "d11e2f5b83686aba96e8d100fa25463ba819e5f7",
    "libxmp": "5d4f6aa2c7dcdf8e9cd8129fe579d45b36a302da",
    "xrns-player": "800f03dc5f7d08448195c40647fbd7dfb9895e87",
    "xrns-dawproject": "711ecdfd0fac1e5b3f1e7749362e0374c5f143ba",
}
for repo, revision in pins.items():
    git = ["git", "-C", contrib / repo]
    if subprocess.check_output(git + ["rev-parse", "HEAD"], text=True).strip() != revision:
        raise SystemExit(f"Expected {repo} at {revision}")
    if subprocess.check_output(git + ["status", "--porcelain"]):
        raise SystemExit(f"Expected clean {repo} checkout")

stage.mkdir()
deps = stage / "libs"
for repo, folder in [("libxmp", "libxmp"), ("xrns-player", "cplayer")]:
    shutil.copytree(contrib / repo, deps / folder, ignore=shutil.ignore_patterns(".git"))
mpt = contrib / "openmpt"
for folder in ["common", "libopenmpt", "src", "soundlib", "sounddsp"]:
    shutil.copytree(mpt / folder, deps / "openmpt" / folder)
shutil.copy(mpt / "LICENSE", deps / "openmpt")
shutil.copy(mpt / "build/svn_version/svn_version.h", deps / "openmpt/common")

# The public prototypes disagree with the definitions. Match the definitions.
header = deps / "cplayer/xrns_player.h"
text = header.read_text()
for name in ["xrns_produce_samples", "xrns_free_playback_state"]:
    text = text.replace(name + "(void *", name + "(XRNSPlaybackState *")
header.write_text(text)
# Keep the same floating-point policy on ARM and x86.
f = deps / "cplayer/effects/basic_filter.c"
f.write_text("".join(line for line in f.read_text().splitlines(True)
                     if "_MM_SET_" not in line and line.strip() not in
                     {"#include <xmmintrin.h>", "#include <pmmintrin.h>"}))

swift = stage / "converter"
shutil.copytree(contrib / "xrns-dawproject/Sources", swift / "Sources")
shutil.copy(contrib / "xrns-dawproject/Package.swift", swift)
tests = swift / "Tests/ConverterKitTests"
tests.mkdir(parents=True)
(tests / "empty.swift").touch()
