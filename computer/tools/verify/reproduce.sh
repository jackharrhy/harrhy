#!/usr/bin/env bash
# Run from computer/. Build twice even when the result already exists in the store.
set -euo pipefail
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
flags=(--no-update-lock-file --option sandbox true --option sandbox-fallback false)
for checkout in a longer-world-build; do
  git clone --quiet --shared --no-checkout "$root" "$work/$checkout"
  (
    cd "$work/$checkout"
    git checkout --quiet --detach "$revision"
    cd computer
    if [[ "$checkout" == a ]]; then
      # Do not count a previous invocation or a binary substitute as a fresh build.
      if nix path-info "${flags[@]}" .#world >/dev/null 2>&1; then
        flags+=(--rebuild)
      fi
    else
      flags+=(--offline --rebuild)
    fi
    echo "Building World at $revision in $checkout"
    nix build "${flags[@]}" -L --out-link "$work/$checkout-result" .#world
    git -C .. diff --exit-code HEAD --
  )
done
first=$work/a-result
second=$work/longer-world-build-result
# --rebuild checks the entire NAR against the existing result. Both links
# must also resolve to the same derivation output across the two checkouts.
test "$(readlink "$first")" = "$(readlink "$second")"
nix hash path "$(readlink "$first")"
mkdir -p "$(dirname "$out")"
cp -R "$first/." "$out"
