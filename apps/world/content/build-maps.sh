#!/usr/bin/env bash
set -euo pipefail

content=$(cd -- "$(dirname -- "$0")" && pwd)
linux_tools=${HARRHY_WORLD_ERICW_LINUX_TOOLS:-"$HOME/.local/lib/ericw-tools/2.0.0-alpha11-linux"}
native_tools=${HARRHY_WORLD_ERICW_TOOLS:-"$HOME/.local/lib/ericw-tools/2.0.0-alpha11"}

run_tool() {
  local work=$1
  local tool=$2
  shift 2
  docker run --rm --platform linux/amd64 \
    -v "$linux_tools:/tools:ro" \
    -v "$work:/work" \
    -v "$content:/wad:ro" \
    ubuntu:24.04 "/tools/$tool" "$@"
}

build_one() {
  local name=$1
  local work="$content/.bsp-work-$name"
  rm -rf -- "$work"
  mkdir -p -- "$work"
  trap 'rm -rf -- "$work"' RETURN
  cp -- "$content/$name.map" "$work/$name.map"
  echo "Compiling $name.map -> $name.bsp..."
  run_tool "$work" qbsp -threads 1 -hlbsp -leaktest -wadpath /wad "/work/$name.map" >/dev/null
  if [[ ! -s "$work/$name.prt" || -e "$work/$name.pts" || -e "$work/$name.lin" ]]; then
    echo "$name did not pass sealing checks." >&2
    exit 1
  fi
  run_tool "$work" vis -threads 1 "/work/$name.bsp" >/dev/null
  run_tool "$work" light -threads 1 -extra "/work/$name.bsp" >/dev/null
  local info
  info=$(run_tool "$work" bspinfo "/work/$name.bsp")
  echo "$info" | grep -q 'BSP is version Half-Life BSP'
  echo "$info" | grep -Eq 'lightdata[[:space:]]+[1-9][0-9]*$'
  echo "$info" | grep -Eq 'visdata[[:space:]]+[1-9][0-9]*$'
  cp -- "$work/$name.bsp" "$content/$name.bsp"
  rm -rf -- "$work"
  echo "Built sealed GoldSrc BSP30 with visibility and RGB lighting: $name.bsp"
}

targets=("$@")
if [[ ${#targets[@]} -eq 0 ]]; then
  targets=(hall systems-garden surf)
fi
for name in "${targets[@]}"; do
  build_one "$name"
done
