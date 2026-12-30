#ifndef FB_CANVAS_H
#define FB_CANVAS_H
#include "fe_posix.h"
#include "fb_color.h"

#define STITCH_PI      3.14159265358979323846f
#define STITCH_TWO_PI  6.28318530717958647692f
#define STITCH_HALF_PI 1.57079632679489661923f

#define STITCH_ADDER_W 320U
#define STITCH_ADDER_H 200U

#define STITCH_CUBE_DEF_W 240U
#define STITCH_CUBE_DEF_H 180U
#define STITCH_CUBE_MIN_W 140U
#define STITCH_CUBE_MIN_H 110U
#define STITCH_CUBE_HDR_H 18U

#define STITCH_NESTED_DEF_W 340U
#define STITCH_NESTED_DEF_H 210U
#define STITCH_NESTED_MIN_W 200U
#define STITCH_NESTED_MIN_H 150U
#define STITCH_NESTED_TOP_H 22U

/* --- Embedded 5x7 Pixel Font (ASCII 32..95, bit 4 = left col, bit 0 = right col) --- */

static const fb_u8 g_font5x7[64][7] = {
    { 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00 }, /* 32 ' ' */
    { 0x04, 0x04, 0x04, 0x04, 0x04, 0x00, 0x04 }, /* 33 '!' */
    { 0x0A, 0x0A, 0x00, 0x00, 0x00, 0x00, 0x00 }, /* 34 '"' */
    { 0x0A, 0x0A, 0x1F, 0x0A, 0x1F, 0x0A, 0x0A }, /* 35 '#' */
    { 0x04, 0x0F, 0x14, 0x0E, 0x05, 0x1E, 0x04 }, /* 36 '$' */
    { 0x18, 0x19, 0x02, 0x04, 0x08, 0x13, 0x03 }, /* 37 '%' */
    { 0x0C, 0x12, 0x14, 0x08, 0x15, 0x12, 0x0D }, /* 38 '&' */
    { 0x04, 0x04, 0x08, 0x00, 0x00, 0x00, 0x00 }, /* 39 ''' */
    { 0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02 }, /* 40 '(' */
    { 0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08 }, /* 41 ')' */
    { 0x00, 0x04, 0x15, 0x0E, 0x15, 0x04, 0x00 }, /* 42 '*' */
    { 0x00, 0x04, 0x04, 0x1F, 0x04, 0x04, 0x00 }, /* 43 '+' */
    { 0x00, 0x00, 0x00, 0x00, 0x04, 0x04, 0x08 }, /* 44 ',' */
    { 0x00, 0x00, 0x00, 0x1F, 0x00, 0x00, 0x00 }, /* 45 '-' */
    { 0x00, 0x00, 0x00, 0x00, 0x00, 0x0C, 0x0C }, /* 46 '.' */
    { 0x01, 0x01, 0x02, 0x04, 0x08, 0x10, 0x10 }, /* 47 '/' */
    { 0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E }, /* 48 '0' */
    { 0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E }, /* 49 '1' */
    { 0x0E, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1F }, /* 50 '2' */
    { 0x0E, 0x11, 0x01, 0x06, 0x01, 0x11, 0x0E }, /* 51 '3' */
    { 0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02 }, /* 52 '4' */
    { 0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E }, /* 53 '5' */
    { 0x06, 0x08, 0x10, 0x1E, 0x11, 0x11, 0x0E }, /* 54 '6' */
    { 0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08 }, /* 55 '7' */
    { 0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E }, /* 56 '8' */
    { 0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C }, /* 57 '9' */
    { 0x00, 0x04, 0x04, 0x00, 0x04, 0x04, 0x00 }, /* 58 ':' */
    { 0x00, 0x04, 0x04, 0x00, 0x04, 0x04, 0x08 }, /* 59 ';' */
    { 0x02, 0x04, 0x08, 0x10, 0x08, 0x04, 0x02 }, /* 60 '<' */
    { 0x00, 0x00, 0x1F, 0x00, 0x1F, 0x00, 0x00 }, /* 61 '=' */
    { 0x08, 0x04, 0x02, 0x01, 0x02, 0x04, 0x08 }, /* 62 '>' */
    { 0x0E, 0x11, 0x01, 0x02, 0x04, 0x00, 0x04 }, /* 63 '?' */
    { 0x0E, 0x11, 0x17, 0x15, 0x17, 0x10, 0x0E }, /* 64 '@' */
    { 0x0E, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11 }, /* 65 'A' */
    { 0x1E, 0x11, 0x11, 0x1E, 0x11, 0x11, 0x1E }, /* 66 'B' */
    { 0x0E, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0E }, /* 67 'C' */
    { 0x1C, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1C }, /* 68 'D' */
    { 0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x1F }, /* 69 'E' */
    { 0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x10 }, /* 70 'F' */
    { 0x0E, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0E }, /* 71 'G' */
    { 0x11, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11 }, /* 72 'H' */
    { 0x0E, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E }, /* 73 'I' */
    { 0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0C }, /* 74 'J' */
    { 0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11 }, /* 75 'K' */
    { 0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1F }, /* 76 'L' */
    { 0x11, 0x1B, 0x15, 0x15, 0x11, 0x11, 0x11 }, /* 77 'M' */
    { 0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11 }, /* 78 'N' */
    { 0x0E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E }, /* 79 'O' */
    { 0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10, 0x10 }, /* 80 'P' */
    { 0x0E, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0D }, /* 81 'Q' */
    { 0x1E, 0x11, 0x11, 0x1E, 0x14, 0x12, 0x11 }, /* 82 'R' */
    { 0x0E, 0x11, 0x10, 0x0E, 0x01, 0x11, 0x0E }, /* 83 'S' */
    { 0x1F, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04 }, /* 84 'T' */
    { 0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E }, /* 85 'U' */
    { 0x11, 0x11, 0x11, 0x11, 0x11, 0x0A, 0x04 }, /* 86 'V' */
    { 0x11, 0x11, 0x11, 0x15, 0x15, 0x1B, 0x11 }, /* 87 'W' */
    { 0x11, 0x11, 0x0A, 0x04, 0x0A, 0x11, 0x11 }, /* 88 'X' */
    { 0x11, 0x11, 0x0A, 0x04, 0x04, 0x04, 0x04 }, /* 89 'Y' */
    { 0x1F, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1F }, /* 90 'Z' */
    { 0x0E, 0x08, 0x08, 0x08, 0x08, 0x08, 0x0E }, /* 91 '[' */
    { 0x10, 0x10, 0x08, 0x04, 0x02, 0x01, 0x01 }, /* 92 '\' */
    { 0x0E, 0x02, 0x02, 0x02, 0x02, 0x02, 0x0E }, /* 93 ']' */
    { 0x04, 0x0A, 0x11, 0x00, 0x00, 0x00, 0x00 }, /* 94 '^' */
    { 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1F }  /* 95 '_' */
};

