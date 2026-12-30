/*
 * fb_paint.h - Author-level direct command-buffer RGBA8 painter (strict ISO C89).
 *
 * Define FB_PAINT_W and FB_PAINT_H (or shorthand W and H) before including, and
 * supply `static void reset(void)` and `static void paint(fb_u8 *rgba)`.
 * The lent RGBA8 slice expires when `paint` returns; fill all 4*W*H bytes.
 *
 * Define FB_PAINT_RETAINED to 1 for static pictures: uploads once on the first
 * tick and emits 0 bytes on subsequent ticks (99.83% less command traffic over
 * 600 ticks) until `fb_paint_dirty()` or `fe_cart_init()` is called.
 * Zero changes to `fe_posix.h`, zero new syscalls, zero heap, zero libc.
 */
#ifndef FB_PAINT_H_INCLUDED
#define FB_PAINT_H_INCLUDED

#include "fe_posix.h"

#ifndef FB_PAINT_W
#  ifdef W
#    define FB_PAINT_W W
#  endif
#endif
#ifndef FB_PAINT_H_DIM
#  ifdef FB_PAINT_H
#    define FB_PAINT_H_DIM FB_PAINT_H
#  elif defined(H)
#    define FB_PAINT_H_DIM H
#  endif
#endif
#ifndef FB_PAINT_TEX_ID
#  define FB_PAINT_TEX_ID 1U
#endif
#ifndef FB_PAINT_RETAINED
#  define FB_PAINT_RETAINED 0
#endif

#if !defined(FB_PAINT_W) || !defined(FB_PAINT_H_DIM)
#  error Define FB_PAINT_W and FB_PAINT_H (or W and H) before including fb_paint.h
#elif (FB_PAINT_W) < 1U || (FB_PAINT_H_DIM) < 1U || \
      (FB_PAINT_W) > FE_MAX_TEXTURE_EDGE || (FB_PAINT_H_DIM) > FE_MAX_TEXTURE_EDGE
#  error Bad dimensions for fb_paint.h
#elif (FB_PAINT_W) > FE_MAX_TEX_UPLOAD_BYTES / 4U / (FB_PAINT_H_DIM)
#  error Dimensions exceed FE_MAX_TEX_UPLOAD_BYTES budget
#endif

static void reset(void);
static void paint(fb_u8 *rgba);

#if FB_PAINT_RETAINED
static int fb_paint_posted = 0;

FB_C_LOCAL void fb_paint_dirty(void) {
    fb_paint_posted = 0;
}
#endif

fb_i32 fe_cart_init(fe_host_h host) {
    (void)host;
#if FB_PAINT_RETAINED
    fb_paint_posted = 0;
#endif
    reset();
    return FE_OK;
}

void fe_cart_destroy(void) {}

fb_i32 fe_cart_tick(fe_host_h host, const fb_u8 *rx, fb_u32 len, fb_u8 *tx, fb_u32 cap) {
    fb_u8 *pixels;
    fb_i32 total;
    (void)host;
    (void)rx;
    (void)len;
#if FB_PAINT_RETAINED
    if (fb_paint_posted) {
        return 0;
    }
#endif
    if (cap > FE_MAX_TX) return FE_ERR_OVERFLOW;
    total = fe_frame_rgba8(tx, cap, FB_PAINT_TEX_ID, FB_PAINT_W, FB_PAINT_H_DIM, &pixels);
    if (total < 0) return total;
    paint(pixels);
#if FB_PAINT_RETAINED
    fb_paint_posted = 1;
#endif
    return total;
}

#endif /* FB_PAINT_H_INCLUDED */
