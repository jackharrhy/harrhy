/*
 * disc_lab.c - Retained-surface diagonal-striped gold disc (strict ISO C89).
 *
 * Uploads once on init and emits 0 command bytes on idle ticks via FB_PAINT_RETAINED.
 */
#define W 160U
#define H 100U
#define FB_PAINT_RETAINED 1
#include "fb_paint.h"

static void reset(void) {}

static void paint(fb_u8 *pixels) {
    fb_u32 x, y;
    for (y = 0U; y < H; y++) {
        for (x = 0U; x < W; x++) {
            fb_u32 i = 4U * (y * W + x);
            fb_u32 dx = x > 80U ? x - 80U : 80U - x;
            fb_u32 dy = y > 50U ? y - 50U : 50U - y;
            int glow = (dx * dx + dy * dy < 1800U) && (((x + y) % 13U) < 4U);

            pixels[i] = glow ? 255U : 8U;
            pixels[i + 1U] = glow ? 190U : 18U;
            pixels[i + 2U] = glow ? 75U : 35U;
            pixels[i + 3U] = 255U;
        }
    }
}