/* --- FB-STD-008 Theme Palettes (Zero Hardcoded Hex, Opaque RGBA8) --- */

typedef struct {
    fb_u32 bg_card;
    fb_u32 bg_header;
    fb_u32 bg_well;
    fb_u32 bg_well_alt;
    fb_u32 grid;
    fb_u32 border;
    fb_u32 border_strong;
    fb_u32 ink_primary;
    fb_u32 ink_secondary;
    fb_u32 ink_muted;
    fb_u32 on_accent;
    fb_u32 cobalt_hi;
    fb_u32 cobalt_mid;
    fb_u32 cobalt_soft;
    fb_u32 vermilion_hi;
    fb_u32 vermilion_mid;
    fb_u32 vermilion_soft;
    fb_u32 amber_hi;
    fb_u32 amber_mid;
    fb_u32 amber_soft;
    fb_u32 emerald_hi;
    fb_u32 emerald_glow;
    fb_u32 emerald_soft;
    fb_u32 led_off_fill;
    fb_u32 led_off_ring;
    fb_u32 highlight_dot;
} pane_pal_t;

static pane_pal_t g_pal[2];
static int g_pal_ready = 0;

FB_C_LOCAL const pane_pal_t *pane_palette(fb_u8 dark) {
    if (!g_pal_ready) {
        pane_pal_t *lt = &g_pal[0];
        pane_pal_t *dk = &g_pal[1];
        fb_oklab_t dk_slate;
        fb_oklab_t dk_hdr;
        fb_oklab_t lt_grid;
        fb_oklab_t dk_grid;
        fb_oklab_t lt_bdr;

        /* Theme 0: Daylight Bond (archival warm cream W97 + crisp ink + pigment accents) */
        lt_grid = fb_oklab_mix(fb_color_neutral(10U), fb_color_neutral(11U), 0.40f);
        lt_bdr  = fb_oklab_mix(fb_color_neutral(8U), fb_color_neutral(9U), 0.35f);

        lt->bg_card        = fb_oklab_to_srgb8(fb_color_warm(12U), 255U);
        lt->bg_header      = fb_oklab_to_srgb8(fb_color_neutral(11U), 255U);
        lt->bg_well        = fb_oklab_to_srgb8(fb_color_neutral(13U), 255U);
        lt->bg_well_alt    = fb_oklab_to_srgb8(fb_color_neutral(10U), 255U);
        lt->grid           = fb_oklab_to_srgb8(lt_grid, 255U);
        lt->border         = fb_oklab_to_srgb8(lt_bdr, 255U);
        lt->border_strong  = fb_oklab_to_srgb8(fb_color_neutral(5U), 255U);
        lt->ink_primary    = fb_oklab_to_srgb8(fb_color_neutral(1U), 255U);
        lt->ink_secondary  = fb_oklab_to_srgb8(fb_color_neutral(4U), 255U);
        lt->ink_muted      = fb_oklab_to_srgb8(fb_color_neutral(6U), 255U);
        lt->on_accent      = fb_oklab_to_srgb8(fb_color_neutral(13U), 255U);

        lt->cobalt_hi      = fb_oklab_to_srgb8(fb_color_matrix(8U, 2U, FB_COLOR_GRADE_STANDARD), 255U);
        lt->cobalt_mid     = fb_oklab_to_srgb8(fb_color_matrix(7U, 5U, FB_COLOR_GRADE_STANDARD), 255U);
        lt->cobalt_soft    = fb_oklab_to_srgb8(fb_color_matrix(8U, 8U, FB_COLOR_GRADE_MUTED), 255U);

        lt->vermilion_hi   = fb_oklab_to_srgb8(fb_color_matrix(1U, 2U, FB_COLOR_GRADE_STANDARD), 255U);
        lt->vermilion_mid  = fb_oklab_to_srgb8(fb_color_matrix(1U, 5U, FB_COLOR_GRADE_STANDARD), 255U);
        lt->vermilion_soft = fb_oklab_to_srgb8(fb_color_matrix(1U, 8U, FB_COLOR_GRADE_MUTED), 255U);

        lt->amber_hi       = fb_oklab_to_srgb8(fb_color_matrix(2U, 2U, FB_COLOR_GRADE_STANDARD), 255U);
        lt->amber_mid      = fb_oklab_to_srgb8(fb_color_matrix(2U, 5U, FB_COLOR_GRADE_STANDARD), 255U);
        lt->amber_soft     = fb_oklab_to_srgb8(fb_color_matrix(2U, 8U, FB_COLOR_GRADE_MUTED), 255U);

        lt->emerald_hi     = fb_oklab_to_srgb8(fb_color_matrix(5U, 2U, FB_COLOR_GRADE_STANDARD), 255U);
        lt->emerald_glow   = fb_oklab_to_srgb8(fb_color_matrix(5U, 5U, FB_COLOR_GRADE_STANDARD), 255U);
        lt->emerald_soft   = fb_oklab_to_srgb8(fb_color_matrix(5U, 8U, FB_COLOR_GRADE_MUTED), 255U);

        lt->led_off_fill   = fb_oklab_to_srgb8(fb_color_neutral(9U), 255U);
        lt->led_off_ring   = fb_oklab_to_srgb8(fb_color_neutral(6U), 255U);
        lt->highlight_dot  = fb_oklab_to_srgb8(fb_color_neutral(13U), 255U);

        /* Theme 1: Playground Graphite Dark (deep cool slate + luminous signals) */
        dk_slate = fb_oklab_mix(fb_color_neutral(2U), fb_color_matrix(8U, 0U, FB_COLOR_GRADE_MUTED), 0.28f);
        dk_hdr   = fb_oklab_mix(fb_color_neutral(1U), fb_color_matrix(8U, 0U, FB_COLOR_GRADE_MUTED), 0.20f);
        dk_grid  = fb_oklab_mix(fb_color_neutral(2U), fb_color_neutral(3U), 0.65f);

        dk->bg_card        = fb_oklab_to_srgb8(dk_slate, 255U);
        dk->bg_header      = fb_oklab_to_srgb8(dk_hdr, 255U);
        dk->bg_well        = fb_oklab_to_srgb8(fb_color_neutral(1U), 255U);
        dk->bg_well_alt    = fb_oklab_to_srgb8(fb_color_neutral(3U), 255U);
        dk->grid           = fb_oklab_to_srgb8(dk_grid, 255U);
        dk->border         = fb_oklab_to_srgb8(fb_color_neutral(4U), 255U);
        dk->border_strong  = fb_oklab_to_srgb8(fb_color_neutral(6U), 255U);
        dk->ink_primary    = fb_oklab_to_srgb8(fb_color_neutral(11U), 255U);
        dk->ink_secondary  = fb_oklab_to_srgb8(fb_color_neutral(8U), 255U);
        dk->ink_muted      = fb_oklab_to_srgb8(fb_color_neutral(6U), 255U);
        dk->on_accent      = fb_oklab_to_srgb8(fb_color_neutral(1U), 255U);

        dk->cobalt_hi      = fb_oklab_to_srgb8(fb_color_matrix(7U, 6U, FB_COLOR_GRADE_STANDARD), 255U);
        dk->cobalt_mid     = fb_oklab_to_srgb8(fb_color_matrix(8U, 3U, FB_COLOR_GRADE_STANDARD), 255U);
        dk->cobalt_soft    = fb_oklab_to_srgb8(fb_color_matrix(8U, 0U, FB_COLOR_GRADE_MUTED), 255U);

        dk->vermilion_hi   = fb_oklab_to_srgb8(fb_color_matrix(1U, 5U, FB_COLOR_GRADE_STANDARD), 255U);
        dk->vermilion_mid  = fb_oklab_to_srgb8(fb_color_matrix(1U, 2U, FB_COLOR_GRADE_STANDARD), 255U);
        dk->vermilion_soft = fb_oklab_to_srgb8(fb_color_matrix(1U, 0U, FB_COLOR_GRADE_MUTED), 255U);

        dk->amber_hi       = fb_oklab_to_srgb8(fb_color_matrix(2U, 6U, FB_COLOR_GRADE_STANDARD), 255U);
        dk->amber_mid      = fb_oklab_to_srgb8(fb_color_matrix(2U, 3U, FB_COLOR_GRADE_STANDARD), 255U);
        dk->amber_soft     = fb_oklab_to_srgb8(fb_color_matrix(2U, 0U, FB_COLOR_GRADE_MUTED), 255U);

        dk->emerald_hi     = fb_oklab_to_srgb8(fb_color_matrix(5U, 6U, FB_COLOR_GRADE_STANDARD), 255U);
        dk->emerald_glow   = fb_oklab_to_srgb8(fb_color_matrix(5U, 7U, FB_COLOR_GRADE_STANDARD), 255U);
        dk->emerald_soft   = fb_oklab_to_srgb8(fb_color_matrix(5U, 0U, FB_COLOR_GRADE_MUTED), 255U);

        dk->led_off_fill   = fb_oklab_to_srgb8(fb_color_neutral(2U), 255U);
        dk->led_off_ring   = fb_oklab_to_srgb8(fb_color_neutral(5U), 255U);
        dk->highlight_dot  = fb_oklab_to_srgb8(fb_color_neutral(13U), 255U);

        g_pal_ready = 1;
    }
    return dark ? &g_pal[1] : &g_pal[0];
}

