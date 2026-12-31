/*
 * calm_field.c - Last Light pocket seascape (strict ISO C89).
 *
 * Crucible visitor seascape with rotating lighthouse beam, drifting clouds,
 * gulls, and moving sailboat ported onto author-level sdk/fb_paint.h.
 */
#define W 160
#define H 100
#include "fb_paint.h"

#define INK 0x151537

static fb_u8 *frame;
static int t;

static int mix(int a, int b, int n, int d) {
    int q = d - n;
    return (((a >> 16) * q + (b >> 16) * n) / d << 16) |
           (((((a >> 8) & 255) * q + ((b >> 8) & 255) * n) / d) << 8) |
           (((a & 255) * q + (b & 255) * n) / d);
}

static void dot(int x, int y, int c) {
    int i;
    if (x < 0 || x >= W || y < 0 || y >= H) {
        return;
    }
    i = 4 * (y * W + x);
    frame[i] = (fb_u8)(c >> 16);
    frame[i + 1] = (fb_u8)(c >> 8);
    frame[i + 2] = (fb_u8)c;
    frame[i + 3] = 255U;
}

static void wash(int x, int y, int c, int n) {
    int i;
    int base;
    if (x < 0 || x >= W || y < 0 || y >= H) {
        return;
    }
    i = 4 * (y * W + x);
    base = ((int)frame[i] << 16) | ((int)frame[i + 1] << 8) | (int)frame[i + 2];
    dot(x, y, mix(base, c, n, 100));
}

static void box(int x, int y, int w, int h, int c) {
    int i, j;
    for (j = 0; j < h; j++) {
        for (i = 0; i < w; i++) {
            dot(x + i, y + j, c);
        }
    }
}

static int mag(int a) {
    return a < 0 ? -a : a;
}

static int wave(int n, int m) {
    return mag(n % (4 * m) - 2 * m) - m;
}

static int noise(int n) {
    fb_u32 r = (fb_u32)n * 2654435761U;
    r ^= r >> 13;
    r *= 2246822519U;
    return (int)(r >> 24);
}

static void sky(void) {
    int x, y, c, r, i, k, w, a, b;
    for (y = 0; y < 62; y++) {
        c = y < 34 ? mix(0x21184f, 0xc25189, y, 34) : mix(0xc25189, 0xffae64, y - 34, 27);
        for (x = 0; x < W; x++) {
            r = (x - 52) * (x - 52) + (y - 54) * (y - 54);
            k = c;
            if (r < 1681) {
                k = mix(c, 0xff7b52, 1681 - r, 2100);
            }
            if (r <= 289) {
                k = mix(0xfffac2, 0xffbe62, y - 37, 25);
            }
            dot(x, y, k);
        }
    }
    for (i = 1; i < 42; i++) {
        x = noise(i) % W;
        y = noise(i + 45) % 27;
        wash(x, y, 0xfffbea, 50 + wave(t + i * 17, 34));
    }
    for (i = 0; i < 14; i++) {
        y = 26 + noise(i + 81) % 34;
        x = (noise(i + 3) + t / 13) % 218 - 48;
        w = 8 + noise(i + 15) % 30;
        c = mix(0x923f81, 0xff7956, y - 26, 34);
        box(x, y, w, 1, c);
        box(x + w / 3, y - 1, w / 2, 1, c);
        box(x + 6, y + 1, w / 2, 1, mix(c, 0xffb278, 1, 2));
    }
    for (i = 0; i < 3; i++) {
        x = (t / 4 + 71 + i * 9) % 190 - 15;
        y = 31 + i * 3 + wave(t / 6 + i, 3);
        dot(x, y, INK);
        a = wave(t / 3 + 4 * i, 2) > 0 ? 0 : 1;
        for (b = -1; b <= 1; b += 2) {
            dot(x + b, y - a, INK);
            dot(x + 2 * b, y - 1 - a, INK);
        }
    }
    for (x = 0; x < W; x++) {
        a = mag(x - 12);
        b = mag(x - 101);
        y = 51 + a / 3 + wave(x + 7, 3) / 2 + noise(x) / 120;
        if (54 + b / 3 + wave(x, 4) / 2 < y) {
            y = 54 + b / 3 + wave(x, 4) / 2;
        }
        box(x, y, 1, 62 - y, 0x8b406a);
        y = 56 + mag(x - 3) / 5 + wave(x, 3) / 2;
        box(x, y, 1, 62 - y, 0x512e60);
    }
}

