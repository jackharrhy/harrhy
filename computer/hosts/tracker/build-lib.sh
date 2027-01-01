#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out="$PWD/target/pattern"
mkdir -p "$out"
for k in sn76489 aypsg dmgapu pocket; do
  "${CC:-cc}" -fPIC -O2 -DNDEBUG -c "carts/$k/dsp/support.c" -o "$out/$k.o"
  ar rcs "$out/lib$k.a" "$out/$k.o"
done
for unit in kv3 color theme; do
  "${CC:-cc}" -fPIC -O2 -ffp-contract=off -c "sdk/fb_$unit.c" -o "$out/$unit.o"
done
ar rcs "$out/libcomputer_core_c89.a" "$out/kv3.o" "$out/color.o" "$out/theme.o"
case "$(uname)" in
  Darwin) ext=dylib; flags="-fuse-ld=/usr/bin/ld -Wl,-install_name,@rpath/libstitch.dylib";;
  *) ext=so; flags="";;
esac
odin build libstitch/bridge -build-mode:dll -o:speed -no-entry-point -out:"$out/libstitch.$ext" "-extra-linker-flags:-L$out -lpocket $flags"