/* --- 2D Software Canvas & Clipping Primitives --- */

typedef struct {
    fb_u8 *px;
    fb_u32 w;
    fb_u32 h;
    fb_i32 cx0;
    fb_i32 cy0;
    fb_i32 cx1;
    fb_i32 cy1;
} pane_canvas_t;

FB_C_LOCAL void canvas_init(pane_canvas_t *c, fb_u8 *px, fb_u32 w, fb_u32 h) {
    c->px = px;
    c->w = w;
    c->h = h;
    c->cx0 = 0;
    c->cy0 = 0;
    c->cx1 = (fb_i32)w;
    c->cy1 = (fb_i32)h;
}

FB_C_LOCAL void canvas_set_clip(pane_canvas_t *c, fb_i32 x0, fb_i32 y0, fb_i32 x1, fb_i32 y1) {
    if (x0 < 0) x0 = 0;
    if (y0 < 0) y0 = 0;
    if (x1 > (fb_i32)c->w) x1 = (fb_i32)c->w;
    if (y1 > (fb_i32)c->h) y1 = (fb_i32)c->h;
    if (x1 < x0) x1 = x0;
    if (y1 < y0) y1 = y0;
    c->cx0 = x0;
    c->cy0 = y0;
    c->cx1 = x1;
    c->cy1 = y1;
}