static void sea(void) {
    int x, y, i, c, s, d, g, p;
    for (y = 0; y < 38; y++) {
        c = y < 13 ? mix(0xe07485, 0x624388, y, 13) : mix(0x624388, 0x13224c, y - 13, 24);
        g = noise(y + 11);
        for (x = 0; x < W; x++) {
            i = (x + 32 + wave(t / 3 + g, 14)) / (2 + y / 7);
            s = noise(i + 211 * y);
            p = wave(t / 2 + s + g, 24);
            d = mag(x - 52 + wave(t / 4 + g, 6));
            if (d < 19 + y / 3 && s + p * 2 > 44 + y * 4 + d * 2) {
                dot(x, y + 62, s + p * 2 > 167 + y * 2 + d * 3 ? 0xffeb90 : 0xff945a);
            } else if (s + p > 228) {
                dot(x, y + 62, mix(c, 0xff90ad, 1, 3));
            } else if (s + p < 72) {
                dot(x, y + 62, mix(c, INK, 1, 3));
            } else {
                dot(x, y + 62, c);
            }
        }
    }
    x = 9 + (t / 9 + 19) % 92;
    y = 76 + wave(t / 7, 2) / 2;
    box(x - 7, y, 15, 1, INK);
    box(x - 5, y + 1, 11, 1, INK);
    box(x, y - 13, 1, 13, INK);
    for (i = 0; i < 10; i++) {
        box(x - i / 2 - 1, y - 11 + i, 1 + i / 2, 1, 0x482049);
        box(x + 2, y - 10 + i, i / 2, 1, 0xffcf91);
    }
    for (i = 1; i < 6; i++) {
        box(x - 4 + wave(t / 4 + i * 2, 3), y + 1 + i * 2, 9 - i, 1, 0x31204c);
    }
}

static void headland(void) {
    int x, y, i, k, r, dx, dy;
    for (x = 87; x < W; x++) {
        y = x < 107 ? 73 - (x - 87) * 4 / 5 : 57 - mag(wave(x + 11, 8)) / 4;
        if (x > 130) {
            y += (x - 130) / 4;
        }
        y += noise(x / 3) / 95;
        k = 79 + (x - 87) / 4 + noise(x / 4) / 65;
        box(x, y, 1, k - y, INK);
        box(x, y, 1, 2, 0x593053);
        if (noise(x / 3) % 4 == 0) {
            box(x, y + 2, 1, (k - y) / 2, 0x32214a);
        }
        box(x, k, 1, 1 + wave(x / 5 + t / 5, 2) / 2, 0x94618c);
        for (i = k + 2; i < 100; i++) {
            if (noise(x / 6 + i * 71) + wave(t / 3 + i, 12) > 80 + (i - k) * 7) {
                dot(x, i, INK);
            }
        }
    }
    for (i = 0; i < 114; i++) {
        k = wave(t + 72, 85);
        x = 120 + (k < 0 ? -i : i);
        if (x < 0 || x >= W) {
            break;
        }
        y = 23 + i * (85 - mag(k)) / 330;
        r = 1 + i / 13;
        for (dy = -r; dy <= r; dy++) {
            wash(x, y + dy, 0xffec9e, (120 - i) * (r + 1 - mag(dy)) / (2 * r + 2));
        }
    }
    box(128, 49, 15, 10, INK);
    for (i = 0; i < 6; i++) {
        box(134 - i * 2, 44 + i, 4 + i * 3, 1, 0x371d3d);
    }
    box(130, 51, 3, 3, 0xffab55);
    box(137, 51, 2, 3, 0xffd377);
    for (i = 0; i < 29; i++) {
        k = 4 + i / 10;
        box(120 - k, 28 + i, 2 * k + 1, 1, INK);
        box(121 - k, 28 + i, k + 1, 1, (i / 7) % 2 ? 0xc03652 : 0xffc292);
        box(120, 28 + i, k - 1, 1, (i / 7) % 2 ? 0x732144 : 0x8e6482);
    }
    box(120, 33, 2, 3, INK);
    box(120, 43, 2, 3, INK);
    box(118, 51, 4, 6, INK);
    box(113, 27, 15, 2, INK);
    box(116, 20, 9, 7, INK);
    box(117, 21, 7, 5, 0xffb13d);
    for (i = 0; i < 5; i++) {
        box(119 - i, 16 + i, 3 + 2 * i, 1, INK);
    }
    box(120, 13, 1, 4, INK);
    dot(120, 13, 0xff615a);
    for (dx = -8; dx <= 8; dx++) {
        for (dy = -8; dy <= 8; dy++) {
            r = dx * dx + dy * dy;
            if (r < 65) {
                wash(120 + dx, 23 + dy, 0xffda63, (65 - r) / 2);
            }
        }
    }
    box(119, 21, 3, 5, 0xfffee3);
}

static void reset(void) {
    t = 0;
}

static void paint(fb_u8 *rgba) {
    frame = rgba;
    sky();
    sea();
    headland();
    t = (t + 1) % 1000000;
    frame = 0;
}
