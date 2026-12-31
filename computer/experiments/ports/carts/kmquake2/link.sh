#!/bin/sh
set -eu
cd "$W"
cc="$U/bin/clang"
mkdir -p obj/port
flags="-O3 -ffunction-sections -fdata-sections -DNDEBUG -std=gnu11 -fno-strict-aliasing -D_GNU_SOURCE -D__linux__ -DNO_SDL_GLEXT -DC_ONLY -DUSE_FILE32API -DFE_WASM_NO_LIBC -DFE_WASM_GROWABLE -DFE_WASM_TX_CAP=4194304 -DFE_WASM_RX_CAP=15360"
includes="-I$W/inc -I$W/deps/zlib-1.3.1 -I$S -I$A/sdk -I$A/sdk/gl -I$Q"
for c in "$Q"/*.c "$A/sdk/gl/fe_gl.c" "$A/sdk"/fe_wasm_rt.c "$A/sdk"/fe_posix.c; do
    o=obj/port/$(basename "$c").o
    test "$o" -nt "$c" && test "$o" -nt "$Q/link.sh" && test "$o" -nt "$A/sdk/fe_posix.h" && test "$o" -nt "$A/sdk/fe_clip.h" && test "$o" -nt inc/files.inc && continue
    "$cc" $flags $includes -Wno-macro-redefined -Wno-implicit-function-declaration -Wno-deprecated-non-prototype -c "$c" -o "$o"
done
wrap=
for s in fopen mkdir stat rename remove sbrk getenv putenv time; do wrap="$wrap --wrap=$s"; done
if [ ! -f obj/libsealed.a ]; then
    cp "$U/share/wasi-sysroot/lib/wasm32-wasip1/libc.a" obj/libsealed.a
    "$U/bin/llvm-ar" d obj/libsealed.a __wasilibc_real.c.obj
fi
echo fe_sys >imports
"$U/bin/wasm-ld" --no-entry --export=__wasm_call_ctors --export-memory --stack-first -z stack-size=2097152 \
    --max-memory=4294901760 --allow-undefined-file=imports \
    $wrap obj/port/*.o obj/client/*.o obj/game/*.o obj/deps.a \
    obj/libsealed.a \
    "$U"/lib/clang/*/lib/wasm32-unknown-wasip1/libclang_rt.builtins.a \
    --error-limit=0 --Map=link.map -o debug.wasm
"$U/bin/llvm-strip" --strip-all -o km.wasm debug.wasm
