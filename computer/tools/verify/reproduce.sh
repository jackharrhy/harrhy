#!/usr/bin/env bash
# Run inside the locked Nix shell, from computer/. Only export a verified pair.
set -euo pipefail
: "${IN_NIX_SHELL:?Run in the ComputerJack Nix shell}"
: "${WASI_SDK_PATH:?Missing pinned WASI SDK}"
root=$(git rev-parse --show-toplevel)
revision=$(git rev-parse HEAD)
out=${1:?Pass a new directory for the verified browser build}
if [[ -e "$out" || -L "$out" ]]; then
  echo "Output already exists: $out" >&2
  exit 1
fi
git -C "$root" diff --quiet "$revision" -- || { echo "Commit your changes before rebuilding $revision" >&2; exit 1; }
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
export COMPUTER_OPT=-o:minimal
for checkout in a longer-world-build; do
  git clone --quiet --shared --no-checkout "$root" "$work/$checkout"
  (
    cd "$work/$checkout"
    git checkout --quiet --detach "$revision"
    pnpm install --filter @harrhy/computer-host --frozen-lockfile --ignore-scripts --config.enable-global-virtual-store=false
    cd computer
    node build.ts web target/web ../games/world
    git -C .. diff --exit-code HEAD --
  )
done
first=$work/a/computer/target/web/play
second=$work/longer-world-build/computer/target/web/play
echo "Verifying World at $revision"
node "$work/a/computer/tools/verify/release.ts" "$first" "$second"
mkdir -p "$(dirname "$out")"
cp -R "$first" "$out"
