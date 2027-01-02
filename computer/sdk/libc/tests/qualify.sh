#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
lib=$(cd "$(dirname "$0")/.." && pwd)
sdk=$(dirname "$lib")
work=$(mktemp -d "${TMPDIR:-/tmp}/fb-libc.XXXXXXXX")
trap 'rm -r "$work"' EXIT
cd "$work"
export TMPDIR=$work FB_LIBC_BUILD_DIR=$work
if [[ -x /opt/homebrew/opt/llvm/bin/clang ]]; then PATH=/opt/homebrew/opt/llvm/bin:$PATH; fi
export CLANG=${CLANG:-clang}
nm=${NM:-llvm-nm}
flags=(-std=c99 -pedantic -Wall -Wextra -Werror -ffreestanding -fno-builtin -nostdlib -ffp-contract=off -fno-math-errno -O2 -I "$lib/include")
efi=(--target=aarch64-pc-windows-msvc -mno-stack-arg-probe -ffunction-sections -fdata-sections -ffp-contract=off -fno-math-errno)
objects=(qualify.o fb_malloc.o fb_mem.o fb_string.o fb_time.o fb_math.o fb_stdio.o)
compile() {
    local size=$1; shift
    "$CLANG" "${flags[@]}" "$@" -Xclang -fdump-record-layouts -c "$lib/src/fb_malloc.c" -o fb_malloc.o >layouts
    sed -n '/| struct fb_tlsf_blk$/,/^$/p' layouts >block
    grep -Eq '^ *16 \| .* next_free$' block
    grep -Fq "[sizeof=$size," block
    "$CLANG" "${flags[@]}" "$@" -c "$lib"/src/fb_{mem,string,time,math,stdio}.c "$lib/tests/qualify.c"
}
compile 32 "${efi[@]}"
"$CLANG" "${flags[@]}" "${efi[@]}" -c "$sdk/fe_libc_vfs.c" -o fe_libc_vfs.obj
"$CLANG" "${flags[@]}" "${efi[@]}" -S "$lib"/src/fb_{mem,string}.c
for op in memcpy memmove memset memcmp memchr; do grep -q "^$op:" fb_mem.s; done
if grep -E '^[[:space:]]*(bl?|b\.[a-z]+|[ct]bn?z)[[:space:]]+.*mem(cpy|move|set|cmp|chr)([^a-z_]|$)' fb_mem.s fb_string.s || grep -q fb_libc_ fb_mem.s; then exit 1; fi
"$nm" -u fb_mem.o >undefined
test ! -s undefined
"$CLANG" "${efi[@]}" -std=c89 -pedantic -Wall -Wextra -Wcast-align -Werror -DFE_EFI -ffreestanding -fno-builtin -nostdinc -I "$sdk" -O2 -c "$sdk"/{fe_posix,fb_boot_info}.c
# Link the SDK against a minimal host. Board firmware lives outside this tree.
"$CLANG" "${flags[@]}" "${efi[@]}" -I "$sdk" -DFE_EFI -c "$lib/tests/efi_link.c" -o efi_link.o
lld-link /subsystem:efi_application /machine:arm64 /entry:efi_main /nodefaultlib /opt:ref /out:BOOTAA64.EFI fb_mem.o fe_posix.o fb_boot_info.o efi_link.o
echo "EFI codec link passed"
if [[ ${1:-} == --ubsan ]]; then flags+=(-fsanitize=undefined -fsanitize-trap=all); fi
compile "$((16 + $(getconf LONG_BIT) / 4))" -fPIC -fno-stack-protector -ffunction-sections -fdata-sections
if [[ $(uname) == Darwin ]]; then
    "$CLANG" -dynamiclib -Wl,-dead_strip,-exported_symbol,_qualify "${objects[@]}" -o "$work/native.so"
else
    echo '{ global: qualify; local: *; };' > native.map
    "$CLANG" -shared -nostdlib -Wl,--gc-sections,--version-script=native.map "${objects[@]}" -o "$work/native.so"