FB_C_LOCAL void px_put(const pane_canvas_t *c, fb_i32 x, fb_i32 y, fb_u32 col) {
    fb_u8 *p;
    if (x < c->cx0 || x >= c->cx1 || y < c->cy0 || y >= c->cy1) {
        return;
    }
    p = c->px + (((fb_u32)y * c->w + (fb_u32)x) * 4U);
    p[0] = (fb_u8)(col & 0xFFU);
    p[1] = (fb_u8)((col >> 8) & 0xFFU);
    p[2] = (fb_u8)((col >> 16) & 0xFFU);
    p[3] = 0xFFU;
}

FB_C_LOCAL void px_blend(const pane_canvas_t *c, fb_i32 x, fb_i32 y, fb_u32 col, fb_u32 alpha) {
    fb_u8 *p;
    fb_u32 sr, sg, sb;
    fb_u32 dr, dg, db;
    fb_u32 inv;
    if (x < c->cx0 || x >= c->cx1 || y < c->cy0 || y >= c->cy1) {
        return;
    }
    if (alpha >= 255U) {
        px_put(c, x, y, col);
        return;
    }
    if (alpha == 0U) {
        return;
    }
    p = c->px + (((fb_u32)y * c->w + (fb_u32)x) * 4U);
    sr = col & 0xFFU;
    sg = (col >> 8) & 0xFFU;
    sb = (col >> 16) & 0xFFU;
    dr = (fb_u32)p[0];
    dg = (fb_u32)p[1];
    db = (fb_u32)p[2];
    inv = 255U - alpha;
    p[0] = (fb_u8)((sr * alpha + dr * inv + 127U) / 255U);
    p[1] = (fb_u8)((sg * alpha + dg * inv + 127U) / 255U);
    p[2] = (fb_u8)((sb * alpha + db * inv + 127U) / 255U);
    p[3] = 0xFFU;
}

