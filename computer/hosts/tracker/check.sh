#!/bin/sh
# From computer/ after building the library. An optional player path also
# exercises a private Workshop session in Chrome and the AppKit host.
set -eu
cd "$(dirname "$0")/../.."
out="$PWD/target/pattern"
dir=$(mktemp -d "$out/check-XXXXXXXX")
echo "Results in $dir"
node tools/song/furnace/levels.mjs "$dir/levels.raw" --raw
node tools/song/furnace/levels.mjs "$dir/levels.fur"
for test in headless measure pcm; do
  "${CC:-cc}" -O2 "libstitch/tests/$test.c" -L"$out" -lstitch -Wl,-rpath,"$out" -lm -o "$dir/$test"
done
"$dir/headless" "$dir/levels.raw" "$dir/Levels.pat1"
"$dir/measure" "$dir/Levels.pat1"
"$dir/pcm" "$dir/Levels.pat1" "$dir/reference.bin"
if [ "$(uname)" = Darwin ]; then
  PATTERN_TEST_CAPTURE="$dir/desktop.png" "${PATTERN_APP:-$out/Pattern.app/Contents/MacOS/Pattern}" --proof "$dir/Levels.pat1"
fi
if [ "$#" -gt 0 ]; then
  node tools/verify/network/workstation.mjs "$1" --browser --ensemble "$dir/levels.fur" --compare-pcm "$dir/reference.bin"
  if [ "$(uname)" = Darwin ]; then
    COMPUTER_WORKSTATION_CAPTURE="$dir/wall.png" node tools/verify/network/workstation.mjs "$1" --browser --ensemble "$dir/levels.fur" --native-pattern
  fi
fi
