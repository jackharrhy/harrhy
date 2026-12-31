/*
 * sunset_dusk.c - Animated dusk sky, stars, and sea reflection (strict ISO C89).
 *
 * Crucible visitor study ported onto author-level sdk/fb_paint.h.
 */
#define W 160U
#define H 100U
#include "fb_paint.h"

static int t;

static void reset(void) {
    t = 0;
}

static void paint(fb_u8 *pixels) {
    fb_u32 ux, uy;
    for (uy = 0U; uy < H; uy++) {
        for (ux = 0U; ux < W; ux++) {
            fb_u32 i = 4U * (uy * W + ux);
            int x = (int)ux;
            int y = (int)uy;
            int a = x - 80;
            int b = y - 36;
            int d = a * a + b * b;
            int r = 32 + y * 2;
            int g = 19 + y / 2;
            int k = 78 + y;

            if (d < 625 && (y < 40 || (y % 5) != 0)) {
                r = 255;
                g = 224 - y * 2;
                k = 88;
            }
            if (y < 34 && ((ux * 137U + uy * 73U + ux * uy * 13U) % 307U) == 0U) {
                r = 255;
                g = 255;
                k = 255;
            }
            if (y >= 64) {
                int z = y - 64;
                int w = (x * 7 + y * 17 + t * 2) % 43;
                r = 17;
                g = 28;
                k = 73 + z;
                if (a * a < 400 + z * 14 && w < 15) {
                    r = 255;
                    g = 110 + z;
                    k = 99;
                } else if (w < 4) {
                    r = 53;
                    g = 135;
                    k = 169;
                }
            } else if (y > 37 + (a < 0 ? a : -a) / 4 + 32 + ((x * 3 / 7) % 6)) {
                r = 25;
                g = 17;
                k = 54;
            }
            pixels[i] = (fb_u8)r;
            pixels[i + 1U] = (fb_u8)g;
            pixels[i + 2U] = (fb_u8)k;
            pixels[i + 3U] = 255U;
        }
    }
    t = (t + 1) % 43;
}
