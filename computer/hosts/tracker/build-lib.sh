#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out="$PWD/target/pattern"
mkdir -p "$out"
for k in sn76489 aypsg dmgapu pocket; do
  "${CC:-cc}" -fPIC -O2 -DNDEBUG -c "carts/$k/dsp/support.c" -o "$out/$k.o"
  ar rcs "$out/lib$k.a" "$out/$k.o"
done
"${CC:-cc}" -fPIC -O2 -c sdk/fb_kv3.c -o "$out/kv3.o"
ar rcs "$out/libcomputer_core_c89.a" "$out/kv3.o"
case "$(uname)" in
  Darwin) ext=dylib; flags="-fuse-ld=/usr/bin/ld -Wl,-install_name,@rpath/libstitch.dylib";;
  *) ext=so; flags="";;
esac
odin build libstitch/bridge -build-mode:dll -o:speed -no-entry-point -out:"$out/libstitch.$ext" "-extra-linker-flags:-L$out -lpocket $flags"
