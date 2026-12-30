/*
 * fb_pcb_top.h - Strict ISO C89 Tactile Top-Down Real-PCB GPU Slug Renderer
 *
 * Replaces isometric CAD projection with a 1:1 orthographic top-down PCB view
 * aligned with real motherboard photography and KiCad copper exports:
 *   - Arbitrary notched FR-4 board polygons, milled Edge.Cuts slots, real holes
 *   - Authentic emerald/obsidian FR-4 soldermask + B.Cu ground-pour relief
 *   - Matte charcoal laser-etched epoxy ICs with real pin counts (DIP-14..40,
 *     QFP-64/128, TSOP-28, QFN, BGA, PGA-168) and 0/90/180/270 deg rotation
 *   - Brushed aluminum RF shield cans, crystal cans, TO-220 heatsinks
 *   - ENIG gold edge fingers ONLY on FB_PROBE_PKG_CARD_EDGE connectors
 *   - Radial electrolytic capacitors, 0805 passives, FFC flex ribbons, and
 *     interdigitated carbon-gold tactile D-pad/button pads
 *   - Parallel copper bus ribbons, warm live copper pulses, clickable trace cuts
 *   - Strict on-board attribution (FTBG SEMI vs. third-party clean-room notice)
 *
 * Strict ISO C89 (-std=c89 -pedantic -Wall -Wextra -Werror -ffp-contract=off),
 * zero libc, zero heap, zero libm, zero globals.
 */
#ifndef FB_PCB_TOP_H
#define FB_PCB_TOP_H

#include "fb_bytes.h"
#include "fb_vec.h"
#include "fb_color.h"
#include "fb_theme.h"
#include "fb_probe_wire.h"

#define FB_PCB_RGBA(r, g, b, a) \
    (((fb_u32)(r) & 0xFFU) | (((fb_u32)(g) & 0xFFU) << 8) | \
     (((fb_u32)(b) & 0xFFU) << 16) | (((fb_u32)(a) & 0xFFU) << 24))

typedef struct {
    float vx, vy, vw, vh;
    float ox, oy;
    float scale; /* px per mm */
    float bw_mm, bh_mm;
    fb_u32 sh_rect;
    fb_u32 sh_disc;
    fb_u32 sh_notch; /* semicircle Pin-1 notch */
} fb_pcb_ctx_t;

typedef struct {
    int    is_dark;
    fb_u32 desk_bg;
    fb_u32 mask_base;
    fb_u32 mask_pour;
    fb_u32 mask_rim;
    fb_u32 mask_shadow;
    fb_u32 trace_idle_top;
    fb_u32 trace_idle_bot;
    fb_u32 copper_exposed;
    fb_u32 copper_live;
    fb_u32 signal_pulse;
    fb_u32 fault_red;
    fb_u32 warn_amber;
    fb_u32 alu_base;
    fb_u32 alu_hi;
    fb_u32 alu_lo;
    fb_u32 alu_stamp;
    fb_u32 tin_pad;
    fb_u32 tin_shadow;
    fb_u32 nickel;
    fb_u32 nickel_dark;
    fb_u32 gold;
    fb_u32 gold_rim;
    fb_u32 epoxy_body;
    fb_u32 epoxy_chamfer;
    fb_u32 epoxy_shadow;
    fb_u32 epoxy_legend;
    fb_u32 ceramic_body;
    fb_u32 ceramic_rim;
    fb_u32 cavity_dark;
    fb_u32 cap_can;
    fb_u32 cap_stripe;
    fb_u32 smd_ceramic;
    fb_u32 smd_res;
    fb_u32 flex_amber;
    fb_u32 carbon_pad;
    fb_u32 silk;
    fb_u32 silk_muted;
    fb_u32 led_ok;
    fb_u32 led_ok_halo;
    fb_u32 led_off;
    fb_u32 key_cream;
    fb_u32 key_red;
} fb_pcb_palette_t;

/* --- Zero-Libm Math & Color Helpers --- */

FB_C_LOCAL float fb_pcb_minf(float a, float b) { return (a < b) ? a : b; }
FB_C_LOCAL float fb_pcb_maxf(float a, float b) { return (a > b) ? a : b; }
FB_C_LOCAL float fb_pcb_absf(float a) { return (a < 0.0f) ? -a : a; }