FB_C_LOCAL void draw_rect(const pane_canvas_t *c, fb_i32 x, fb_i32 y, fb_i32 rw, fb_i32 rh, fb_u32 col) {
    fb_i32 x0, y0, x1, y1, py, px;
    fb_u8 r, g, b;
    if (rw <= 0 || rh <= 0) {
        return;
    }
    x0 = (x < c->cx0) ? c->cx0 : x;
    y0 = (y < c->cy0) ? c->cy0 : y;
    x1 = (x + rw > c->cx1) ? c->cx1 : (x + rw);
    y1 = (y + rh > c->cy1) ? c->cy1 : (y + rh);
    if (x0 >= x1 || y0 >= y1) {
        return;
    }
    r = (fb_u8)(col & 0xFFU);
    g = (fb_u8)((col >> 8) & 0xFFU);
    b = (fb_u8)((col >> 16) & 0xFFU);
    for (py = y0; py < y1; ++py) {
        fb_u8 *row = c->px + (((fb_u32)py * c->w + (fb_u32)x0) * 4U);
        for (px = x0; px < x1; ++px) {
            row[0] = r;
            row[1] = g;
            row[2] = b;
            row[3] = 0xFFU;
            row += 4;
        }
    }
}

FB_C_LOCAL void draw_hline(const pane_canvas_t *c, fb_i32 x0, fb_i32 x1, fb_i32 y, fb_u32 col) {
    if (x1 < x0) {
        fb_i32 tmp = x0;
        x0 = x1;
        x1 = tmp;
    }
    draw_rect(c, x0, y, x1 - x0 + 1, 1, col);
}

