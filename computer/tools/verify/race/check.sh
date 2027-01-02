#!/bin/sh
# Run from computer/ on macOS after a native World build with COMPUTER_KEEP_STAGE=1.
set -eu
stage=${1:-target/track/analysis}
test -f "$stage/cart/race.odin"
tmp=$(mktemp -d "$PWD/target/race-check.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
clang -O2 -c sdk/lua/cartridge.c -o "$tmp/motor.o"
odin test tools/verify/motors -collection:computer=sdk/odin -vet -strict-style \
    "-extra-linker-flags:-fuse-ld=/usr/bin/ld $tmp/motor.o"
odin build tools/verify/race -collection:computer=sdk/odin -collection:shared=shared \
    -collection:engine=engine -collection:direct="$stage" -collection:programs=programs \
    -build-mode:obj -use-single-module -out:"$tmp/track-probe.o"
clang -O2 -ffp-contract=off -Wl,-dead_strip -DFB_NO_LINKED_ROOT -Isdk \
    "$tmp/track-probe.o" "$tmp/motor.o" hosts/native/odin/linked/bridge.c -o "$tmp/probe"
"$tmp/probe"
