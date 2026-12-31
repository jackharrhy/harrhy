#!/bin/sh
# Work only on a private copy of the pinned Blendo tree.
set -eu
cd "$W"
mkdir -p inc/GL inc/SDL2 inc/ogg obj src
git -C "$T" archive 245e73bb183396319d75d4ca79e4421670a73be3 | tar -xf - -C src
cp "$A/sdk/libc/include/setjmp.h" inc/
# SDL's header supplies constants and typedefs only. SDL never enters the guest.
sed '/^#include "SDL_config.h"/d' "$GL_HEADER" >inc/GL/gl.h
: >inc/GL/glu.h
echo 'void *SDL_GL_GetProcAddress(const char *name);' >inc/SDL2/SDL.h
cat >inc/ogg/config_types.h <<'EOF'
#include <stdint.h>
typedef int16_t ogg_int16_t;
typedef uint16_t ogg_uint16_t;
typedef int32_t ogg_int32_t;
typedef uint32_t ogg_uint32_t;
typedef int64_t ogg_int64_t;
typedef uint64_t ogg_uint64_t;
EOF
cd src
# Select the exact upstream objects. The guest supplies the platform drivers.
make -Bn targets BUILDDIR=build CC=clang SDL_CONFIG=true |
 awk '/ -c / {for(i=1;i<=NF;i++) if ($i ~ /^[a-z]+\/.*\.c$/ && $i !~ /^unix\/(sys_unix|qsh_unix|gl_sdl|qgl_unix|net_udp|snd_sdl)\.c$/) print $i}' > ../client.list
make -Bn -C tfol CC=clang |awk '/ -shared / {for (i=1;i<=NF;i++) if ($i ~ /\.c$/) print "tfol/" $i}' > ../game.list
test "$(wc -l < ../client.list)" -gt 85
test "$(wc -l < ../game.list)" -gt 65
# Use the in-tree stb codecs in place of platform PNG and JPEG libraries.
sed -e '40,43d' -e '1059,1468d' renderer/r_image.c > ../image.tmp
mv ../image.tmp renderer/r_image.c
sed -e '40,43d' -e '541,633d' -e '668,906d' renderer/r_misc.c > ../misc.tmp
mv ../misc.tmp renderer/r_misc.c
# Preserve the real in-process client/server packet queues.
{ echo '#include "qcommon/qcommon.h"'; sed -n '42,60p;265,286p;294,307p' unix/net_udp.c; } > ../inc/loopback.inc

sed -i '' '/#define FUNTAB(name) void/i\
#define DATATAB(name) extern char name;
 /#define FUNTAB(name) name,/i\
#undef DATATAB\
#define DATATAB(name) (void *)\&name,
 /#define FUNTAB(name) #name,/i\
#undef DATATAB\
#define DATATAB(name) #name,
' tfol/g_functable.c
# Match the declared argument counts. Native ABIs ignore surplus arguments.
sed -i '' '973s/0, 0,0/0, 0/;983s/0, 0,0/0, 0/;993s/0, 0,0/0, 0/;1578s/0, 0, 0/0, 0/' client/cl_tempent.c
sed -i '' '/^void infantry_die/s/int damage);/int damage, vec3_t point);/;s/infantry_die (self, inflictor, attacker, damage);/infantry_die (self, inflictor, attacker, damage, self->s.origin);/' tfol/g_turret.c
sed -i '' 's/^#define _mkdir mkdir/#define _mkdir(path) mkdir(path, 0700)/' tfol/acesrc/acebot_nodes.c tfol/g_misc.c tfol/g_monster.c tfol/g_patchplayermodels.c
sh "$Q/callbacks.sh"
touch $(cat ../client.list ../game.list)
# Allocate storage for the renderer's native function-pointer declarations.
sed -n '52,441{s/^extern//; /qgl.*;/p;}' renderer/qgl.h > ../inc/qgl.inc