FB_C_LOCAL void draw_vline(const pane_canvas_t *c, fb_i32 x, fb_i32 y0, fb_i32 y1, fb_u32 col) {
    if (y1 < y0) {
        fb_i32 tmp = y0;
        y0 = y1;
        y1 = tmp;
    }
    draw_rect(c, x, y0, 1, y1 - y0 + 1, col);
}

FB_C_LOCAL void draw_rect_outline(const pane_canvas_t *c, fb_i32 x, fb_i32 y, fb_i32 rw, fb_i32 rh, fb_u32 col) {
    if (rw <= 0 || rh <= 0) {
        return;
    }
    draw_hline(c, x, x + rw - 1, y, col);
    draw_hline(c, x, x + rw - 1, y + rh - 1, col);
    draw_vline(c, x, y, y + rh - 1, col);
    draw_vline(c, x + rw - 1, y, y + rh - 1, col);
}

FB_C_LOCAL void draw_rect_border(const pane_canvas_t *c, fb_i32 x, fb_i32 y, fb_i32 rw, fb_i32 rh,
                             fb_u32 fill, fb_u32 border) {
    draw_rect(c, x, y, rw, rh, fill);
    draw_rect_outline(c, x, y, rw, rh, border);
}

FB_C_LOCAL void draw_line(const pane_canvas_t *c, fb_i32 x0, fb_i32 y0, fb_i32 x1, fb_i32 y1, fb_u32 col) {
    fb_i32 dx = (x1 >= x0) ? (x1 - x0) : (x0 - x1);
    fb_i32 dy = (y1 >= y0) ? (y1 - y0) : (y0 - y1);
    fb_i32 sx = (x0 < x1) ? 1 : -1;
    fb_i32 sy = (y0 < y1) ? 1 : -1;
    fb_i32 err = dx - dy;
    fb_i32 steps = dx + dy + 2;
    while (steps-- > 0) {
        fb_i32 e2;
        px_put(c, x0, y0, col);
        if (x0 == x1 && y0 == y1) {
            break;
        }
        e2 = err * 2;
        if (e2 > -dy) {
            err -= dy;
            x0 += sx;
        }
        if (e2 < dx) {
            err += dx;
            y0 += sy;
        }
    }
}