FB_C_LOCAL float fb_pcb_clampf(float v, float lo, float hi) {
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

FB_C_LOCAL float fb_pcb_sqrtf(float x) {
    float g;
    int i;
    if (x <= 0.0f) return 0.0f;
    g = (x >= 1.0f) ? (x * 0.5f) : 0.5f;
    for (i = 0; i < 8; ++i) {
        if (g <= 1.0e-12f) return 0.0f;
        g = 0.5f * (g + x / g);
    }
    return g;
}

FB_C_LOCAL fb_u32 fb_pcb_shade_rgba(fb_u32 rgba, float mul, int add_bias, fb_u8 alpha) {
    int r = (int)((float)(rgba & 0xFFU) * mul) + add_bias;
    int g = (int)((float)((rgba >> 8) & 0xFFU) * mul) + add_bias;
    int b = (int)((float)((rgba >> 16) & 0xFFU) * mul) + add_bias;
    if (r < 0) r = 0;
    else if (r > 255) r = 255;
    if (g < 0) g = 0;
    else if (g > 255) g = 255;
    if (b < 0) b = 0;
    else if (b > 255) b = 255;
    return FB_PCB_RGBA((fb_u32)r, (fb_u32)g, (fb_u32)b, (fb_u32)alpha);
}

FB_C_LOCAL fb_u32 fb_pcb_mix_rgba(fb_u32 a, fb_u32 b, float t) {
    float u;
    fb_u32 r, g, bl, al;
    t = fb_pcb_clampf(t, 0.0f, 1.0f);
    u = 1.0f - t;
    r  = (fb_u32)((float)(a & 0xFFU) * u + (float)(b & 0xFFU) * t + 0.5f);
    g  = (fb_u32)((float)((a >> 8) & 0xFFU) * u + (float)((b >> 8) & 0xFFU) * t + 0.5f);
    bl = (fb_u32)((float)((a >> 16) & 0xFFU) * u + (float)((b >> 16) & 0xFFU) * t + 0.5f);
    al = (fb_u32)((float)((a >> 24) & 0xFFU) * u + (float)((b >> 24) & 0xFFU) * t + 0.5f);
    if (r > 255U) r = 255U;
    if (g > 255U) g = 255U;
    if (bl > 255U) bl = 255U;
    if (al > 255U) al = 255U;
    return FB_PCB_RGBA(r, g, bl, al);
}

FB_C_LOCAL int fb_pcb_str_starts(const char *s, const char *prefix) {
    fb_u32 i = 0U;
    if (!s || !prefix) return 0;
    while (prefix[i] != '\0') {
        char a = s[i], b = prefix[i];
        if (a >= 'A' && a <= 'Z') a = (char)(a + ('a' - 'A'));
        if (b >= 'A' && b <= 'Z') b = (char)(b + ('a' - 'A'));
        if (a != b) return 0;
        ++i;
    }
    return 1;
}

FB_C_LOCAL int fb_pcb_str_has(const char *s, const char *needle) {
    fb_u32 i = 0U;
    if (!s || !needle || needle[0] == '\0') return 0;
    while (s[i] != '\0') {
        if (fb_pcb_str_starts(s + i, needle)) return 1;
        ++i;
    }
    return 0;
}

/* Detect historical third-party study boards (strict attribution rule). */
FB_C_LOCAL int fb_pcb_is_third_party_board(const fb_probe_hdr_t *hdr, const fb_probe_board_t *bd) {
    if (bd && (bd->attr_flags & FB_PROBE_AFLAG_THIRD_PARTY) != 0U) return 1;
    if (hdr) {
        if (fb_pcb_str_starts(hdr->target_id, "nes_") ||
            fb_pcb_str_starts(hdr->target_id, "gb_") ||
            fb_pcb_str_starts(hdr->target_id, "cgb_") ||
            fb_pcb_str_has(hdr->target_title, "NES-CPU") ||
            fb_pcb_str_has(hdr->target_title, "CGB-CPU") ||
            fb_pcb_str_has(hdr->target_title, "Game Boy")) {
            return 1;
        }
    }
    return 0;
}

FB_C_LOCAL void fb_pcb_palette_init(
    fb_pcb_palette_t *p,
    const fb_theme_t *t,
    const fb_probe_hdr_t *hdr,
    const fb_probe_board_t *bd
) {
    fb_u32 base_mask = 0U;
    int dark_mask = 0;
    if (!p || !t) return;
    p->is_dark = ((t->flags & FB_THEME_FLAG_DARK) != 0U) ? 1 : 0;
    p->desk_bg = t->bg_desk;

    if (bd && bd->mask_rgba != 0U) {
        if ((bd->mask_rgba >> 24) != 0U) {
            base_mask = bd->mask_rgba | 0xFF000000U;
        } else {
            /* Accept 0x00RRGGBB defensively */
            fb_u32 r = (bd->mask_rgba >> 16) & 0xFFU;
            fb_u32 g = (bd->mask_rgba >> 8) & 0xFFU;
            fb_u32 b = bd->mask_rgba & 0xFFU;
            base_mask = FB_PCB_RGBA(r, g, b, 255U);
        }
    } else if (hdr && (fb_pcb_str_starts(hdr->target_id, "qubes_") ||
                       fb_pcb_str_starts(hdr->target_id, "fsng_") ||
                       fb_pcb_str_starts(hdr->target_id, "doom_"))) {
        base_mask = FB_PCB_RGBA(0x17U, 0x19U, 0x1DU, 255U); /* matte obsidian FR-4 */
    } else {
        base_mask = p->is_dark
            ? FB_PCB_RGBA(0x16U, 0x4AU, 0x32U, 255U)
            : FB_PCB_RGBA(0x1FU, 0x5EU, 0x40U, 255U);
    }

    {
        fb_u32 r = base_mask & 0xFFU;
        fb_u32 g = (base_mask >> 8) & 0xFFU;
        fb_u32 b = (base_mask >> 16) & 0xFFU;
        if (r + g + b < 110U && g < r + 20U) dark_mask = 1;
    }

    p->mask_base   = base_mask;
    p->mask_pour   = dark_mask
        ? fb_pcb_shade_rgba(base_mask, 1.24f, 4, 255U)
        : fb_pcb_shade_rgba(base_mask, 1.18f, 3, 255U);
    p->mask_rim    = fb_pcb_shade_rgba(base_mask, 0.54f, 0, 255U);
    p->mask_shadow = p->is_dark
        ? FB_PCB_RGBA(0x00U, 0x00U, 0x00U, 96U)
        : FB_PCB_RGBA(0x14U, 0x12U, 0x10U, 58U);

    p->trace_idle_top = dark_mask
        ? FB_PCB_RGBA(0x69U, 0x52U, 0x34U, 255U)
        : fb_pcb_shade_rgba(base_mask, 1.48f, 8, 255U);
    p->trace_idle_bot = dark_mask
        ? FB_PCB_RGBA(0x32U, 0x38U, 0x44U, 255U)
        : fb_pcb_shade_rgba(base_mask, 0.78f, 0, 255U);

    p->copper_exposed = FB_PCB_RGBA(0xC7U, 0x8FU, 0x42U, 255U);
    p->copper_live    = FB_PCB_RGBA(0xE3U, 0x89U, 0x31U, 255U);
    p->signal_pulse   = FB_PCB_RGBA(0xFFU, 0xCEU, 0x2DU, 255U);
    p->fault_red      = FB_PCB_RGBA(0xD4U, 0x10U, 0x00U, 255U);
    p->warn_amber     = FB_PCB_RGBA(0xE8U, 0xA8U, 0x30U, 255U);

    p->alu_base       = FB_PCB_RGBA(0xDBU, 0xE0U, 0xE6U, 255U);
    p->alu_hi         = FB_PCB_RGBA(0xECU, 0xF1U, 0xF6U, 255U);
    p->alu_lo         = FB_PCB_RGBA(0xB4U, 0xBEU, 0xCAU, 255U);
    p->alu_stamp      = FB_PCB_RGBA(0x2EU, 0x30U, 0x35U, 255U);
    p->tin_pad        = FB_PCB_RGBA(0xD6U, 0xDEU, 0xE6U, 255U);
    p->tin_shadow     = FB_PCB_RGBA(0x8AU, 0x95U, 0xA1U, 255U);
    p->nickel         = FB_PCB_RGBA(0xC7U, 0xCFU, 0xD9U, 255U);
    p->nickel_dark    = FB_PCB_RGBA(0x6DU, 0x76U, 0x82U, 255U);
    p->gold           = FB_PCB_RGBA(0xE8U, 0xBCU, 0x48U, 255U);
    p->gold_rim       = FB_PCB_RGBA(0xB2U, 0x84U, 0x22U, 255U);
    p->epoxy_body     = FB_PCB_RGBA(0x17U, 0x18U, 0x1CU, 255U);
    p->epoxy_chamfer  = FB_PCB_RGBA(0x2AU, 0x2DU, 0x35U, 255U);
    p->epoxy_shadow   = FB_PCB_RGBA(0x08U, 0x09U, 0x0BU, 115U);
    p->epoxy_legend   = FB_PCB_RGBA(0xE0U, 0xE6U, 0xDBU, 255U);
    p->ceramic_body   = FB_PCB_RGBA(0xDBU, 0xD9U, 0xD1U, 255U);
    p->ceramic_rim    = FB_PCB_RGBA(0x9BU, 0x97U, 0x8CU, 255U);
    p->cavity_dark    = FB_PCB_RGBA(0x08U, 0x09U, 0x0AU, 255U);
    p->cap_can        = FB_PCB_RGBA(0x1BU, 0x2AU, 0x3DU, 255U);
    p->cap_stripe     = FB_PCB_RGBA(0xDBU, 0xE0U, 0xE6U, 255U);
    p->smd_ceramic    = FB_PCB_RGBA(0xBAU, 0x8EU, 0x5CU, 255U);
    p->smd_res        = FB_PCB_RGBA(0x1DU, 0x21U, 0x28U, 255U);
    p->flex_amber     = FB_PCB_RGBA(0xCEU, 0x84U, 0x34U, 255U);
    p->carbon_pad     = FB_PCB_RGBA(0x23U, 0x25U, 0x2AU, 255U);
    p->silk           = FB_PCB_RGBA(0xEBU, 0xF0U, 0xE6U, 255U);
    p->silk_muted     = FB_PCB_RGBA(0xB8U, 0xC4U, 0xB8U, 210U);
    p->led_ok         = FB_PCB_RGBA(0x39U, 0xBEU, 0x64U, 255U);
    p->led_ok_halo    = FB_PCB_RGBA(0x39U, 0xBEU, 0x64U, 72U);
    p->led_off        = FB_PCB_RGBA(0x22U, 0x38U, 0x2CU, 255U);
    p->key_cream      = FB_PCB_RGBA(0xE6U, 0xE0U, 0xD1U, 255U);
    p->key_red        = FB_PCB_RGBA(0xD4U, 0x10U, 0x00U, 255U);
}

/* --- Context Setup & Primitive Shape Cache --- */

FB_C_LOCAL void fb_pcb_fit(
    fb_pcb_ctx_t *ctx,
    float bw_mm,
    float bh_mm,
    float vx,
    float vy,
    float vw,
    float vh,
    float pad_px
) {
    float avail_w, avail_h, sx, sy, s;
    if (!ctx) return;
    if (bw_mm < 1.0f) bw_mm = 160.0f;
    if (bh_mm < 1.0f) bh_mm = 100.0f;
    avail_w = fb_pcb_maxf(24.0f, vw - 2.0f * pad_px);
    avail_h = fb_pcb_maxf(24.0f, vh - 2.0f * pad_px);
    sx = avail_w / bw_mm;
    sy = avail_h / bh_mm;
    s = fb_pcb_minf(sx, sy);
    ctx->vx = vx;
    ctx->vy = vy;
    ctx->vw = vw;
    ctx->vh = vh;
    ctx->bw_mm = bw_mm;
    ctx->bh_mm = bh_mm;
    ctx->scale = s;
    ctx->ox = vx + (vw - bw_mm * s) * 0.5f;
    ctx->oy = vy + (vh - bh_mm * s) * 0.5f;
    ctx->sh_rect  = 0xFFFFFFFFU;
    ctx->sh_disc  = 0xFFFFFFFFU;
    ctx->sh_notch = 0xFFFFFFFFU;
}

FB_C_LOCAL float fb_pcb_px_x(const fb_pcb_ctx_t *ctx, float x_mm) {
    return ctx->ox + x_mm * ctx->scale;
}

FB_C_LOCAL float fb_pcb_px_y(const fb_pcb_ctx_t *ctx, float y_mm) {
    return ctx->oy + y_mm * ctx->scale;
}

FB_C_LOCAL void fb_pcb_init_shapes(fb_pcb_ctx_t *ctx, fb_vec_builder_t *b) {
    /* 1. Unit square [0..1]x[0..1] */
    fb_vec_shape_begin(b, FB_PLOT_PEN_INK);
    fb_vec_contour_move(b, 0.0f, 0.0f);
    fb_vec_contour_line(b, 1.0f, 0.0f);
    fb_vec_contour_line(b, 1.0f, 1.0f);
    fb_vec_contour_line(b, 0.0f, 1.0f);
    fb_vec_contour_close(b);
    ctx->sh_rect = fb_vec_shape_end(b);

    /* 2. Unit circle [-1..1]x[-1..1] (8 quadratic arcs) */
    {
        static const float k = 0.70710678f;
        static const float t = 0.41421356f;
        fb_vec_shape_begin(b, FB_PLOT_PEN_INK);
        fb_vec_contour_move(b, 1.0f, 0.0f);
        fb_vec_contour_quad(b, 1.0f, t, k, k);
        fb_vec_contour_quad(b, t, 1.0f, 0.0f, 1.0f);
        fb_vec_contour_quad(b, -t, 1.0f, -k, k);
        fb_vec_contour_quad(b, -1.0f, t, -1.0f, 0.0f);
        fb_vec_contour_quad(b, -1.0f, -t, -k, -k);
        fb_vec_contour_quad(b, -t, -1.0f, 0.0f, -1.0f);
        fb_vec_contour_quad(b, t, -1.0f, k, -k);
        fb_vec_contour_quad(b, 1.0f, -t, 1.0f, 0.0f);
        fb_vec_contour_close(b);
        ctx->sh_disc = fb_vec_shape_end(b);
    }

    /* 3. Right-facing semicircle [0..1]x[-1..1] for DIP Pin-1 notch */
    {
        static const float k = 0.70710678f;
        static const float t = 0.41421356f;
        fb_vec_shape_begin(b, FB_PLOT_PEN_INK);
        fb_vec_contour_move(b, 0.0f, -1.0f);
        fb_vec_contour_quad(b, t, -1.0f, k, -k);
        fb_vec_contour_quad(b, 1.0f, -t, 1.0f, 0.0f);
        fb_vec_contour_quad(b, 1.0f, t, k, k);
        fb_vec_contour_quad(b, t, 1.0f, 0.0f, 1.0f);
        fb_vec_contour_close(b);
        ctx->sh_notch = fb_vec_shape_end(b);
    }
}

/* --- Fast Instanced 2D Screen Primitives --- */

FB_C_LOCAL void fb_pcb_rect(
    const fb_pcb_ctx_t *ctx,
    fb_vec_builder_t *b,
    float x,
    float y,
    float w,
    float h,
    fb_u32 rgba
) {
    if (!b || b->overflow || w <= 0.05f || h <= 0.05f || (rgba >> 24) == 0U) return;
    if (b->instance_count + 4U >= b->instance_cap) return;
    fb_vec_add_instance(b, 0U, ctx->sh_rect, x, y, w, 0.0f, 0.0f, h, rgba);
}

FB_C_LOCAL void fb_pcb_rect_border(
    const fb_pcb_ctx_t *ctx,
    fb_vec_builder_t *b,
    float x,
    float y,
    float w,
    float h,
    float t,
    fb_u32 rgba
) {
    fb_pcb_rect(ctx, b, x, y, w, t, rgba);
    fb_pcb_rect(ctx, b, x, y + h - t, w, t, rgba);
    fb_pcb_rect(ctx, b, x, y, t, h, rgba);
    fb_pcb_rect(ctx, b, x + w - t, y, t, h, rgba);
}

FB_C_LOCAL void fb_pcb_disc(
    const fb_pcb_ctx_t *ctx,
    fb_vec_builder_t *b,
    float cx,
    float cy,
    float r,
    fb_u32 rgba
) {
    if (!b || b->overflow || r <= 0.1f || (rgba >> 24) == 0U) return;
    if (b->instance_count + 4U >= b->instance_cap) return;
    fb_vec_add_instance(b, 0U, ctx->sh_disc, cx, cy, r, 0.0f, 0.0f, r, rgba);
}

FB_C_LOCAL void fb_pcb_oval(
    const fb_pcb_ctx_t *ctx,
    fb_vec_builder_t *b,
    float cx,
    float cy,
    float rx,
    float ry,
    fb_u32 rgba
) {
    if (!b || b->overflow || rx <= 0.1f || ry <= 0.1f || (rgba >> 24) == 0U) return;
    if (b->instance_count + 4U >= b->instance_cap) return;
    fb_vec_add_instance(b, 0U, ctx->sh_disc, cx, cy, rx, 0.0f, 0.0f, ry, rgba);
}

FB_C_LOCAL void fb_pcb_seg(
    const fb_pcb_ctx_t *ctx,
    fb_vec_builder_t *b,
    float ax,
    float ay,
    float bx,
    float by,
    float width_px,
    fb_u32 rgba
) {
    float dx, dy, len, nx, ny, hw;
    if (!b || b->overflow || width_px <= 0.05f || (rgba >> 24) == 0U) return;
    if (b->instance_count + 4U >= b->instance_cap) return;
    dx = bx - ax;
    dy = by - ay;
    len = fb_pcb_sqrtf(dx * dx + dy * dy);
    if (len < 0.05f) {
        fb_pcb_disc(ctx, b, ax, ay, width_px * 0.5f, rgba);
        return;
    }
    nx = -dy / len;
    ny = dx / len;
    hw = width_px * 0.5f;
    fb_vec_add_instance(b, 0U, ctx->sh_rect,
        ax - nx * hw, ay - ny * hw,
        dx, nx * width_px,
        dy, ny * width_px,
        rgba);
}

FB_C_LOCAL void fb_pcb_seg_dashed(
    const fb_pcb_ctx_t *ctx,
    fb_vec_builder_t *b,
    float ax,
    float ay,
    float bx,
    float by,
    float width_px,
    float dash_px,
    float gap_px,
    fb_u32 rgba
) {
    float dx = bx - ax, dy = by - ay;
    float len = fb_pcb_sqrtf(dx * dx + dy * dy);
    float pos = 0.0f, step = dash_px + gap_px;
    if (len < 0.1f || step <= 0.2f) return;
    while (pos < len) {
        float t0 = pos / len;
        float t1 = fb_pcb_minf(pos + dash_px, len) / len;
        fb_pcb_seg(ctx, b,
            ax + dx * t0, ay + dy * t0,
            ax + dx * t1, ay + dy * t1,
            width_px, rgba);
        pos += step;
    }
}

/* --- PCB Substrate Polygon, Copper Pour, Milled Slots & Mounting Holes --- */

FB_C_LOCAL void fb_pcb_draw_substrate(
    const fb_pcb_ctx_t *ctx,
    fb_vec_builder_t *b,
    const fb_pcb_palette_t *pal,
    const fb_probe_board_t *bd
) {
    fb_u32 i;
    float bx = ctx->ox, by = ctx->oy;
    float bw = ctx->bw_mm * ctx->scale, bh = ctx->bh_mm * ctx->scale;
    float rim = fb_pcb_clampf(ctx->scale * 0.65f, 1.2f, 2.5f);

    if (bd->outline_count >= 3U && bd->outline_count <= FB_PROBE_MAX_OUTLINE &&
        b->shape_count + 2U < b->shape_cap && b->curve_count + (fb_u32)bd->outline_count + 4U < b->curve_cap) {
        fb_u32 poly_sh;
        float cx = bx + bw * 0.5f, cy = by + bh * 0.5f;
        fb_vec_shape_begin(b, FB_PLOT_PEN_INK);
        for (i = 0U; i < (fb_u32)bd->outline_count; ++i) {
            float px = fb_pcb_px_x(ctx, fb_probe_q4_to_mm(bd->outline[i].x_q4));
            float py = fb_pcb_px_y(ctx, fb_probe_q4_to_mm(bd->outline[i].y_q4));
            if (i == 0U) fb_vec_contour_move(b, px - cx, py - cy);
            else fb_vec_contour_line(b, px - cx, py - cy);
        }
        fb_vec_contour_close(b);
        poly_sh = fb_vec_shape_end(b);

        /* Workbench drop shadow + milled rim + FR-4 soldermask + subtle B.Cu ground pour */
        fb_vec_add_instance(b, 0U, poly_sh, cx + 2.5f, cy + 3.0f, 1.0f, 0.0f, 0.0f, 1.0f, pal->mask_shadow);
        fb_vec_add_instance(b, 0U, poly_sh, cx, cy, 1.0f, 0.0f, 0.0f, 1.0f, pal->mask_rim);
        {
            float sx = (bw > 8.0f) ? ((bw - 2.0f * rim) / bw) : 0.98f;
            float sy = (bh > 8.0f) ? ((bh - 2.0f * rim) / bh) : 0.98f;
            float px_in = (bw > 24.0f) ? ((bw - 10.0f) / bw) : 0.94f;
            float py_in = (bh > 24.0f) ? ((bh - 10.0f) / bh) : 0.94f;
            fb_vec_add_instance(b, 0U, poly_sh, cx, cy, sx, 0.0f, 0.0f, sy, pal->mask_base);
            fb_vec_add_instance(b, 0U, poly_sh, cx, cy, px_in, 0.0f, 0.0f, py_in, pal->mask_pour);
        }
        /* Crisp outer silkscreen perimeter outline */
        for (i = 0U; i < (fb_u32)bd->outline_count; ++i) {
            fb_u32 j = (i + 1U) % (fb_u32)bd->outline_count;
            float x0 = fb_pcb_px_x(ctx, fb_probe_q4_to_mm(bd->outline[i].x_q4));
            float y0 = fb_pcb_px_y(ctx, fb_probe_q4_to_mm(bd->outline[i].y_q4));
            float x1 = fb_pcb_px_x(ctx, fb_probe_q4_to_mm(bd->outline[j].x_q4));
            float y1 = fb_pcb_px_y(ctx, fb_probe_q4_to_mm(bd->outline[j].y_q4));
            fb_pcb_seg(ctx, b, x0, y0, x1, y1, 1.1f, pal->mask_rim);
        }
    } else {
        /* Standard rectangular FR-4 substrate with milled rim & B.Cu ground-pour relief */
        float pour_pad = fb_pcb_clampf(ctx->scale * 3.2f, 4.0f, 10.0f);
        fb_pcb_rect(ctx, b, bx + 2.5f, by + 3.0f, bw, bh, pal->mask_shadow);
        fb_pcb_rect(ctx, b, bx, by, bw, bh, pal->mask_rim);
        fb_pcb_rect(ctx, b, bx + rim, by + rim, bw - 2.0f * rim, bh - 2.0f * rim, pal->mask_base);
        if (bw > 2.4f * pour_pad && bh > 2.4f * pour_pad) {
            fb_pcb_rect(ctx, b, bx + pour_pad, by + pour_pad,
                bw - 2.0f * pour_pad, bh - 2.0f * pour_pad, pal->mask_pour);
        }
        /* Subtle top-left bevel sheen */
        fb_pcb_rect(ctx, b, bx + rim, by + rim, bw - 2.0f * rim, 1.0f,
            fb_pcb_shade_rgba(pal->mask_base, 1.25f, 8, 120U));
    }

    /* Milled Edge.Cuts isolation slots (e.g. qubes_bastion air-moat cutouts) */
    for (i = 0U; i < (fb_u32)bd->slot_count && i < FB_PROBE_MAX_SLOTS; ++i) {
        float x0 = fb_pcb_px_x(ctx, fb_probe_q4_to_mm(bd->slots[i].x0_q4));
        float y0 = fb_pcb_px_y(ctx, fb_probe_q4_to_mm(bd->slots[i].y0_q4));
        float x1 = fb_pcb_px_x(ctx, fb_probe_q4_to_mm(bd->slots[i].x1_q4));
        float y1 = fb_pcb_px_y(ctx, fb_probe_q4_to_mm(bd->slots[i].y1_q4));
        float sw = fb_pcb_maxf(3.0f, ctx->scale * 1.8f);
        float rx0 = fb_pcb_minf(x0, x1), ry0 = fb_pcb_minf(y0, y1);
        float rw = fb_pcb_absf(x1 - x0), rh = fb_pcb_absf(y1 - y0);
        if (rw < sw) { rx0 -= (sw - rw) * 0.5f; rw = sw; }
        if (rh < sw) { ry0 -= (sw - rh) * 0.5f; rh = sw; }
        /* Milled copper keepout border + desk air-slot */
        fb_pcb_rect(ctx, b, rx0 - 1.5f, ry0 - 1.5f, rw + 3.0f, rh + 3.0f, pal->mask_rim);
        fb_pcb_rect(ctx, b, rx0, ry0, rw, rh, pal->desk_bg);
        fb_pcb_rect_border(ctx, b, rx0, ry0, rw, rh, 1.0f, pal->silk_muted);
    }

    /* Real Plated Mounting Holes (ENIG gold annular ring + drill hole) */
    if (bd->hole_count > 0U) {
        for (i = 0U; i < (fb_u32)bd->hole_count && i < FB_PROBE_MAX_HOLES; ++i) {
            float hx = fb_pcb_px_x(ctx, fb_probe_q4_to_mm(bd->holes[i].x_q4));
            float hy = fb_pcb_px_y(ctx, fb_probe_q4_to_mm(bd->holes[i].y_q4));
            float dr = fb_pcb_clampf(fb_probe_u16_q4_to_mm(bd->holes[i].drill_q4) * 0.5f * ctx->scale, 2.0f, 8.0f);
            fb_pcb_disc(ctx, b, hx, hy, dr * 1.95f, pal->mask_rim);
            fb_pcb_disc(ctx, b, hx, hy, dr * 1.60f, pal->gold_rim);
            fb_pcb_disc(ctx, b, hx, hy, dr * 1.42f, pal->gold);
            fb_pcb_disc(ctx, b, hx, hy, dr, pal->desk_bg);
        }
    } else {
        /* Fallback M2.5 corner mounting holes for FBP1 v1/v2 boards without holes[] */
        float inset = fb_pcb_clampf(5.0f * ctx->scale, 7.0f, 16.0f);
        float dr = fb_pcb_clampf(1.35f * ctx->scale, 2.2f, 5.2f);
        float hxs[4], hys[4];
        hxs[0] = bx + inset;      hys[0] = by + inset;
        hxs[1] = bx + bw - inset; hys[1] = by + inset;
        hxs[2] = bx + inset;      hys[2] = by + bh - inset;
        hxs[3] = bx + bw - inset; hys[3] = by + bh - inset;
        for (i = 0U; i < 4U; ++i) {
            fb_pcb_disc(ctx, b, hxs[i], hys[i], dr * 1.90f, pal->mask_rim);
            fb_pcb_disc(ctx, b, hxs[i], hys[i], dr * 1.55f, pal->gold_rim);
            fb_pcb_disc(ctx, b, hxs[i], hys[i], dr * 1.38f, pal->gold);
            fb_pcb_disc(ctx, b, hxs[i], hys[i], dr, pal->desk_bg);
        }
    }
}

/* --- Parallel Copper Bus Ribbons, Routed Segments & Plated Vias --- */

FB_C_LOCAL void fb_pcb_draw_poly_ribbon(
    const fb_pcb_ctx_t *ctx,
    fb_vec_builder_t *b,
    const float *xs,
    const float *ys,
    fb_u32 npts,
    fb_u32 lanes,
    float pitch_px,
    float stroke_px,
    int dashed,
    int is_cut,
    fb_u32 col,
    fb_u32 fault_col
) {
    float prev_ex[6], prev_ey[6];
    int has_prev = 0;
    fb_u32 k, ln;
    if (npts < 2U) return;
    if (lanes < 1U) lanes = 1U;
    if (lanes > 6U) lanes = 6U;

    for (k = 0U; k + 1U < npts; ++k) {
        float ax = xs[k], ay = ys[k], bx = xs[k + 1U], by = ys[k + 1U];
        float dx = bx - ax, dy = by - ay;
        float len = fb_pcb_sqrtf(dx * dx + dy * dy);
        float nx = 0.0f, ny = 1.0f;
        if (len > 0.05f) {
            nx = -dy / len;
            ny = dx / len;
        }
        for (ln = 0U; ln < lanes; ++ln) {
            float off = ((float)ln - 0.5f * (float)(lanes - 1U)) * pitch_px;
            float sax = ax + nx * off, say = ay + ny * off;
            float sbx = bx + nx * off, sby = by + ny * off;
            /* Seamless miter bridge between consecutive 45-degree bus segments */
            if (has_prev && !dashed) {
                fb_pcb_seg(ctx, b, prev_ex[ln], prev_ey[ln], sax, say, stroke_px, col);
                fb_pcb_disc(ctx, b, sax, say, stroke_px * 0.52f, col);
            }
            if (is_cut && k == (npts - 1U) / 2U && len > 10.0f) {
                /* Draw visible severed copper gap + red cut bars at midpoint */
                float mx = (sax + sbx) * 0.5f, my = (say + sby) * 0.5f;
                float ux = dx / len, uy = dy / len;
                float gap = 3.5f;
                fb_pcb_seg_dashed(ctx, b, sax, say, mx - ux * gap, my - uy * gap,
                    stroke_px, 4.0f, 2.5f, col);
                fb_pcb_seg_dashed(ctx, b, mx + ux * gap, my + uy * gap, sbx, sby,
                    stroke_px, 4.0f, 2.5f, col);
                if (ln == 0U) {
                    float cx = (ax + bx) * 0.5f, cy = (ay + by) * 0.5f;
                    float xsz = 4.2f;
                    fb_pcb_seg(ctx, b, cx - xsz, cy - xsz, cx + xsz, cy + xsz, 1.6f, fault_col);
                    fb_pcb_seg(ctx, b, cx - xsz, cy + xsz, cx + xsz, cy - xsz, 1.6f, fault_col);
                }
            } else if (dashed) {
                fb_pcb_seg_dashed(ctx, b, sax, say, sbx, sby, stroke_px, 4.5f, 3.0f, col);
            } else {
                fb_pcb_seg(ctx, b, sax, say, sbx, sby, stroke_px, col);
                fb_pcb_disc(ctx, b, sbx, sby, stroke_px * 0.52f, col);
            }
            prev_ex[ln] = sbx;
            prev_ey[ln] = sby;
        }
        has_prev = 1;
    }
}

FB_C_LOCAL void fb_pcb_draw_via(
    const fb_pcb_ctx_t *ctx,
    fb_vec_builder_t *b,
    const fb_pcb_palette_t *pal,
    float x_mm,
    float y_mm
) {
    float vx = fb_pcb_px_x(ctx, x_mm);
    float vy = fb_pcb_px_y(ctx, y_mm);
    float r = fb_pcb_clampf(ctx->scale * 0.60f, 1.8f, 3.4f);
    fb_pcb_disc(ctx, b, vx, vy, r * 1.18f, pal->gold_rim);
    fb_pcb_disc(ctx, b, vx, vy, r, pal->gold);
    fb_pcb_disc(ctx, b, vx, vy, r * 0.48f, pal->cavity_dark);
}

/* --- Tactile Brushed Aluminum Helper --- */

FB_C_LOCAL void fb_pcb_brushed_metal(
    const fb_pcb_ctx_t *ctx,
    fb_vec_builder_t *b,
    const fb_pcb_palette_t *pal,
    float x,
    float y,
    float w,
    float h,
    int vertical_grain
) {
    fb_u32 i, bands;
    fb_pcb_rect(ctx, b, x + 1.8f, y + 2.2f, w, h, pal->epoxy_shadow);
    fb_pcb_rect(ctx, b, x, y, w, h, pal->alu_base);
    bands = vertical_grain ? (fb_u32)(w / 3.5f) : (fb_u32)(h / 3.5f);
    if (bands > 14U) bands = 14U;
    if (bands < 3U) bands = 3U;
    for (i = 0U; i < bands; ++i) {
        fb_u32 sc = ((i & 1U) == 0U) ? pal->alu_hi : pal->alu_lo;
        if (vertical_grain) {
            float sx = x + 1.0f + ((float)i + 0.35f) * ((w - 2.0f) / (float)bands);
            fb_pcb_rect(ctx, b, sx, y + 1.5f, 1.0f, h - 3.0f, sc);
        } else {
            float sy = y + 1.0f + ((float)i + 0.35f) * ((h - 2.0f) / (float)bands);
            fb_pcb_rect(ctx, b, x + 1.5f, sy, w - 3.0f, 1.0f, sc);
        }
    }
    fb_pcb_rect(ctx, b, x + 1.0f, y + 1.0f, w - 2.0f, 1.2f, pal->alu_hi);
    fb_pcb_rect_border(ctx, b, x, y, w, h, 1.0f, pal->nickel_dark);
}

/* --- Pin-1 Notch & Matte Charcoal Epoxy IC Body Helper --- */

FB_C_LOCAL void fb_pcb_epoxy_body(
    const fb_pcb_ctx_t *ctx,
    fb_vec_builder_t *b,
    const fb_pcb_palette_t *pal,
    float x,
    float y,
    float w,
    float h,
    fb_u32 rot_q,
    int with_u_notch,
    int faulted,
    int wfi_sleep
) {
    float nsz = fb_pcb_clampf(fb_pcb_minf(w, h) * 0.18f, 2.2f, 6.5f);
    fb_u32 body_col = wfi_sleep
        ? fb_pcb_shade_rgba(pal->epoxy_body, 1.35f, 6, 255U)
        : pal->epoxy_body;
    fb_u32 edge_col = faulted ? pal->fault_red : pal->epoxy_chamfer;

    fb_pcb_rect(ctx, b, x + 1.6f, y + 2.0f, w, h, pal->epoxy_shadow);
    fb_pcb_rect(ctx, b, x, y, w, h, body_col);
    /* Tactile matte mold chamfer */
    fb_pcb_rect(ctx, b, x + 1.0f, y + 1.0f, w - 2.0f, 1.2f, edge_col);
    fb_pcb_rect(ctx, b, x + 1.0f, y + 1.0f, 1.2f, h - 2.0f, edge_col);
    fb_pcb_rect_border(ctx, b, x, y, w, h, faulted ? 1.5f : 0.9f,
        faulted ? pal->fault_red : pal->cavity_dark);

    /* Pin-1 semicircle notch or dimple aligned with rotation_q */
    if (with_u_notch && w > 8.0f && h > 8.0f) {
        if (rot_q == 0U) {
            fb_vec_add_instance(b, 0U, ctx->sh_notch, x + 0.5f, y + h * 0.5f,
                nsz, 0.0f, 0.0f, nsz, pal->epoxy_chamfer);
        } else if (rot_q == 2U) {
            fb_vec_add_instance(b, 0U, ctx->sh_notch, x + w - 0.5f, y + h * 0.5f,
                -nsz, 0.0f, 0.0f, nsz, pal->epoxy_chamfer);
        } else if (rot_q == 1U) {
            fb_vec_add_instance(b, 0U, ctx->sh_notch, x + w * 0.5f, y + 0.5f,
                0.0f, nsz, nsz, 0.0f, pal->epoxy_chamfer);
        } else {
            fb_vec_add_instance(b, 0U, ctx->sh_notch, x + w * 0.5f, y + h - 0.5f,
                0.0f, nsz, -nsz, 0.0f, pal->epoxy_chamfer);
        }
    }

    /* Pin-1 circular mold dimple */
    if (w > 9.0f && h > 9.0f) {
        float dr = fb_pcb_clampf(fb_pcb_minf(w, h) * 0.09f, 1.2f, 2.8f);
        float dx = (rot_q == 0U || rot_q == 3U) ? (x + dr + 3.0f) : (x + w - dr - 3.0f);
        float dy = (rot_q == 0U || rot_q == 1U) ? (y + dr + 3.0f) : (y + h - dr - 3.0f);
        fb_pcb_disc(ctx, b, dx, dy, dr, pal->epoxy_chamfer);
        fb_pcb_disc(ctx, b, dx, dy, dr * 0.55f, pal->silk_muted);
    }
}

/* --- Tactile Top-Down Package Dispatch (All 29 FB_PROBE_PKG_* Codes) --- */

FB_C_LOCAL void fb_pcb_draw_dip_pins(
    const fb_pcb_ctx_t *ctx,
    fb_vec_builder_t *b,
    const fb_pcb_palette_t *pal,
    float x,
    float y,
    float w,
    float h,
    fb_u32 pins_per_side,
    int horizontal_body
) {
    fb_u32 i;
    float pad_r, stub_l, span, step;
    if (pins_per_side < 2U) pins_per_side = 2U;
    if (pins_per_side > 24U) pins_per_side = 24U;
    span = horizontal_body ? (w - 4.0f) : (h - 4.0f);
    if (span < 4.0f) return;
    step = span / (float)pins_per_side;
    pad_r = fb_pcb_clampf(step * 0.34f, 0.9f, 2.4f);
    stub_l = fb_pcb_clampf(pad_r * 1.45f, 1.4f, 4.0f);

    for (i = 0U; i < pins_per_side; ++i) {
        float pos = 2.0f + ((float)i + 0.5f) * step;
        if (horizontal_body) {
            float px = x + pos;
            /* Top row + bottom row through-hole solder fillets & legs */
            fb_pcb_disc(ctx, b, px, y - stub_l * 0.65f, pad_r * 1.15f, pal->tin_shadow);
            fb_pcb_disc(ctx, b, px, y - stub_l * 0.65f, pad_r, pal->tin_pad);
            fb_pcb_rect(ctx, b, px - pad_r * 0.55f, y - stub_l * 0.65f, pad_r * 1.1f, stub_l, pal->tin_pad);
            fb_pcb_disc(ctx, b, px, y + h + stub_l * 0.65f, pad_r * 1.15f, pal->tin_shadow);
            fb_pcb_disc(ctx, b, px, y + h + stub_l * 0.65f, pad_r, pal->tin_pad);
            fb_pcb_rect(ctx, b, px - pad_r * 0.55f, y + h - stub_l * 0.35f, pad_r * 1.1f, stub_l, pal->tin_pad);
        } else {
            float py = y + pos;
            fb_pcb_disc(ctx, b, x - stub_l * 0.65f, py, pad_r * 1.15f, pal->tin_shadow);
            fb_pcb_disc(ctx, b, x - stub_l * 0.65f, py, pad_r, pal->tin_pad);
            fb_pcb_rect(ctx, b, x - stub_l * 0.65f, py - pad_r * 0.55f, stub_l, pad_r * 1.1f, pal->tin_pad);
            fb_pcb_disc(ctx, b, x + w + stub_l * 0.65f, py, pad_r * 1.15f, pal->tin_shadow);
            fb_pcb_disc(ctx, b, x + w + stub_l * 0.65f, py, pad_r, pal->tin_pad);
            fb_pcb_rect(ctx, b, x + w - stub_l * 0.35f, py - pad_r * 0.55f, stub_l, pad_r * 1.1f, pal->tin_pad);
        }
    }
}

FB_C_LOCAL void fb_pcb_draw_qfp_fringe(
    const fb_pcb_ctx_t *ctx,
    fb_vec_builder_t *b,
    const fb_pcb_palette_t *pal,
    float x,
    float y,
    float w,
    float h,
    fb_u32 per_side,
    int qfn_flush
) {
    fb_u32 i;
    float lead_l = qfn_flush ? 1.4f : fb_pcb_clampf(fb_pcb_minf(w, h) * 0.11f, 2.0f, 5.0f);
    float inset = fb_pcb_clampf(fb_pcb_minf(w, h) * 0.12f, 2.0f, 6.0f);
    float step_x, step_y, lw_x, lw_y;
    if (per_side < 4U) per_side = 4U;
    if (per_side > 28U) per_side = 28U;
    step_x = fb_pcb_maxf(1.2f, (w - 2.0f * inset) / (float)per_side);
    step_y = fb_pcb_maxf(1.2f, (h - 2.0f * inset) / (float)per_side);
    lw_x = fb_pcb_clampf(step_x * 0.48f, 0.7f, 2.0f);
    lw_y = fb_pcb_clampf(step_y * 0.48f, 0.7f, 2.0f);

    for (i = 0U; i < per_side; ++i) {
        float px = x + inset + ((float)i + 0.5f) * step_x - lw_x * 0.5f;
        float py = y + inset + ((float)i + 0.5f) * step_y - lw_y * 0.5f;
        fb_pcb_rect(ctx, b, px, y - lead_l, lw_x, lead_l + 1.0f, pal->tin_pad);
        fb_pcb_rect(ctx, b, px, y + h - 1.0f, lw_x, lead_l + 1.0f, pal->tin_pad);
        fb_pcb_rect(ctx, b, x - lead_l, py, lead_l + 1.0f, lw_y, pal->tin_pad);
        fb_pcb_rect(ctx, b, x + w - 1.0f, py, lead_l + 1.0f, lw_y, pal->tin_pad);
    }
}

FB_C_LOCAL void fb_pcb_draw_chip(
    const fb_pcb_ctx_t *ctx,
    fb_vec_builder_t *b,
    const fb_pcb_palette_t *pal,
    const fb_probe_chip_t *c,
    float x,
    float y,
    float w,
    float h,
    int audio_hot
) {
    fb_u16 pkg = (c->pkg_code != FB_PROBE_PKG_AUTO && c->pkg_code < FB_PROBE_PKG_COUNT)
        ? c->pkg_code : fb_probe_default_pkg_for_kind(c->kind);
    fb_u32 rot_q = fb_probe_chip_rot_q(c->flags);
    int powered = ((c->flags & FB_PROBE_CFLAG_POWERED) != 0U);
    int active  = ((c->flags & FB_PROBE_CFLAG_ACTIVE) != 0U);
    int faulted = ((c->flags & FB_PROBE_CFLAG_FAULTED) != 0U);
    int wfi     = ((c->flags & FB_PROBE_CFLAG_WFI_SLEEP) != 0U);
    int horiz   = (w >= h);

    /* 1. Card-Edge Connector (ONLY package drawing ENIG gold fingers!) */
    if (pkg == FB_PROBE_PKG_CARD_EDGE) {
        fb_u32 fingers, fi;
        float fspan, fstep, fw;
        fb_pcb_rect(ctx, b, x + 2.0f, y + 2.5f, w, h, pal->epoxy_shadow);
        fb_pcb_rect(ctx, b, x, y, w, h, pal->epoxy_body);
        fb_pcb_rect_border(ctx, b, x, y, w, h, 1.2f, pal->epoxy_chamfer);
        /* Recessed matte slot cavity */
        if (horiz) {
            fb_pcb_rect(ctx, b, x + 4.0f, y + h * 0.22f, w - 8.0f, h * 0.28f, pal->cavity_dark);
            fingers = (fb_u32)(w / 4.2f);
            if (fingers > 36U) fingers = 36U;
            if (fingers < 8U) fingers = 8U;
            fspan = w - 10.0f;
            fstep = fspan / (float)fingers;
            fw = fb_pcb_clampf(fstep * 0.62f, 1.1f, 3.2f);
            for (fi = 0U; fi < fingers; ++fi) {
                float fx = x + 5.0f + ((float)fi + 0.5f) * fstep - fw * 0.5f;
                fb_pcb_rect(ctx, b, fx, y + h * 0.58f, fw, h * 0.36f, pal->gold);
                fb_pcb_rect(ctx, b, fx, y + h * 0.58f, fw, 1.0f, pal->gold_rim);
            }
        } else {
            fb_pcb_rect(ctx, b, x + w * 0.22f, y + 4.0f, w * 0.28f, h - 8.0f, pal->cavity_dark);
            fingers = (fb_u32)(h / 4.2f);
            if (fingers > 36U) fingers = 36U;
            if (fingers < 8U) fingers = 8U;
            fspan = h - 10.0f;
            fstep = fspan / (float)fingers;
            fw = fb_pcb_clampf(fstep * 0.62f, 1.1f, 3.2f);
            for (fi = 0U; fi < fingers; ++fi) {
                float fy = y + 5.0f + ((float)fi + 0.5f) * fstep - fw * 0.5f;
                fb_pcb_rect(ctx, b, x + w * 0.58f, fy, w * 0.36f, fw, pal->gold);
                fb_pcb_rect(ctx, b, x + w * 0.58f, fy, 1.0f, fw, pal->gold_rim);
            }
        }
        return;
    }

    /* 2. Stamped Brushed Aluminum RF / AV Shield Can (NES MOD RF) */
    if (pkg == FB_PROBE_PKG_RF_CAN) {
        float cr = fb_pcb_clampf(fb_pcb_minf(w, h) * 0.14f, 3.0f, 8.0f);
        fb_pcb_brushed_metal(ctx, b, pal, x, y, w, h, 0);
        /* Folded ground tabs */
        fb_pcb_rect(ctx, b, x - 2.0f, y + h * 0.25f, 2.5f, 5.0f, pal->tin_pad);
        fb_pcb_rect(ctx, b, x - 2.0f, y + h * 0.68f, 2.5f, 5.0f, pal->tin_pad);
        fb_pcb_rect(ctx, b, x + w - 0.5f, y + h * 0.25f, 2.5f, 5.0f, pal->tin_pad);
        fb_pcb_rect(ctx, b, x + w - 0.5f, y + h * 0.68f, 2.5f, 5.0f, pal->tin_pad);
        /* Stamped lid inset + dual AV/RF barrel bosses */
        fb_pcb_rect_border(ctx, b, x + 4.0f, y + 4.0f, w - 8.0f, h - 8.0f, 1.0f, pal->alu_lo);
        fb_pcb_disc(ctx, b, x + w * 0.28f, y + h * 0.30f, cr, pal->nickel_dark);
        fb_pcb_disc(ctx, b, x + w * 0.28f, y + h * 0.30f, cr * 0.72f, pal->key_red);
        fb_pcb_disc(ctx, b, x + w * 0.28f, y + h * 0.30f, cr * 0.32f, pal->cavity_dark);
        fb_pcb_disc(ctx, b, x + w * 0.68f, y + h * 0.30f, cr, pal->nickel_dark);
        fb_pcb_disc(ctx, b, x + w * 0.68f, y + h * 0.30f, cr * 0.72f, pal->signal_pulse);
        fb_pcb_disc(ctx, b, x + w * 0.68f, y + h * 0.30f, cr * 0.32f, pal->cavity_dark);
        return;
    }

    /* 3. TO-220 Voltage Regulator (7805 / CGB DC-DC) with Brushed Heatsink Tab */
    if (pkg == FB_PROBE_PKG_TO220) {
        float tab_h = h * 0.38f;
        float hr = fb_pcb_clampf(fb_pcb_minf(w, tab_h) * 0.28f, 1.5f, 3.8f);
        fb_u32 pi;
        fb_pcb_brushed_metal(ctx, b, pal, x, y, w, tab_h, 0);
        fb_pcb_disc(ctx, b, x + w * 0.5f, y + tab_h * 0.5f, hr, pal->cavity_dark);
        fb_pcb_epoxy_body(ctx, b, pal, x, y + tab_h, w, h - tab_h, rot_q, 0, faulted, 0);
        for (pi = 0U; pi < 3U; ++pi) {
            float px = x + w * (0.22f + (float)pi * 0.28f);
            fb_pcb_rect(ctx, b, px - 1.2f, y + h - 0.5f, 2.4f, 4.5f, pal->tin_pad);
            fb_pcb_disc(ctx, b, px, y + h + 3.5f, 1.8f, pal->tin_pad);
        }
        return;
    }

    /* 4. Radial Electrolytic Capacitor Can (silver vent cross + polarity band) */
    if (pkg == FB_PROBE_PKG_CAP_RAD) {
        float cx = x + w * 0.5f, cy = y + h * 0.5f;
        float r = fb_pcb_maxf(3.0f, fb_pcb_minf(w, h) * 0.48f);
        fb_pcb_disc(ctx, b, cx + 1.5f, cy + 1.8f, r, pal->epoxy_shadow);
        fb_pcb_disc(ctx, b, cx, cy, r, pal->cap_can);
        /* Polarity stripe cleanly inset inside circular cap silhouette */
        fb_pcb_rect(ctx, b, cx + r * 0.34f, cy - r * 0.42f, r * 0.24f, r * 0.84f, pal->cap_stripe);
        fb_pcb_disc(ctx, b, cx, cy, r * 0.62f, pal->alu_base);
        fb_pcb_seg(ctx, b, cx - r * 0.45f, cy, cx + r * 0.45f, cy, 1.0f, pal->alu_lo);
        fb_pcb_seg(ctx, b, cx, cy - r * 0.45f, cx, cy + r * 0.45f, 1.0f, pal->alu_lo);
        return;
    }

    /* 5. Flush Carbon-Gold Tactile D-Pad / A-B Pads (CGB-CPU-02) */
    if (pkg == FB_PROBE_PKG_CARBON_PAD) {
        float cx = x + w * 0.5f, cy = y + h * 0.5f;
        if (fb_pcb_str_has(c->id, "dpad") || fb_pcb_str_has(c->label, "DPAD") ||
            (w >= 18.0f && h >= 18.0f && fb_pcb_absf(w - h) < 8.0f)) {
            float arm = fb_pcb_minf(w, h) * 0.34f;
            fb_pcb_rect(ctx, b, cx - arm * 0.5f, y, arm, h, pal->carbon_pad);
            fb_pcb_rect(ctx, b, x, cy - arm * 0.5f, w, arm, pal->carbon_pad);
            /* 4 ENIG gold comb contacts at cardinal pads */
            fb_pcb_disc(ctx, b, cx, y + arm * 0.5f, arm * 0.36f, pal->gold);
            fb_pcb_disc(ctx, b, cx, y + h - arm * 0.5f, arm * 0.36f, pal->gold);
            fb_pcb_disc(ctx, b, x + arm * 0.5f, cy, arm * 0.36f, pal->gold);
            fb_pcb_disc(ctx, b, x + w - arm * 0.5f, cy, arm * 0.36f, pal->gold);
            fb_pcb_rect(ctx, b, cx - arm * 0.4f, y + arm * 0.45f, arm * 0.8f, 1.2f, pal->carbon_pad);
            fb_pcb_rect(ctx, b, cx - arm * 0.4f, y + h - arm * 0.55f, arm * 0.8f, 1.2f, pal->carbon_pad);
        } else {
            float r = fb_pcb_maxf(3.0f, fb_pcb_minf(w, h) * 0.46f);
            fb_pcb_disc(ctx, b, cx, cy, r, pal->gold_rim);
            fb_pcb_disc(ctx, b, cx, cy, r * 0.88f, pal->gold);
            /* Interdigitated dark carbon separation fingers */
            fb_pcb_rect(ctx, b, cx - r * 0.62f, cy - 1.6f, r * 1.24f, 1.1f, pal->carbon_pad);
            fb_pcb_rect(ctx, b, cx - r * 0.62f, cy + 0.6f, r * 1.24f, 1.1f, pal->carbon_pad);
        }
        return;
    }

    /* 6. Flat FFC LCD Flex Ribbon Connector (CGB-CPU-02) */
    if (pkg == FB_PROBE_PKG_FFC_RIBBON) {
        fb_u32 ti, traces = 10U;
        fb_pcb_rect(ctx, b, x + 1.2f, y + 1.5f, w, h, pal->epoxy_shadow);
        fb_pcb_rect(ctx, b, x, y, w, h * 0.58f, pal->key_cream);
        fb_pcb_rect(ctx, b, x + 1.5f, y + h * 0.38f, w - 3.0f, h * 0.22f, pal->epoxy_body);
        fb_pcb_rect(ctx, b, x + 2.0f, y + h * 0.58f, w - 4.0f, h * 0.42f, pal->flex_amber);
        for (ti = 0U; ti < traces; ++ti) {
            float tx = x + 4.0f + ((float)ti + 0.5f) * ((w - 8.0f) / (float)traces);
            fb_pcb_rect(ctx, b, tx, y + h * 0.60f, 0.9f, h * 0.38f, pal->gold);
        }
        return;
    }

    /* 7. 0805 SMD Passive Cap / Resistor / SIP Array */
    if (pkg == FB_PROBE_PKG_PASSIVE_SMD) {
        int is_res = (c->refdes[0] == 'R' || c->refdes[0] == 'r');
        fb_u32 body = is_res ? pal->smd_res : pal->smd_ceramic;
        if (horiz) {
            float cap_w = fb_pcb_maxf(1.5f, w * 0.26f);
            fb_pcb_rect(ctx, b, x, y, cap_w, h, pal->tin_pad);
            fb_pcb_rect(ctx, b, x + w - cap_w, y, cap_w, h, pal->tin_pad);
            fb_pcb_rect(ctx, b, x + cap_w, y + 0.5f, w - 2.0f * cap_w, h - 1.0f, body);
        } else {
            float cap_h = fb_pcb_maxf(1.5f, h * 0.26f);
            fb_pcb_rect(ctx, b, x, y, w, cap_h, pal->tin_pad);
            fb_pcb_rect(ctx, b, x, y + h - cap_h, w, cap_h, pal->tin_pad);
            fb_pcb_rect(ctx, b, x + 0.5f, y + cap_h, w - 1.0f, h - 2.0f * cap_h, body);
        }
        return;
    }

    /* 8. Crystal Oscillator Can (HC49-U brushed metal oval) */
    if (pkg == FB_PROBE_PKG_XTAL) {
        float cx = x + w * 0.5f, cy = y + h * 0.5f;
        fb_pcb_oval(ctx, b, cx + 1.2f, cy + 1.6f, w * 0.50f, h * 0.48f, pal->epoxy_shadow);
        fb_pcb_oval(ctx, b, cx, cy, w * 0.50f, h * 0.48f, pal->alu_lo);
        fb_pcb_oval(ctx, b, cx, cy, w * 0.44f, h * 0.40f, pal->alu_base);
        fb_pcb_oval(ctx, b, cx - w * 0.08f, cy - h * 0.08f, w * 0.26f, h * 0.16f, pal->alu_hi);
        return;
    }

    /* 9. PGA-168 Ceramic + Gold Lid / Heatsink (486 / doom_deck) */
    if (pkg == FB_PROBE_PKG_PGA168) {
        fb_u32 fi, fins = 7U;
        fb_pcb_rect(ctx, b, x + 2.0f, y + 2.5f, w, h, pal->epoxy_shadow);
        fb_pcb_rect(ctx, b, x, y, w, h, pal->ceramic_body);
        fb_pcb_rect_border(ctx, b, x, y, w, h, 1.5f, pal->ceramic_rim);
        fb_pcb_rect_border(ctx, b, x + 3.0f, y + 3.0f, w - 6.0f, h - 6.0f, 1.5f, pal->gold);
        /* Brushed aluminum heatsink fins in center */
        for (fi = 0U; fi < fins; ++fi) {
            float fy = y + 6.0f + (float)fi * ((h - 12.0f) / (float)fins);
            fb_pcb_rect(ctx, b, x + 6.0f, fy, w - 12.0f, 2.0f,
                ((fi & 1U) == 0U) ? pal->alu_base : pal->alu_lo);
        }
        return;
    }

    /* 10. BGA Package (FB-LINUX / FB-TEMPLE SoC with brushed aluminum IHS) */
    if (pkg == FB_PROBE_PKG_BGA) {
        float pad = fb_pcb_clampf(fb_pcb_minf(w, h) * 0.16f, 2.5f, 7.0f);
        fb_pcb_epoxy_body(ctx, b, pal, x, y, w, h, rot_q, 0, faulted, wfi);
        fb_pcb_brushed_metal(ctx, b, pal, x + pad, y + pad, w - 2.0f * pad, h - 2.0f * pad, 0);
        fb_pcb_disc(ctx, b, x + 3.0f, y + 3.0f, 1.5f, pal->gold);
        return;
    }

    /* 11. QFP / QFP-128 / QFN (FB-W32, CGB-CPU, FB-DAC) */
    if (pkg == FB_PROBE_PKG_QFP128 || pkg == FB_PROBE_PKG_QFP || pkg == FB_PROBE_PKG_QFN) {
        fb_u32 per_side = (pkg == FB_PROBE_PKG_QFP128) ? 24U : ((pkg == FB_PROBE_PKG_QFN) ? 8U : 12U);
        fb_pcb_draw_qfp_fringe(ctx, b, pal, x, y, w, h, per_side, (pkg == FB_PROBE_PKG_QFN));
        fb_pcb_epoxy_body(ctx, b, pal, x, y, w, h, rot_q, 0, faulted, wfi);
        if (w > 18.0f && h > 18.0f) {
            fb_pcb_rect_border(ctx, b, x + 3.5f, y + 3.5f, w - 7.0f, h - 7.0f, 0.8f, pal->epoxy_chamfer);
        }
        /* Subtle status indicator dot ONLY (never orange-flood the package!) */
        if (c->kind == FB_PROBE_CHIP_DAC && audio_hot) {
            fb_pcb_disc(ctx, b, x + w - 4.5f, y + 4.5f, 2.0f, pal->signal_pulse);
        } else if (active && !wfi && powered && !faulted) {
            fb_pcb_disc(ctx, b, x + w - 4.5f, y + 4.5f, 1.8f, pal->copper_live);
        }
        return;
    }

    /* 12. TSOP-28 / SSOP / SOP / SOT-23 SMD Gull-Wing Packages */
    if (pkg == FB_PROBE_PKG_TSOP28 || pkg == FB_PROBE_PKG_SOP) {
        fb_u32 per_side = (pkg == FB_PROBE_PKG_TSOP28) ? 14U
            : ((fb_pcb_maxf(w, h) < 18.0f) ? 3U : 9U);
        fb_pcb_draw_dip_pins(ctx, b, pal, x, y, w, h, per_side, horiz);
        fb_pcb_epoxy_body(ctx, b, pal, x, y, w, h, rot_q, 0, faulted, wfi);
        return;
    }

    /* 13. DIP-40 / DIP-24 / DIP-20 / DIP-16 / DIP-14 / ROM EPROM / Generic DIP */
    if (pkg == FB_PROBE_PKG_DIP40 || pkg == FB_PROBE_PKG_DIP24 || pkg == FB_PROBE_PKG_DIP20 ||
        pkg == FB_PROBE_PKG_DIP16 || pkg == FB_PROBE_PKG_DIP14 || pkg == FB_PROBE_PKG_DIP ||
        pkg == FB_PROBE_PKG_ROM_CART) {
        fb_u32 per_side = 8U;
        if (pkg == FB_PROBE_PKG_DIP40) per_side = 20U;
        else if (pkg == FB_PROBE_PKG_DIP24 || pkg == FB_PROBE_PKG_ROM_CART) per_side = 12U;
        else if (pkg == FB_PROBE_PKG_DIP20) per_side = 10U;
        else if (pkg == FB_PROBE_PKG_DIP16) per_side = 8U;
        else if (pkg == FB_PROBE_PKG_DIP14) per_side = 7U;
        fb_pcb_draw_dip_pins(ctx, b, pal, x, y, w, h, per_side, horiz);
        fb_pcb_epoxy_body(ctx, b, pal, x, y, w, h, rot_q, 1, faulted, wfi);
        /* EPROM quartz window glint for ROM/FLASH chips */
        if ((c->kind == FB_PROBE_CHIP_ROM || c->kind == FB_PROBE_CHIP_FLASH || pkg == FB_PROBE_PKG_ROM_CART) &&
            w > 22.0f && h > 12.0f) {
            float ww = fb_pcb_minf(w * 0.24f, 12.0f), wh = fb_pcb_minf(h * 0.42f, 9.0f);
            float wx = x + (w - ww) * 0.5f, wy = y + (h - wh) * 0.5f;
            fb_pcb_rect(ctx, b, wx - 1.0f, wy - 1.0f, ww + 2.0f, wh + 2.0f, pal->gold_rim);
            fb_pcb_rect(ctx, b, wx, wy, ww, wh, FB_PCB_RGBA(0x22U, 0x2DU, 0x3DU, 255U));
            fb_pcb_rect(ctx, b, wx + ww * 0.28f, wy + wh * 0.28f, ww * 0.44f, wh * 0.44f, pal->alu_lo);
        }
        return;
    }

    /* 14. Tactile Switch / Push Button (nickel bezel + retro cap) */
    if (pkg == FB_PROBE_PKG_TACT_SW || pkg == FB_PROBE_PKG_TACT_BTN) {
        int on = (c->pin_out != 0U || active);
        fb_pcb_rect(ctx, b, x + 1.2f, y + 1.5f, w, h, pal->epoxy_shadow);
        fb_pcb_rect(ctx, b, x, y, w, h, pal->nickel);
        fb_pcb_rect_border(ctx, b, x, y, w, h, 1.0f, pal->nickel_dark);
        fb_pcb_rect(ctx, b, x + 2.0f, y + 2.0f, w - 4.0f, h - 4.0f, pal->cavity_dark);
        if (pkg == FB_PROBE_PKG_TACT_BTN || c->kind == FB_PROBE_CHIP_BUTTON) {
            float r = fb_pcb_maxf(2.4f, fb_pcb_minf(w, h) * 0.30f);
            fb_pcb_disc(ctx, b, x + w * 0.5f, y + h * 0.5f, r, on ? pal->key_red : pal->key_cream);
        } else {
            float bw = (w - 5.0f) * 0.52f;
            float bx = on ? (x + w - 2.5f - bw) : (x + 2.5f);
            fb_pcb_rect(ctx, b, bx, y + 2.5f, bw, h - 5.0f, on ? pal->copper_live : pal->key_cream);
        }
        return;
    }

    /* 15. LED Indicator with Soft Halo */
    if (pkg == FB_PROBE_PKG_LED) {
        float cx = x + w * 0.5f, cy = y + h * 0.5f;
        float r = fb_pcb_maxf(2.4f, fb_pcb_minf(w, h) * 0.44f);
        int lit = (powered && (c->pin_in != 0U || active));
        if (lit && !faulted) {
            fb_pcb_disc(ctx, b, cx, cy, r * 1.85f, pal->led_ok_halo);
        }
        fb_pcb_disc(ctx, b, cx, cy, r * 1.12f, pal->nickel_dark);
        fb_pcb_disc(ctx, b, cx, cy, r * 0.92f,
            faulted ? pal->fault_red : (lit ? pal->led_ok : pal->led_off));
        fb_pcb_disc(ctx, b, cx - r * 0.26f, cy - r * 0.26f, r * 0.28f,
            FB_PCB_RGBA(0xFFU, 0xFFU, 0xFFU, lit ? 160U : 60U));
        return;
    }

    /* 16. Compact Top-Down Display / CRT Bezel Module */
    if (pkg == FB_PROBE_PKG_CRT_MOD) {
        float pad = fb_pcb_clampf(fb_pcb_minf(w, h) * 0.12f, 2.0f, 5.0f);
        fb_pcb_rect(ctx, b, x + 1.5f, y + 2.0f, w, h, pal->epoxy_shadow);
        fb_pcb_rect(ctx, b, x, y, w, h, pal->epoxy_body);
        fb_pcb_rect_border(ctx, b, x, y, w, h, 1.2f, pal->nickel_dark);
        fb_pcb_rect(ctx, b, x + pad, y + pad, w - 2.0f * pad, h - 2.0f * pad,
            powered ? FB_PCB_RGBA(0x16U, 0x26U, 0x22U, 255U) : pal->cavity_dark);
        if (powered) {
            fb_pcb_rect(ctx, b, x + pad + 2.0f, y + pad + 2.0f, (w - 2.0f * pad) * 0.35f, 1.5f,
                FB_PCB_RGBA(0x60U, 0xB8U, 0x8EU, 130U));
        }
        return;
    }

    /* 17. Brushed Metal RJ45 NIC Cage */
    if (pkg == FB_PROBE_PKG_NIC_RJ) {
        fb_pcb_brushed_metal(ctx, b, pal, x, y, w, h, 0);
        fb_pcb_rect(ctx, b, x + 3.0f, y + 3.0f, w - 6.0f, h * 0.52f, pal->cavity_dark);
        fb_pcb_rect(ctx, b, x + 3.0f, y + h - 5.0f, 3.5f, 2.5f, powered ? pal->led_ok : pal->led_off);
        fb_pcb_rect(ctx, b, x + w - 6.5f, y + h - 5.0f, 3.5f, 2.5f, active ? pal->signal_pulse : pal->led_off);
        return;
    }

    /* 18. Shrouded Pin Header (PAD / KBD / HID) */
    {
        fb_u32 col, row;
        fb_pcb_rect(ctx, b, x + 1.2f, y + 1.5f, w, h, pal->epoxy_shadow);
        fb_pcb_rect(ctx, b, x, y, w, h, pal->epoxy_body);
        fb_pcb_rect_border(ctx, b, x, y, w, h, 1.0f, pal->epoxy_chamfer);
        for (row = 0U; row < 2U; ++row) {
            for (col = 0U; col < 5U; ++col) {
                float px = x + 3.0f + ((float)col + 0.5f) * ((w - 6.0f) / 5.0f);
                float py = y + 3.0f + ((float)row + 0.5f) * ((h - 6.0f) / 2.0f);
                fb_pcb_rect(ctx, b, px - 1.1f, py - 1.1f, 2.2f, 2.2f, pal->gold);
            }
        }
    }
}

#endif /* FB_PCB_TOP_H */
