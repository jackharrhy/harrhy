/* Unaligned little-endian scalars shared by FBA1 and FE. */
#ifndef FB_BYTES_H
#define FB_BYTES_H
#include "fb_arena.h"

typedef char fb_bytes_assert_float[(sizeof(float) == 4) ? 1 : -1];
FB_C_LOCAL fb_u16 fb_rd_u16(const fb_u8 *p) {
    return (fb_u16)(p[0] | ((fb_u32)p[1] << 8));
}
FB_C_LOCAL fb_u32 fb_rd_u32(const fb_u8 *p) {
    return (fb_u32)p[0] | ((fb_u32)p[1] << 8)
        | ((fb_u32)p[2] << 16) | ((fb_u32)p[3] << 24);
}
FB_C_LOCAL void fb_wr_u16(fb_u8 *p, fb_u16 v) {
    p[0] = (fb_u8)v;
    p[1] = (fb_u8)(v >> 8);
}
FB_C_LOCAL void fb_wr_u32(fb_u8 *p, fb_u32 v) {
    p[0] = (fb_u8)v;
    p[1] = (fb_u8)(v >> 8);
    p[2] = (fb_u8)(v >> 16);
    p[3] = (fb_u8)(v >> 24);
}
FB_C_LOCAL float fb_rd_f32(const fb_u8 *p) {
    fb_u32 bits = fb_rd_u32(p);
    float f;
    fb_mem_copy(&f, &bits, 4U);
    return f;
}
FB_C_LOCAL void fb_wr_f32(fb_u8 *p, float f) {
    fb_u32 bits;
    fb_mem_copy(&bits, &f, 4U);
    fb_wr_u32(p, bits);
}

#endif
