/* Include once alongside the frame adapter. Keep the header-only C codecs
 * and package renderer in one translation unit on both guest targets. */
#ifndef FB_ODIN_PROBE_H
#define FB_ODIN_PROBE_H
#include "fb_pcb_top.h"

#include "wire.h"
typedef char assert_Layout_size[(sizeof(fb_pcb_ctx_t) == 48) ? 1 : -1];
typedef char assert_Palette_size[(sizeof(fb_pcb_palette_t) == 172) ? 1 : -1];

int fb_odin_is_third_party_board(const fb_probe_hdr_t *hdr, const fb_probe_board_t *bd) {
    return fb_pcb_is_third_party_board(hdr, bd);
}

void fb_odin_palette_init(fb_pcb_palette_t *p, const fb_theme_t *t, const fb_probe_hdr_t *hdr,
        const fb_probe_board_t *bd) {
    fb_pcb_palette_init(p, t, hdr, bd);
}

void fb_odin_fit(fb_pcb_ctx_t *ctx, float bw_mm, float bh_mm, float vx, float vy, float vw,
        float vh, float pad_px) {
    fb_pcb_fit(ctx, bw_mm, bh_mm, vx, vy, vw, vh, pad_px);
}

void fb_odin_init_shapes(fb_pcb_ctx_t *ctx, fb_vec_builder_t *b) {
    fb_pcb_init_shapes(ctx, b);
}

void fb_odin_disc(const fb_pcb_ctx_t *ctx, fb_vec_builder_t *b, float cx, float cy, float r,
        fb_u32 rgba) {
    fb_pcb_disc(ctx, b, cx, cy, r, rgba);
}

void fb_odin_seg(const fb_pcb_ctx_t *ctx, fb_vec_builder_t *b, float ax, float ay, float bx,
        float by, float width_px, fb_u32 rgba) {
    fb_pcb_seg(ctx, b, ax, ay, bx, by, width_px, rgba);
}

void fb_odin_seg_dashed(const fb_pcb_ctx_t *ctx, fb_vec_builder_t *b, float ax, float ay, float bx,
        float by, float width_px, float dash_px, float gap_px, fb_u32 rgba) {
    fb_pcb_seg_dashed(ctx, b, ax, ay, bx, by, width_px, dash_px, gap_px, rgba);
}

void fb_odin_draw_substrate(const fb_pcb_ctx_t *ctx, fb_vec_builder_t *b, const fb_pcb_palette_t *pal,
        const fb_probe_board_t *bd) {
    fb_pcb_draw_substrate(ctx, b, pal, bd);
}

void fb_odin_draw_poly_ribbon(const fb_pcb_ctx_t *ctx, fb_vec_builder_t *b, const float *xs, const float *ys,
        fb_u32 npts, fb_u32 lanes, float pitch_px, float stroke_px, int dashed,
        int is_cut, fb_u32 col, fb_u32 fault_col) {
    fb_pcb_draw_poly_ribbon(ctx, b, xs, ys, npts, lanes, pitch_px, stroke_px, dashed, is_cut, col, fault_col);
}

void fb_odin_draw_via(const fb_pcb_ctx_t *ctx, fb_vec_builder_t *b, const fb_pcb_palette_t *pal,
        float x_mm, float y_mm) {
    fb_pcb_draw_via(ctx, b, pal, x_mm, y_mm);
}

void fb_odin_brushed_metal(const fb_pcb_ctx_t *ctx, fb_vec_builder_t *b, const fb_pcb_palette_t *pal,
        float x, float y, float w, float h, int vertical_grain) {
    fb_pcb_brushed_metal(ctx, b, pal, x, y, w, h, vertical_grain);
}

void fb_odin_draw_chip(const fb_pcb_ctx_t *ctx, fb_vec_builder_t *b, const fb_pcb_palette_t *pal,
        const fb_probe_chip_t *c, float x, float y, float w, float h,
        int audio_hot) {
    fb_pcb_draw_chip(ctx, b, pal, c, x, y, w, h, audio_hot);
}

fb_u16 fb_odin_package(const fb_probe_chip_t *c) {
    if (c->pkg_code && c->pkg_code < FB_PROBE_PKG_COUNT) return c->pkg_code;
    return fb_probe_default_pkg_for_kind(c->kind);
}

const char *fb_odin_part(fb_u16 kind) {
    return fb_probe_chip_kind_name(kind);
}

#endif
