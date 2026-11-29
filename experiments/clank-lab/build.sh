#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
root=$PWD
stage=$(mktemp -d .build-stage.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
commit=1f0fbbceda12daf5947994d86d605d6b6c54b263
curl -fsSL "https://codeload.github.com/gregbell/unlab/tar.gz/$commit" -o "$stage/source.tar.gz"
printf '%s  %s\n' e7541f11a12b7622b9a9d4fa8616f6549b57c8a07bed80d83315206cbf3d9f65 "$stage/source.tar.gz" | sha256sum --check
tar -xzf "$stage/source.tar.gz" --strip-components=1 -C "$stage"
rm "$stage/source.tar.gz"
cp -R browser "$stage/src/clank-lab"
cp index.html vite.config.ts "$stage/"
(
  cd "$stage"
  npm ci --ignore-scripts --no-audit --no-fund
  npm ci --prefix src/clank-lab --ignore-scripts --no-audit --no-fund
  npm run distros -- alpine
  "$root/guest/stage.sh" .
  find public -mindepth 1 -maxdepth 1 ! -name distros -exec rm -rf -- {} +
  cp LICENSE public/LICENSE.unlab.txt
  node_modules/.bin/tsc -p src/clank-lab/tsconfig.json
  npm run build
)
rm -rf -- "$root/.build"
mv -- "$stage" "$root/.build"
