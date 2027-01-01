# Sourced only in the Linux -> MSVC derivation. Keep host tools on the host.
export SDK="$PWD/target/sdk" OPENSSL_ROOT="$PWD/target/sdk/x64-windows"
export COMPUTER_SDL_DIR="$SDK" WindowsSdkVerBinPath="$SDK/bin"
export XDG_RUNTIME_DIR="$TMPDIR/xdg" FONTCONFIG_FILE="$SDK/fonts.conf"
mkdir -m 700 "$XDG_RUNTIME_DIR"
echo '<fontconfig></fontconfig>' > "$FONTCONFIG_FILE"
export WINEPREFIX="$TMPDIR/wine" WINEDEBUG=-all
mkdir -p "$SDK/bin/x64" target/migration/wasm/bin
cp "$SDK"/dx*.dll "$SDK/bin/x64/"
cp "$SDK"/*140*.dll target/migration/wasm/bin/
# MS headers use inconsistent casing even within a single SDK. Let Clang
# resolve includes as on Windows, without modifying the source headers.
python3 - <<'PY'
import json, os, pathlib
sdk = pathlib.Path(os.environ["SDK"])
roots = []
for name in ("include","ucrt","um","shared"):
    for f in sorted((sdk/name).rglob("*")):
        if not f.is_file(): continue
        if f.suffix.lower() == ".lib":
            lower = f.with_name(f.name.lower())
            if not lower.exists(): lower.symlink_to(f.name)
        else:
            roots.append({"type":"file","name":str(f),"external-contents":str(f)})
(sdk/"overlay.json").write_text(json.dumps({"version":0,"case-sensitive":False,"roots":roots}))
PY
export LIB="$SDK/lib/x64;$SDK/ucrt/x64;$SDK/um/x64"
export INCLUDE="$SDK/include;$SDK/ucrt;$SDK/shared;$SDK/um"
export CC="$SDK/bin/cc-win" AR=llvm-ar COMPUTER_LINKER="$SDK/bin/cc-win"
cat >"$CC" <<'EOF'
#!/bin/sh
exec "$LLVM/clang" --target="$COMPUTER_TRIPLE" -ivfsoverlay "$SDK/overlay.json" -Wno-nonportable-include-path -Wno-unused-command-line-argument -fuse-ld=lld -Wl,/timestamp:0 "$@"
EOF
chmod +x "$CC"
export CMAKE_TOOLCHAIN_FILE="$SDK/windows.cmake"
cat > "$CMAKE_TOOLCHAIN_FILE" <<EOF
set(CMAKE_SYSTEM_NAME Windows)
set(CMAKE_SYSTEM_PROCESSOR AMD64)
set(CMAKE_C_COMPILER "$LLVM/clang-cl")
set(CMAKE_CXX_COMPILER "$LLVM/clang-cl")
set(CMAKE_C_COMPILER_TARGET "$COMPUTER_TRIPLE")
set(CMAKE_CXX_COMPILER_TARGET "$COMPUTER_TRIPLE")
set(CMAKE_AR "$(command -v llvm-lib)")
set(CMAKE_LINKER "$(command -v lld-link)")
set(CMAKE_RC_COMPILER "$(command -v llvm-rc)")
set(CMAKE_TRY_COMPILE_TARGET_TYPE STATIC_LIBRARY)
set(CMAKE_CXX_FLAGS_INIT "/clang:-ivfsoverlay /clang:$SDK/overlay.json /clang:-Wno-nonportable-include-path")
set(CMAKE_FIND_ROOT_PATH "$SDK" "$OPENSSL_ROOT")
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_PACKAGE ONLY)
EOF
export CL="/clang:-ivfsoverlay /clang:$SDK/overlay.json /clang:-Wno-nonportable-include-path"
