"""Configure a disposable tree containing dolphin/, opus/ and src/."""

from pathlib import Path
import subprocess, sys, shutil


def run(*args):
    subprocess.run([sys.executable, *args], check=True)


run("src/adapt.py", "dolphin", "station")
for where in ("Core/FifoPlayer/FifoRecorder.cpp", "AudioCommon/AudioCommon.cpp"):
    shutil.copyfile(Path(where).name, Path("dolphin/Source/Core") / where)
run("src/headless.py")
base = Path("dolphin/Source/Core/DolphinNoGUI")
p = base / "MainNoGUI.cpp"
p.write_text(
    p.read_text()
    .replace("#define main app_main", "#define main frontend_main")
    .replace("int main(const int argc, char* argv[])", "int frontend_main(int argc, char** argv)")
    .replace(
        "  return main(argc, argv.data());",
        "  extern int gx_main(int,char**);\n  return gx_main(argc, argv.data());",
    )
)
with (base / "CMakeLists.txt").open("a") as f:
    f.write("""
set(root "${CMAKE_SOURCE_DIR}/..")
add_subdirectory("${root}/opus" "${CMAKE_BINARY_DIR}/opus" EXCLUDE_FROM_ALL)
target_compile_options(opus PRIVATE /WX-)
target_sources(dolphin-nogui PRIVATE "${root}/src/station.cpp" "${root}/src/send.cpp")
target_compile_options(dolphin-nogui PRIVATE /WX-)
target_compile_definitions(dolphin-nogui PRIVATE _CRT_SECURE_NO_WARNINGS NOMINMAX)
target_link_libraries(dolphin-nogui PRIVATE opus LibLZMA::LibLZMA zstd::zstd ZLIB::ZLIB)
""")
