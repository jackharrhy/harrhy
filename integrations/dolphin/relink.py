import os, sys, shlex, subprocess
from pathlib import Path

src = Path(__file__).resolve().parent
out = Path.cwd().resolve()
build = Path(os.environ["GX_BUILD"]).resolve()
os.chdir(build / "Source/Core/DolphinNoGUI")
dir = Path("CMakeFiles/dolphin-nogui.dir")
flags = dict(
    l.strip().split(" = ", 1)
    for l in (dir / "flags.make").read_text().splitlines()
    if " = " in l
)
a = shlex.split((dir / "link.txt").read_text())
c = [a[0]] + sum(
    [shlex.split(flags["CXX_" + k]) for k in ("DEFINES", "INCLUDES", "FLAGS")], []
)
name = sys.argv[1]
objs = []
for f in [src / (name + ".cpp")] + ([src / "provider.cpp"] if name=="receive" else []) + [out / q for q in sys.argv[2:]]:
    obj = out / (f.stem + ".o")
    compiler = c
    if f.suffix == ".mm":
        mac = (
            build
            / "Source/Core/VideoBackends/Metal/CMakeFiles/videometal.dir/flags.make"
        )
        cols = dict(
            l.strip().split(" = ", 1)
            for l in mac.read_text().splitlines()
            if " = " in l
        )
        compiler = [a[0]] + sum(
            [
                shlex.split(cols["OBJCXX_" + k])
                for k in ("DEFINES", "INCLUDES", "FLAGS")
            ],
            [],
        )
    subprocess.run(
        compiler
        + [
            "-I/opt/homebrew/include",
            "-I" + str(src),
            "-Wno-error",
            "-O3",
            "-c",
            str(f),
            "-o",
            str(obj),
        ],
        check=True,
    )
    objs.append(str(obj))
a[a.index("-o") + 1] = str(out / name)
# Both vanilla CMake builds and the earlier measurement build use the same entry.
dolphin = Path(
    next(
        line.split("=", 1)[1]
        for line in (build / "CMakeCache.txt").read_text().splitlines()
        if line.startswith("CMAKE_HOME_DIRECTORY:")
    )
)
main = out / "frontend.o"
subprocess.run(
    c
    + [
        "-Dmain=frontend_main",
        "-c",
        str(dolphin / "Source/Core/DolphinNoGUI/MainNoGUI.cpp"),
        "-o",
        str(main),
    ],
    check=True,
)
if name == "receive":
    platform = out / "PlatformMacos.o"
    subprocess.run([a[0]] + sum([shlex.split(flags["OBJCXX_" + k]) for k in ("DEFINES","INCLUDES","FLAGS")], []) + ["-c",str(out/"PlatformMacos.mm"),"-o",str(platform)],check=True)
    a = [str(platform) if arg.endswith("PlatformMacos.mm.o") else arg for arg in a]
i = next(i for i, v in enumerate(a) if v.endswith("MainNoGUI.cpp.o"))
a[i : i + 1] = [str(main), *objs]
a = [v for v in a if not v.endswith("observe.cpp.o")]
subprocess.run(
    a
    + ["-L/opt/homebrew/lib", "-llzma", "-lopus", "-lz", "-framework", "AudioToolbox", "-framework", "MetalPerformanceShaders"],
    check=True,
)
