#!/usr/bin/env bash
# Build the window and install it as ~/Applications/Board.app (no Dock icon).
set -euo pipefail
cd "$(dirname "$0")"
swift build -c release
app="$HOME/Applications/Board.app"
mkdir -p "$app/Contents/MacOS"
cp .build/release/Board "$app/Contents/MacOS/Board"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>Board</string>
  <key>CFBundleIdentifier</key><string>ca.harrhy.board</string>
  <key>CFBundleName</key><string>Board</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSUIElement</key><true/>
</dict>
</plist>
PLIST
codesign --force --sign - "$app" >/dev/null 2>&1 || true
echo "Installed $app"
