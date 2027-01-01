#!/bin/sh
# A caller-supplied E1M777 and local libopenmpt. No network, no system codec.
set -eu
module=$(realpath "$1")
reference=$(realpath "$2")
cd "$(dirname "$0")/../.."
out="$PWD/target/pattern"
dir=$(mktemp -d "$out/xm-test-XXXXXXXX")
printf 'Results in %s\n' "$dir"
flags=''
if [ "$(uname)" = Darwin ]; then flags='-extra-linker-flags:-fuse-ld=/usr/bin/ld'; fi
odin build core/media/probe -out:"$dir/probe" -o:speed $flags
"$dir/probe" fixture "$dir/clock.xm"
for source in "$dir/clock.xm" "$module"; do
  log="$dir/$(basename "$source").log"
  "$dir/probe" "$source" "$reference" >"$log" 2>&1
  cat "$log"
  awk '/libopenmpt frames/ {
     if ($6 != 0 || $8 != $11 || $16 != 0) exit 1
     clock=1
  }
  /waveform cosine/ {if ($3 < 0.96) exit 1; audio=1}
  END {if(!clock || !audio) exit 1}' "$log"
done
"${CC:-cc}" -O2 libstitch/tests/xm.c -L"$out" -lstitch -Wl,-rpath,"$out" -lm -o "$dir/bench"
"$dir/bench" "$module"
if [ "$(uname)" = Darwin ]; then
  PATTERN_TEST_CAPTURE="$dir/desktop.png" "$out/Pattern.app/Contents/MacOS/Pattern" --proof "$module"
fi
