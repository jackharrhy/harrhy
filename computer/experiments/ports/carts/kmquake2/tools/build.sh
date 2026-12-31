#!/bin/sh
set -eu
umask 077
: "${T:?Set SOURCE to the absolute path of Blendo source checkout}"
: "${DATA:?Set DATA to the extracted baseq2 directory containing both games}"
test -x "$FOOTBAG" && test -f "$GL_HEADER" || { echo "Missing Footbag CLI or SDL2 GL header" >&2; exit 1; }
for name in default.cfg maps/bar1.bsp maps/hof1.bsp maps/lob1.bsp maps/parlo1.bsp maps/vidroom.bsp; do
    test -f "$DATA/$name" || { echo "Missing $name" >&2; exit 1; }
done
# Avoid accidentally including a player's save directory, binaries or symlinks.
if find "$DATA" \( -type l -o -name save -o -name config.cfg -o -name '*.dylib' -o -name '*.exe' \) -print | grep -q .; then
    echo "Use a clean extracted game-data directory" >&2
    exit 1
fi
mkdir -p "$CACHE/deps"
fetch() {
    if [ ! -f "$1" ]; then
        curl -fsSL --retry 2 "$2" -o "$1.part"
        mv "$1.part" "$1"
    fi
    printf '%s  %s\n' "$3" "$1" | shasum -a 256 -c -
}
cd "$CACHE"
fetch wasi.tar.gz https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-35/wasi-sdk-35.0-arm64-macos.tar.gz 257b6c4cf1fa06006418c59e7c53a5ccf7d7020a8f18698ddef5550c17db3109
fetch deps/libogg-1.3.5.tar.xz https://downloads.xiph.org/releases/ogg/libogg-1.3.5.tar.xz c4d91be36fc8e54deae7575241e03f4211eb102afb3fc0775fbbc1b740016705
fetch deps/libvorbis-1.3.7.tar.xz https://downloads.xiph.org/releases/vorbis/libvorbis-1.3.7.tar.xz b33cc4934322bcbf6efcbacf49e3ca01aadbea4114ec9589d1b1e9d20f72954b
fetch deps/zlib.tar.gz https://zlib.net/fossils/zlib-1.3.1.tar.gz 9a93b2b7dfdac77ceba5a558a580e74667dd6fede4585b91eefb60f03b72df23
if [ ! -x "$U/bin/clang" ]; then
    mkdir -p "$U"
    tar -xf wasi.tar.gz -C "$U" --strip-components=1
fi
# Fresh object tree per build. Never delete a directory named by the caller.
W=$(mktemp -d "$CACHE/build.XXXXXXXX")
trap 'case "$W" in "$CACHE"/build.????????) /usr/bin/trash "$W" ;; esac' EXIT
S="$W/src"
export W S
mkdir -p "$W/media/carts" "$W/inc" "$W/deps"
for file in deps/libogg-1.3.5.tar.xz deps/libvorbis-1.3.7.tar.xz deps/zlib.tar.gz;do
    tar -xf "$file" -C "$W/deps"
done
cp -R "$DATA" "$W/media/carts/baseq2"
cd "$W/media/carts"
# The read-only file lookup is case-insensitive. Keep its byte order stable.
find baseq2 -type f -exec stat -f '%N %z' {} + > "$W/files"
awk 'NF != 2 || $1 !~ /^[a-zA-Z0-9_.\/-]+$/ || seen[tolower($1)]++ {exit 1}
    {print tolower($1),$1,$2}' "$W/files" > "$W/keys"
sort "$W/keys" | awk '{printf "{\"%s\",%d},\n",$2,$3}' > "$W/inc/files.inc"
cd "$Q"
sh prepare.sh
sh compile.sh
sh link.sh
cc -std=c89 -I"$A/sdk" tools/bom.c "$A/sdk/fb_bom.c" -o "$W/bom"
"$W/bom" > "$W/game.fbm1"
cp -R "$Q" "$W/port"
mkdir -p "$W/port/sdk"
cp -R "$A/sdk/gl" "$W/port/sdk/"
"$FOOTBAG" pack "$W/km.wasm" --data "$W/media" --src "$W/port" --bom "$W/game.fbm1" \
    --meta id=thirty_flights --meta 'title=Thirty Flights of Loving' --meta category=games \
    --meta flags=audio,keys --meta default_w=960 --meta default_h=640 \
    --meta 'summary=Blendo Games. Includes Gravity Bone and both developer commentaries.' \
    -o "$W/cart.wasm" --json
"$FOOTBAG" inspect "$W/cart.wasm" --verify --json > "$W/inspect.json"
mv "$W/cart.wasm" "$CART"
printf 'Verified %s\n' "$CART"