FB_C_LOCAL void draw_line_glow(const pane_canvas_t *c, fb_i32 x0, fb_i32 y0, fb_i32 x1, fb_i32 y1,
                           fb_u32 col, fb_u32 halo_alpha) {
    fb_i32 dx = (x1 >= x0) ? (x1 - x0) : (x0 - x1);
    fb_i32 dy = (y1 >= y0) ? (y1 - y0) : (y0 - y1);
    fb_i32 sx = (x0 < x1) ? 1 : -1;
    fb_i32 sy = (y0 < y1) ? 1 : -1;
    fb_i32 err = dx - dy;
    fb_i32 steps = dx + dy + 2;
    while (steps-- > 0) {
        fb_i32 e2;
        if (dx >= dy) {
            px_blend(c, x0, y0 - 1, col, halo_alpha);
            px_blend(c, x0, y0 + 1, col, halo_alpha);
        } else {
            px_blend(c, x0 - 1, y0, col, halo_alpha);
            px_blend(c, x0 + 1, y0, col, halo_alpha);
        }
        px_put(c, x0, y0, col);
        if (x0 == x1 && y0 == y1) {
            break;
        }
        e2 = err * 2;
        if (e2 > -dy) {
            err -= dy;
            x0 += sx;
        }
        if (e2 < dx) {
            err += dx;
            y0 += sy;
        }
    }
}

FB_C_LOCAL void draw_circle_fill(const pane_canvas_t *c, fb_i32 cx, fb_i32 cy, fb_i32 r, fb_u32 col) {
    fb_i32 dy, dx;
    fb_i32 r2 = r * r;
    for (dy = -r; dy <= r; ++dy) {
        for (dx = -r; dx <= r; ++dx) {
            if (dx * dx + dy * dy <= r2) {
                px_put(c, cx + dx, cy + dy, col);
            }
        }
    }
}

FB_C_LOCAL void draw_circle_glow(const pane_canvas_t *c, fb_i32 cx, fb_i32 cy, fb_i32 r_inner,
                             fb_i32 r_outer, fb_u32 col, fb_u32 alpha) {
    fb_i32 dy, dx;
    fb_i32 ri2 = r_inner * r_inner;
    fb_i32 ro2 = r_outer * r_outer;
    for (dy = -r_outer; dy <= r_outer; ++dy) {
        for (dx = -r_outer; dx <= r_outer; ++dx) {
            fb_i32 d2 = dx * dx + dy * dy;
            if (d2 > ri2 && d2 <= ro2) {
                px_blend(c, cx + dx, cy + dy, col, alpha);
            }
        }
    }
}

FB_C_LOCAL void draw_circle_ring(const pane_canvas_t *c, fb_i32 cx, fb_i32 cy, fb_i32 r, fb_u32 col) {
    fb_i32 dy, dx;
    fb_i32 r_in = (r > 0) ? (r - 1) : 0;
    fb_i32 ro2 = r * r + r;
    fb_i32 ri2 = r_in * r_in;
    for (dy = -r; dy <= r; ++dy) {
        for (dx = -r; dx <= r; ++dx) {
            fb_i32 d2 = dx * dx + dy * dy;
            if (d2 >= ri2 && d2 <= ro2) {
                px_put(c, cx + dx, cy + dy, col);
            }
        }
    }
}

FB_C_LOCAL void draw_glyph(const pane_canvas_t *c, fb_i32 x, fb_i32 y, char ch, fb_u32 col) {
    fb_u32 idx;
    fb_i32 row, bit;
    unsigned char uch = (unsigned char)ch;
    if (uch >= (unsigned char)'a' && uch <= (unsigned char)'z') {
        uch = (unsigned char)(uch - 32U);
    }
    if (uch < 32U || uch > 95U) {
        uch = (unsigned char)'?';
    }
    idx = (fb_u32)(uch - 32U);
    for (row = 0; row < 7; ++row) {
        fb_u8 mask = g_font5x7[idx][row];
        if (mask == 0U) {
            continue;
        }
        for (bit = 0; bit < 5; ++bit) {
            if ((mask & (fb_u8)(0x10U >> bit)) != 0U) {
                px_put(c, x + bit, y + row, col);
            }
        }
    }
}

