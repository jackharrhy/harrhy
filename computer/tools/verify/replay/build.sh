#!/usr/bin/env bash
# Run on an Apple Silicon Nix builder. Only the isolated probe is cross-built.
set -euo pipefail
cd "$(dirname "$0")/../../.."
root="$PWD/tools/verify/replay"
stage="$PWD/target/replay"
mkdir -p target
if [[ ! -d "$stage" ]]; then
  python3 "$root/stage.py" "${CONTRIB:-$HOME/repos/contrib}" "$stage"
fi
hash=$(nix hash path "$stage/libs")
if [[ "$hash" != "sha256-NfzPpHDWKqz+6IL5YjTQU1qZ5L8Ggj1SsK+hOFRAV5E=" ]]; then
  echo "Unexpected staged source tree. Check the pins and sparse checkout." >&2
  exit 1
fi
for target in "$@"; do
  case "$target" in
    mac|linux|windows) ;;
    *) echo "Expected mac, linux or windows" >&2; exit 1 ;;
  esac
  mkdir -p "$stage/$target"
  for part in build graph; do
    output=$(nix build --impure --no-link --print-out-paths --cores 4 --expr \
      "(import $root/replay.nix { target=\"$target\"; sources=builtins.path {path=$stage/libs; name=\"sources\";}; }).$part")
    cp -R "$output/." "$stage/$target/"
  done
  cp "$root/run.py" "$stage/$target/"
done
