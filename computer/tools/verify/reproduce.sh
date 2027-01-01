#!/usr/bin/env bash
# Run from computer/. Build twice even when the result already exists in the store.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
revision=$(git rev-parse HEAD)
out=${1:?Pass a new output directory and optionally world, native or windows}
package=${2:-world}
case "$package" in
  world|native|windows) ;;
  *) echo "Expected world, native or windows" >&2; exit 1 ;;
esac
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
    build() {
      local selector=$1 link=$2
      local options=("${flags[@]}")
      if [[ "$checkout" != a ]]; then
        options+=(--offline --rebuild)
      elif nix path-info "${flags[@]}" ".#$selector" >/dev/null 2>&1; then
        options+=(--rebuild)
      fi
      echo "Building $selector at $revision in $checkout"
      nix build "${options[@]}" -L --out-link "$link" ".#$selector"
    }
    if [[ "$package" != world ]]; then
      build "$package.libraries" "$work/$checkout-libraries" &
      libraries=$!
      build "$package.aot" "$work/$checkout-aot" || { wait "$libraries" || true; exit 1; }
      wait "$libraries"
    fi
    build "$package" "$work/$checkout-result"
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
if [[ "$package" == native ]]; then
  # Keep a GC root for the ELF interpreter and runtime dependencies.
  nix-store --add-root "$out" --indirect -r "$(readlink "$first")" >/dev/null
else
  cp -R "$first/." "$out"
fi
