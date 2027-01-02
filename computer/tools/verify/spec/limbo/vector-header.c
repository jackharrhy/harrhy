/* Emit the canonical FGS1 descriptors and unit rectangle for the Limbo
 * binding. The placeholder instance only reserves a directory entry. */
#include <stdio.h>
#include "fb_vec.h"
int main(void) {
    fb_u8 arena[4096], encoded[4096];
    fb_arena_t a;
    fb_vec_builder_t b;
    fb_u32 n,i;
    fb_arena_init(&a,arena,sizeof arena);
    if (!fb_vec_begin_caps(&b,&a,9600,5400,FB_PLOT_MED_DISPLAY_UI,0,8,1,1,0,0)) return 1;
    fb_vec_add_instance(&b,0,fb_vec_unit_rect(&b),0,0,1,0,0,1,0);
    if (!fb_vec_finish(&b,encoded,sizeof encoded,&n)) return 1;
    n -= FB_VEC_INSTANCE_STRIDE;
    puts("header := array[] of {");
    for(i=0;i<n;i++) printf("byte %u%s",encoded[i],i+1==n?"\n":",");
    puts("};");
    return 0;
}