FB_C_LOCAL fb_i32 text_width(const char *s) {
    fb_u32 n = fb_cstr_len(s);
    if (n == 0U) {
        return 0;
    }
    return (fb_i32)(n * 6U - 1U);
}

FB_C_LOCAL void draw_text(const pane_canvas_t *c, fb_i32 x, fb_i32 y, const char *s, fb_u32 col) {
    fb_i32 cx = x;
    if (!s) {
        return;
    }
    while (*s != '\0') {
        draw_glyph(c, cx, y, *s, col);
        cx += 6;
        ++s;
    }
}

FB_C_LOCAL void draw_text_centered(const pane_canvas_t *c, fb_i32 rx, fb_i32 ry, fb_i32 rw, fb_i32 rh,
                               const char *s, fb_u32 col) {
    fb_i32 tw = text_width(s);
    fb_i32 tx = rx + (rw - tw) / 2;
    fb_i32 ty = ry + (rh - 7) / 2;
    draw_text(c, tx, ty, s, col);
}

FB_C_LOCAL fb_u32 clamp_u32(fb_u32 v, fb_u32 lo, fb_u32 hi) {
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

FB_C_LOCAL void buf_put_u32_pad(fb_buf_t *b, fb_u32 v, fb_u32 min_digits) {
    char tmp[16];
    fb_u32 n = 0U;
    if (v == 0U) {
        tmp[0] = '0';
        n = 1U;
    } else {
        while (v > 0U && n < 16U) {
            tmp[n] = (char)('0' + (v % 10U));
            v /= 10U;
            n += 1U;
        }
    }
    while (n < min_digits && n < 16U) {
        tmp[n] = '0';
        n += 1U;
    }
    while (n > 0U) {
        n -= 1U;
        fb_buf_putc(b, tmp[n]);
    }
}

FB_C_LOCAL void buf_put_hex2(fb_buf_t *b, fb_u32 v) {
    static const char HEX[16] = {
        '0','1','2','3','4','5','6','7','8','9','A','B','C','D','E','F'
    };
    fb_buf_putc(b, HEX[(v >> 4) & 0xFU]);
    fb_buf_putc(b, HEX[v & 0xFU]);
}

/* --- Pure C89 Deterministic Taylor sin/cos (Zero libm) --- */

FB_C_LOCAL float s_wrap_pi(float a) {
    fb_i32 k;
    if (a > STITCH_PI || a < -STITCH_PI) {
        float turns = a * (1.0f / STITCH_TWO_PI);
        k = (turns >= 0.0f) ? (fb_i32)(turns + 0.5f) : (fb_i32)(turns - 0.5f);
        a -= (float)k * STITCH_TWO_PI;
    }
    while (a > STITCH_PI) {
        a -= STITCH_TWO_PI;
    }
    while (a < -STITCH_PI) {
        a += STITCH_TWO_PI;
    }
    return a;
}

FB_C_LOCAL void s_sincos(float rad, float *out_s, float *out_c) {
    float x = s_wrap_pi(rad);
    float c_sign = 1.0f;
    float x2, s, c;
    if (x > STITCH_HALF_PI) {
        x = STITCH_PI - x;
        c_sign = -1.0f;
    } else if (x < -STITCH_HALF_PI) {
        x = -STITCH_PI - x;
        c_sign = -1.0f;
    }
    x2 = x * x;
    s = x * (1.0f + x2 * (-0.166666672f + x2 * (0.008333334f + x2 * (-0.0001984127f + x2 * 0.00000275573f))));
    c = 1.0f + x2 * (-0.5f + x2 * (0.041666668f + x2 * (-0.001388889f + x2 * (0.00002480159f - x2 * 0.000000275573f))));
    *out_s = s;
    *out_c = c * c_sign;
}


#endif
