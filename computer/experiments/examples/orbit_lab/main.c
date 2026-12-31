/*
 * orbit_lab.c - Retained-surface orbital bands and gold ring (strict ISO C89).
 *
 * Uploads once on init and emits 0 command bytes on idle ticks via FB_PAINT_RETAINED.
 */
#define W 240U
#define H 160U
#define FB_PAINT_RETAINED 1
#include "fb_paint.h"

static void reset(void) {}

static void paint(fb_u8 *pixels) {
    fb_u32 x, y;
    for (y = 0U; y < H; y++) {
        for (x = 0U; x < W; x++) {
            fb_i32 dx = (fb_i32)x - 120;
            fb_i32 dy = (fb_i32)y - 80;
            fb_u32 d = (fb_u32)(dx * dx + dy * dy);
            fb_u32 i = 4U * (y * W + x);
            fb_u32 band = (d / 100U) % 7U;
            fb_u32 glow = (x + y) / 5U;
            fb_u8 r, g, b;

            if (d < 6000U && d > 1000U && ((d / 100U) % 3U) == 0U) {
                r = 244U;
                g = 196U;
                b = 115U;
            } else if (d < 9000U) {
                r = (fb_u8)(18U + band * 7U);
                g = (fb_u8)(36U + (glow % 30U));
                b = (fb_u8)(76U + band * 18U);
            } else {
                r = (fb_u8)(8U + (glow % 8U));
                g = (fb_u8)(15U + (glow % 12U));
                b = (fb_u8)(31U + (glow % 22U));
            }
            pixels[i] = r;
            pixels[i + 1U] = g;
            pixels[i + 2U] = b;
            pixels[i + 3U] = 255U;
        }
    }
}
