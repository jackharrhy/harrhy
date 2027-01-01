#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
if [ -n "${PATTERN_ROOM:-}" ]; then
  node libstitch/catalog.mjs "$PATTERN_ROOM/native/play/boot.json"
  PATTERN_ROOM_PIN="$PATTERN_ROOM/analysis/aot/game.pin"
fi
if [ "${1:-}" != --swift-only ]; then sh hosts/tracker/build-lib.sh; fi
out=${PATTERN_OUT:-target/pattern}
mac=hosts/tracker/mac
bundle="$out/Pattern.app/Contents"
mkdir -p "$bundle/MacOS" "$bundle/Frameworks"
cp "$mac/Info.plist" "$bundle/"
cp target/pattern/libstitch.dylib "$bundle/Frameworks/"
if [ -n "${PATTERN_ROOM_PIN:-}" ]; then
  odin build hosts/tracker/participant -o:speed -out:"$bundle/MacOS/participant" \
    "-collection:room=$(dirname "$(dirname "$(realpath "$PATTERN_ROOM_PIN")")")/cart" \
    "-collection:engine=$PWD/engine" \
    "-define:ROOM_PIN=$(realpath "$PATTERN_ROOM_PIN")" \
    "-extra-linker-flags:-fuse-ld=/usr/bin/ld -L$PWD/target/tools"
else
  rm -f "$bundle/MacOS/participant"
fi
swiftc -swift-version 5 -module-name Pattern -import-objc-header libstitch/stitch.h "$mac"/*.swift -Ltarget/pattern -O -lstitch -Xlinker -rpath -Xlinker @executable_path/../Frameworks -o "$bundle/MacOS/Pattern"
codesign --force --deep -s - "$out/Pattern.app"
