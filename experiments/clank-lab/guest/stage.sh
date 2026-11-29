#!/usr/bin/env bash
set -euo pipefail
here=$(cd -- "$(dirname -- "$0")" && pwd)
stage=$(cd -- "${1:?usage: guest/stage.sh <unLAB staging directory>}" && pwd)
command -v mkfs.erofs >/dev/null || { echo 'Need erofs-utils >= 1.8 with zstd (mkfs.erofs on PATH)' >&2; exit 1; }
work=$(mktemp -d)
script=$(mktemp "$stage/.clank-guest.XXXXXXXX.mjs")
trap 'rm -rf -- "$work"; rm -f -- "$script"' EXIT
cp "$here"/{guest.mjs,stream.mjs,package.json,package-lock.json,apks.sha256} "$work/"
cp "$here/build-image.mjs" "$script"
(
  cd "$work"
  npm ci --ignore-scripts --no-audit --no-fund
  node_modules/.bin/esbuild guest.mjs --bundle --platform=node --format=esm --target=node24 \
    --external:bufferutil --external:utf-8-validate \
    --banner:js='import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' \
    --outfile=guest.bundle.mjs
  mv guest.bundle.mjs guest.mjs
  mirror=https://repo.c48.uk/alpine/v3.24/main/aarch64
  while read -r hash file; do
    if [ -n "${CLANK_APK_CACHE:-}" ]; then
      cp -- "$CLANK_APK_CACHE/$file" .
    else
      curl -fsSL "$mirror/$file" -o "$file"
    fi
  done <apks.sha256
  sha256sum --check apks.sha256
)
node "$script" "$stage/public/distros" "$work"
