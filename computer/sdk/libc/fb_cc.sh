#!/usr/bin/env bash
# fb_cc.sh [--board | --efi] [--simd] [--cuse] [--sjlj]
# Publish only requested archives. Each invocation owns its scratch objects.
set -euo pipefail

LIBC_DIR="$(cd "$(dirname "$0")" && pwd)"
CLANG="${CLANG:-clang}"
AR_BIN="${AR:-$("${CLANG}" -print-prog-name=llvm-ar)}"
if ! command -v "$AR_BIN" >/dev/null; then
    AR_BIN=ar
fi
target=fe-wasm32
simd=0 cuse=0 sjlj=0
for arg in "$@"; do
    case "$arg" in
        --board) target=fb-w32 ;;
        --efi) target=efi-arm64 ;;
        --simd) simd=1 ;;
        --cuse) cuse=1 ;;
        --sjlj) sjlj=1 ;;
        *) echo "unknown option $arg" >&2; exit 2 ;;
    esac
done
if [[ $sjlj == 1 && $target != fb-w32 || $simd == 1 && $target == efi-arm64 ]]; then
    echo "SJLJ requires --board and SIMD requires a Wasm target" >&2
    exit 2
fi

out="${FB_LIBC_BUILD_DIR:-$LIBC_DIR/build}/$target"
mkdir -p "$out"
obj="$(mktemp -d "$out/objects.XXXXXX")"
trap 'rm -rf "$obj"' EXIT

flags=(-std=c99 -pedantic -Wall -Wextra -Werror -ffreestanding -fno-builtin -nostdlib
       -O2 -ffp-contract=off -fno-math-errno -I"$LIBC_DIR/include")
if [[ $target == efi-arm64 ]]; then
    flags+=(--target=aarch64-pc-windows-msvc -mno-stack-arg-probe -ffunction-sections -fdata-sections)
else
    flags+=(--target=wasm32-unknown-unknown -mbulk-memory -mno-simd128)
fi

build_archive() {
    local archive="libfb_$1.a" dir="$2" unit
    local objects=()
    shift 2
    for unit in "$@"; do
        "$CLANG" "${flags[@]}" -c "$LIBC_DIR/$dir/$unit.c" -o "$obj/$unit.o"
        objects+=("$obj/$unit.o")
    done
    if [[ $archive == libfb_sjlj_w32.a ]]; then
        # LLVM 23 references the longjmp tag externally. Define it in the
        # guest archive so the board never imports an exception from a host.
        printf '.globl __c_longjmp\n.tagtype __c_longjmp i32\n__c_longjmp:\n' |
            "$CLANG" --target=wasm32 -x assembler -c - -o "$obj/longjmp_tag.o"
        objects+=("$obj/longjmp_tag.o")
    fi
    if [[ $AR_BIN == ar && $(uname) == Darwin ]]; then
        ZERO_AR_DATE=1 ar rcS "$obj/$archive" "${objects[@]}"
    else
        "$AR_BIN" rcsD "$obj/$archive" "${objects[@]}"
    fi
    mv "$obj/$archive" "$out/$archive"
    echo "built $out/$archive"
}

core=(fb_malloc fb_mem fb_string fb_stdio fb_math fb_time)
build_archive core src "${core[@]}"
if [[ $simd == 1 ]]; then
    (flags+=(-msimd128); build_archive simd src "${core[@]}")
fi
if [[ $cuse == 1 ]]; then
    build_archive cuse cuse fb_flash_cache fb_cuse
fi
if [[ $sjlj == 1 ]]; then
    # The longjmp implementation itself must not use -wasm-enable-sjlj.
    flags+=(-Os -fwasm-exceptions -mllvm -wasm-use-legacy-eh=false)
    build_archive sjlj_w32 src fb_sjlj
fi
