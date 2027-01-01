#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
if [ "${1:-}" != --swift-only ]; then sh hosts/tracker/build-lib.sh; fi
out=target/pattern
mac=hosts/tracker/mac
bundle="$out/Pattern.app/Contents"
mkdir -p "$bundle/MacOS" "$bundle/Frameworks"
cp "$mac/Info.plist" "$bundle/"
cp "$out/libstitch.dylib" "$bundle/Frameworks/"
swiftc -swift-version 5 -module-name Pattern -import-objc-header libstitch/stitch.h "$mac"/*.swift -L"$out" -lstitch -Xlinker -rpath -Xlinker @executable_path/../Frameworks -o "$bundle/MacOS/Pattern"
codesign --force --deep -s - "$out/Pattern.app"
