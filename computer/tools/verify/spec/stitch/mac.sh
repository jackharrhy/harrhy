#!/bin/sh
# From computer/, after the desktop build and profiles.mjs.
set -eu
out=target/probe
dir=tools/verify/spec
play=target/desktop/play
node --input-type=module -e 'import {wasmtimeBridge} from "./tools/build/wasmtime.ts";wasmtimeBridge()'
sdk=$(echo "$PWD"/target/wasmtime/darwin-arm64/wasmtime-*-c-api)
dawn="$PWD/target/migration/dawn"
odin=${COMPUTER_ODIN:-odin}
test -x "$out/host"
test -f "$play/stitch.wasm"
"$odin" build "$dir/stitch" -define:PROFILE_TICK=true -define:LINK_VALIDATOR=true -vet -strict-style -o:speed -build-mode:obj -use-single-module -out:"$out/stitch.o"
# execute_rx links the SDK input reader. Use the same objects as the presenter.
clang "$out/stitch.o" target/conformance/nativefe_posix.o \
  target/conformance/nativefb_bom.o target/conformance/nativefb_color.o \
  target/conformance/nativefe_marshal.o target/tools/libcomputer_core_c89.a \
  "$sdk/adapter.o" "$sdk/lib/libwasmtime.a" -Wl,-dead_strip -o "$out/stitch-odin"
"$odin" build "$dir/display" -vet -vet-packages:main -strict-style -o:speed -build-mode:obj -use-single-module \
  -out:"$out/display.o" -collection:vendor="$dawn/vendor" \
  -define:COMPUTER_DAWN=true -define:COMPUTER_PRESENTER=true -define:LINK_VALIDATOR=true
# Only the SDK objects from the guest suite. Do not link the guest object.
clang "$out/display.o" target/conformance/nativefe_posix.o \
  target/conformance/nativecj.o target/conformance/nativefb_color.o \
  target/conformance/nativefb_bom.o target/conformance/nativefe_marshal.o \
  target/conformance/bridge.o target/tools/libcomputer_core_c89.a \
  $(pkg-config --libs sdl3) "$sdk/adapter.o" "$sdk/lib/libwasmtime.a" \
  "$dawn"/Dawn-*/lib/libwebgpu_dawn.a -Wl,-dead_strip -lc++ \
  -framework AudioToolbox -framework CoreAudio -framework Foundation \
  -framework CoreFoundation -framework Cocoa -framework Metal \
  -framework IOSurface -framework QuartzCore -framework IOKit -o "$out/display"
case "${1:-bench}" in
  bench)
    node "$dir/stitch/walk.mjs" "$out/walk.bin"
    node "$dir/stitch/bench.mjs" "$play" "$out/walk.bin" "$out/host" \
      "$out/stitch-odin" "$out/display" "$out/mac"
    ;;
  pane)
    target/tools/bake --program "$dir/stitch/orbit" "$out/pane"
    cp "$out/pane/target/orbit.wasm" "$out/pane/orbit.wasm"
    cp "$out/stitch-odin" "$out/pane/odin"
    cp "$out/host" "$out/pane/go"
    cp "$out/display" "$play/stitch.wasm" "$play/system.fgs1" "$play/host_validator.wasm" "$out/pane/"
    node tools/verify/spec/checks.ts stitch/composition
    ;;
  dis)
    : "${INFERNODE_ROOT:?Set INFERNODE_ROOT to a built Infernode tree}"
    dir="$dir/limbo"
    mkdir -p "$out/pane/dis"
    clang -Isdk "$dir/vector-header.c" target/tools/libcomputer_core_c89.a -o "$out/pane/header"
    "$out/pane/header" > "$out/pane/header.b"
    arch=$(uname -m)
    if [ "$arch" = x86_64 ]; then arch=amd64; fi
    "$INFERNODE_ROOT/MacOSX/$arch/bin/limbo" -w -I"$INFERNODE_ROOT/module" -I"$out/pane" -I"$dir" \
      -o "$out/pane/dis/orbit.dis" "$dir/orbit.b"
    cp "$INFERNODE_ROOT/emu/MacOSX/o.emu" "$out/pane/"
    ;;
  window) exec "$out/host" --cart "$play" --window "$out/display" ;;
  *) exit 2 ;;
esac