fi
"$nm" -u native.so >undefined
test ! -s undefined
"$CLANG" "$lib/tests/native.c" "$work/native.so" -o native
./native
echo "Native qualification passed"
wasm() {
    wasm-ld --no-entry --export=qualify --export=__heap_base --initial-heap=2147483648 --no-growable-memory "$@" -o qualify.wasm
    node - <<'JS'
const m = new WebAssembly.Module(require("node:fs").readFileSync("qualify.wasm"));
if (WebAssembly.Module.imports(m).length) throw Error("unexpected host imports");
const {qualify,__heap_base,memory} = new WebAssembly.Instance(m).exports;
if (memory.buffer.byteLength - __heap_base.value < 2**31) throw Error("short heap");
const line = qualify(__heap_base.value,50000);
if (line) throw Error("qualify.c failure at line " + line);
JS
}
for mode in -mno-bulk-memory -mbulk-memory; do
    compile 24 --target=wasm32-unknown-unknown "$mode"
    wasm "${objects[@]}"
done

# Exercise the same page provider and allocator as the Wasm cart linker.
"$CLANG" "${flags[@]}" --target=wasm32 -I "$sdk" -DFE_WASM_GROWABLE -DFE_WASM_TX_CAP=65536 \
    -c "$sdk/fe_wasm_rt.c" -o grow.o
"$CLANG" "${flags[@]}" --target=wasm32 -DFB_TLSF_GROWABLE -c "$lib/src/fb_malloc.c" -o heap.o
wasm-ld --no-entry --allow-undefined --export=malloc --export=free --export=realloc \
    --export=fb_libc_heap_used --export=fb_libc_heap_reset grow.o heap.o fb_mem.o fb_string.o fb_time.o fb_stdio.o -o grow.wasm
node - <<'JS'
const assert = require("node:assert/strict");
const mod = new WebAssembly.Module(require("node:fs").readFileSync("grow.wasm"));
const unused = () => { throw Error("unexpected cart call"); };
const {exports:w} = new WebAssembly.Instance(mod, {env:{
  fe_cart_init:unused,fe_cart_tick:unused,fe_tick_decode:unused,
}});
const mib = 1024*1024;
const limit = 300*mib;
assert.equal(w.fe_wasm_configure(limit,65536),0);
assert.ok(w.memory.buffer.byteLength < mib);
const a = w.malloc(16);
assert.ok(a);
new Uint8Array(w.memory.buffer)[a] = 77;
const b = w.malloc(40*mib);
assert.ok(b);
new Uint8Array(w.memory.buffer)[b] = 99;
assert.equal(w.realloc(b,260*mib),b);
const data = new Uint8Array(w.memory.buffer);
data[b+260*mib-1] = 37;
assert.ok(data.length > 256*mib && data.length <= limit);
const used = w.fb_libc_heap_used();
assert.equal(w.malloc(64*mib),0);
assert.equal(w.malloc(0xffffffe0),0);
assert.equal(w.realloc(b,limit),0);
assert.equal(w.fb_libc_heap_used(),used);
assert.equal(data[a],77);
assert.equal(data[b],99);
assert.equal(data[b+260*mib-1],37);
w.free(a);
w.free(b);
assert.equal(w.fb_libc_heap_used(),0);
assert.equal(w.malloc(259*mib),a);
w.fb_libc_heap_reset();
assert.equal(w.malloc(64),a);
console.log("TLSF grew past 256 MiB, preserved blocks after denial and coalesced on free");
JS
bash "$lib/fb_cc.sh"
core=fe-wasm32/libfb_core.a
test "$(ls -A fe-wasm32)" = libfb_core.a
if grep -aEq 'fb_sjlj|exception-handling|simd128' "$core"; then exit 1; fi
cp "$core" before.a
bash "$lib/fb_cc.sh" --board --cuse --sjlj
bash "$lib/fb_cc.sh" --efi --cuse
bash "$lib/fb_cc.sh" --simd
cmp "$core" before.a
grep -aq simd128 fe-wasm32/libfb_simd.a
if grep -aq fb_sjlj fe-wasm32/libfb_simd.a; then exit 1; fi
for file in fb-w32/libfb_sjlj_w32.a fb-w32/libfb_cuse.a efi-arm64/libfb_core.a; do test -f "$file"; done
wasm qualify.o "$core"
echo "Wasm32 scalar, bulk memory and archive qualification passed"
