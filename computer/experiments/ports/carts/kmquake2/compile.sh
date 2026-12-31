#!/bin/sh
set -eu
cd "$W"
export CC="$U/bin/clang"
export OPT="-O3 -ffunction-sections -fdata-sections -DNDEBUG -std=gnu11 -fno-strict-aliasing -Wno-implicit-function-declaration -Wno-int-conversion -Wno-incompatible-pointer-types -Wno-incompatible-function-pointer-types -Wno-deprecated-non-prototype -Wno-error=return-type -w"
export INCS="-I$W/inc -I$W/deps/zlib-1.3.1 -I$W/deps/libogg-1.3.5/include -I$W/deps/libvorbis-1.3.7/include -I$W/deps/libvorbis-1.3.7/lib"
export FLAGS="-D_GNU_SOURCE -D__linux__ -DNO_SDL_GLEXT -DC_ONLY -DUSE_FILE32API -DKMQUAKE2_VERSION=\"0.20\" -DSAVENAME=\"thirtyflightsofloving\""
if [ ! -e obj/deps.a ]; then
 (
 cd deps
 for c in libogg-1.3.5/src/bitwise.c libogg-1.3.5/src/framing.c;do echo "$c";done
 for x in mdct smallft block envelope window lsp lpc analysis synthesis psy info floor1 floor0 res0 mapping0 registry codebook sharedbook lookup bitrate vorbisfile;do echo libvorbis-1.3.7/lib/$x.c;done
 for x in adler32 compress crc32 deflate inffast inflate inftrees trees uncompr zutil;do echo zlib-1.3.1/$x.c;done
 ) >deps.list
 mkdir -p obj/deps
 xargs -P8 -n1 sh -c 'exec "$CC" $OPT $INCS -D_GNU_SOURCE -c "deps/$0" -o "obj/deps/$(basename "$0").o"' <deps.list
 "$U/bin/llvm-ar" rcs obj/deps.a obj/deps/*.o
fi
for module in client game; do
 mkdir -p "obj/$module"
 export group="$module"
 grep -v "^tfol/g_functable.c$" "$module.list" >"build-$module.list"
 xargs -P8 -n1 sh -c '
 o="obj/$group/$(basename "$0").o"
 if test "$o" -nt "src/$0" && test "$o" -nt "$Q/${group}_abi.h" && test "$o" -nt "$Q/game_symbols.h"; then exit 0; fi
 extra="-include $Q/client_abi.h"; if [ "$group" = game ]; then extra="-include $Q/game_symbols.h -include $Q/game_abi.h"; fi
 exec "$CC" ${OPT% -w} -Wno-everything -Werror=incompatible-function-pointer-types $INCS $FLAGS $extra -DWINDOWNAME="\"Thirty Flights of Loving\"" -c "src/$0" -o "$o"' < "build-$module.list"
done
# The upstream symbol list mixes functions and objects. Wasm addresses
# these separately. Preserve slot order and derive object types from this build.
"$U/bin/llvm-nm" -g --defined-only obj/game/*.o |
 awk 'NR==FNR{alias[$3]=$2;next} $2~/^[DBRCS]$/{print ($3 in alias?alias[$3]:$3)}' "$Q/game_symbols.h" - >data.list
awk 'NR==FNR{data[$1]=1;next} /^FUNTAB\(/{k=$0;gsub(/^FUNTAB\(|\).*$/,"",k); if (k in data) sub(/^FUNTAB/,"DATATAB")} {print}' data.list src/tfol/functions.inl > func.tmp
mv func.tmp src/tfol/functions.inl
"$CC" $OPT $INCS $FLAGS -include "$Q/game_symbols.h" -include "$Q/game_abi.h" -c src/tfol/g_functable.c -o obj/game/g_functable.c.o
