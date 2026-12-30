/*
 * fb_vec.h - Strict ISO C89 FGS1 Marshalled Quadratic-Bezier Slug Vector Library
 *
 * Implements FB-STD-004 Rev 2 (`sdk/board/gen/fb_l4_plot.h`):
 *   - 6-Type canonical FGS1 vector slab builder with mandatory glyph & primitive instancing
 *   - Full structural + semantic validator (`fb_vec_validate` / `fb_vec_validate_ex`)
 *   - Adaptive u32 spatial band GPU packer (`fb_vec_pack_gpu`) with hard DoS ceilings
 *   - Standalone SVG 1.1 exporter (`fb_vec_to_svg` / `fb_vec_to_svg_ex`)
 *   - Cancellation-free Citardauq MIT Slug analytic-winding CPU rasterizer (`fb_vec_to_rgba`)
 *
 * Rules:
 *   - Strict ISO C89 (`-std=c89 -pedantic -Wall -Wextra -Werror -Wcast-align -ffp-contract=off`).
 *   - Zero malloc, zero libc headers, zero host libm, zero globals.
 *   - Compiles identically on native host (ASan/UBSan) and freestanding `wasm32-unknown-unknown`.
 */
#ifndef FB_VEC_H
#define FB_VEC_H

#include "fb_arena.h"
#include "fb_bytes.h"
#include "fe_marshal.h"
#include "board/gen/fb_l4_plot.h"

#define FB_VEC_PEN_NONE         0xFFFFFFFFU
#define FB_VEC_GLYPH_WHITESPACE 0xFFFFFFFFU
#define FB_VEC_MAX_STATIC_SLABS 64U

#define FB_VEC_SHEET_STRIDE     64U
#define FB_VEC_CURVE_STRIDE     24U
#define FB_VEC_SHAPE_STRIDE     32U
#define FB_VEC_INSTANCE_STRIDE  40U
#define FB_VEC_CLIP_STRIDE      16U
#define FB_VEC_GLYPH_STRIDE     16U

typedef struct {
    float p1x;
    float p1y;
    float p2x;
    float p2y;
    float p3x;
    float p3y;
} fb_vec_curve_t;

typedef struct {
    fb_u32 first_curve;
    fb_u32 curve_count;
    float min_x;
    float min_y;
    float max_x;
    float max_y;
    fb_u32 default_pen;
    fb_u32 flags;
} fb_vec_shape_t;

typedef struct {
    fb_u32 src_slab_id;
    fb_u32 shape_id;
    float x;
    float y;
    float m00;
    float m01;
    float m10;
    float m11;
    fb_u32 color_rgba8;
    fb_u32 clip_and_flags;
} fb_vec_instance_t;

typedef struct {
    float min_x;
    float min_y;
    float max_x;
    float max_y;
} fb_vec_clip_t;

typedef struct {
    fb_u32 codepoint;
    fb_u32 shape_id;
    float advance_em;
    float lsb_em;
} fb_vec_glyph_metric_t;

typedef struct {
    fb_u32 schema_rev;
    fb_u32 w_mm_x10;
    fb_u32 h_mm_x10;
    fb_u32 paper_id;
    fb_u32 medium_id;
    fb_u32 flags;
    float font_ascender_em;
    float font_descender_em;
    float font_line_gap_em;
    const fb_u8 *slab;
    fb_u32 slab_len;
    const fb_u8 *curves_ptr;
    fb_u32 curve_count;
    const fb_u8 *shapes_ptr;
    fb_u32 shape_count;
    const fb_u8 *instances_ptr;
    fb_u32 instance_count;
    const fb_u8 *clips_ptr;
    fb_u32 clip_count;
    const fb_u8 *glyphs_ptr;
    fb_u32 glyph_count;
} fb_vec_view_t;

typedef struct {
    fb_u32 w_mm_x10;
    fb_u32 h_mm_x10;
    fb_u8 paper_id;
    fb_u8 medium_id;
    float font_ascender_em;
    float font_descender_em;
    float font_line_gap_em;

    fb_vec_curve_t *curves;
    fb_u32 curve_cap;
    fb_u32 curve_count;

    fb_vec_shape_t *shapes;
    fb_u32 shape_cap;
    fb_u32 shape_count;

    fb_vec_instance_t *instances;
    fb_u32 instance_cap;
    fb_u32 instance_count;

    fb_vec_clip_t *clips;
    fb_u32 clip_cap;
    fb_u32 clip_count;

    fb_vec_glyph_metric_t *glyphs;
    fb_u32 glyph_cap;
    fb_u32 glyph_count;

    fb_u32 active_clip_id;
    int overflow;

    /* Open shape/contour state */
    int in_shape;
    fb_u32 cur_shape_first;
    fb_u32 cur_shape_pen;
    int in_contour;
    float c_start_x;
    float c_start_y;
    float c_cur_x;
    float c_cur_y;

    /* Cached reusable shapes (0xFFFFFFFF = unallocated) */
    fb_u32 unit_rect_shape;
    fb_u32 unit_seg_shape;
    fb_u32 unit_disc_shape;
    fb_u32 cached_ring_shape;
    float cached_ring_ratio;
    fb_u32 iso_glyph_shape[95];
    fb_u32 spleen_glyph_shape[95];
} fb_vec_builder_t;

typedef struct {
    float min_x;
    float min_y;
    float max_x;
    float max_y;
    fb_u32 band_x_count;
    fb_u32 band_y_count;
    fb_u32 hband_off;
    fb_u32 vband_off;
} fb_vec_gpu_shape_t;

typedef struct {
    float *curves_f32;
    fb_u32 curves_cap_floats;
    fb_u32 curves_floats_written;
    fb_vec_gpu_shape_t *shapes;
    fb_u32 shapes_cap;
    fb_u32 shapes_written;
    fb_u32 *band_words;
    fb_u32 band_words_cap;
    fb_u32 band_words_written;
    fb_u32 max_band_pop;
} fb_vec_gpu_pack_t;

/* TX-02 complete 6 papers x 8 pens palette table (RGBA8, R in low byte). */
fb_u32 fb_vec_paper_rgba8(fb_u8 paper_id);
fb_u32 fb_vec_pen_rgba8(fb_u8 paper_id, fb_u8 pen_id);

/* Deterministic GPU memory charge for a vector slab (bytes). */
fb_u32 fb_vec_asset_charge(fb_u32 slab_bytes, fb_u32 curve_count, fb_u32 shape_count);

/* Exact canonical FGS1 vector slab validation. Returns 1 on valid, 0 on invalid. */
int fb_vec_validate_ex(
    const fb_u8 *data,
    fb_u32 len,
    int allow_external_slab_refs,
    fb_vec_view_t *out_view
);
int fb_vec_validate(const fb_u8 *data, fb_u32 len, fb_vec_view_t *out_view);

/* Builder lifecycle (strictly arena-backed, zero malloc). */
fb_vec_builder_t *fb_vec_begin_font(void *work, fb_u32 bytes);
int fb_vec_begin_caps(
    fb_vec_builder_t *b,
    fb_arena_t *arena,
    fb_u32 w_mm_x10,
    fb_u32 h_mm_x10,
    fb_u8 medium_id,
    fb_u8 paper_id,
    fb_u32 max_curves,
    fb_u32 max_shapes,
    fb_u32 max_instances,
    fb_u32 max_clips,
    fb_u32 max_glyphs
);
int fb_vec_begin(
    fb_vec_builder_t *b,
    fb_arena_t *arena,
    fb_u32 w_mm_x10,
    fb_u32 h_mm_x10,
    fb_u8 medium_id,
    fb_u8 paper_id
);

/* Low-level contour / shape / instance / clip / glyph builders. */
void fb_vec_shape_begin(fb_vec_builder_t *b, fb_u32 default_pen);
void fb_vec_contour_move(fb_vec_builder_t *b, float x, float y);
void fb_vec_contour_line(fb_vec_builder_t *b, float x, float y);
void fb_vec_contour_quad(fb_vec_builder_t *b, float cx, float cy, float x, float y);
void fb_vec_contour_close(fb_vec_builder_t *b);
fb_u32 fb_vec_shape_end(fb_vec_builder_t *b);
fb_u32 fb_vec_unit_rect(fb_vec_builder_t *b);

void fb_vec_add_instance(
    fb_vec_builder_t *b,
    fb_u32 src_slab_id,
    fb_u32 shape_id,
    float x,
    float y,
    float m00,
    float m01,
    float m10,
    float m11,
    fb_u32 color_rgba8
);
fb_u32 fb_vec_add_clip(fb_vec_builder_t *b, float min_x, float min_y, float max_x, float max_y);
void fb_vec_set_clip(fb_vec_builder_t *b, fb_u32 clip_id);
void fb_vec_set_font_metrics(fb_vec_builder_t *b, float asc_em, float desc_em, float line_gap_em);
void fb_vec_add_glyph_metric(
    fb_vec_builder_t *b,
    fb_u32 codepoint,
    fb_u32 shape_id,
    float advance_em,
    float lsb_em
);

/* High-level TX-02 drafting primitives (mm coordinates, mandatory instancing). */
void fb_vec_line(
    fb_vec_builder_t *b,
    float x0,
    float y0,
    float x1,
    float y1,
    float width_mm,
    fb_u8 pen_id,
    fb_u8 dash_mode
);
void fb_vec_rect_fill(
    fb_vec_builder_t *b,
    float x,
    float y,
    float w,
    float h,
    float rx,
    fb_u8 pen_id
);
void fb_vec_rect_stroke(
    fb_vec_builder_t *b,
    float x,
    float y,
    float w,
    float h,
    float rx,
    float width_mm,
    fb_u8 pen_id,
    fb_u8 dash_mode
);
void fb_vec_circle_fill(
    fb_vec_builder_t *b,
    float cx,
    float cy,
    float r,
    fb_u8 pen_id
);
void fb_vec_circle_stroke(
    fb_vec_builder_t *b,
    float cx,
    float cy,
    float r,
    float width_mm,
    fb_u8 pen_id,
    fb_u8 dash_mode
);
void fb_vec_poly_fill(
    fb_vec_builder_t *b,
    const float *pts_xy,
    fb_u32 pt_count,
    fb_u8 pen_id
);
void fb_vec_stroke_text(
    fb_vec_builder_t *b,
    float x,
    float y,
    float cap_h_mm,
    fb_u8 pen_id,
    const char *txt,
    fb_u32 len
);
void fb_vec_dot_text(
    fb_vec_builder_t *b,
    float x,
    float y,
    fb_u8 scale,
    fb_u8 pen_id,
    const char *txt,
    fb_u32 len
);

/* Exact text metric helpers shared across all emitters (zero drift). */
float fb_vec_stroke_text_width(fb_u32 len, float cap_h_mm);
float fb_vec_dot_text_width(fb_u32 len, fb_u8 scale);
float fb_vec_dot_text_height(fb_u8 scale);

/* Finalize builder into a canonical self-validated FGS1 slab. Returns 1 on success. */
int fb_vec_finish(const fb_vec_builder_t *b, fb_u8 *out_buf, fb_u32 out_cap, fb_u32 *out_len);

/* Pack validated FGS1 slab into flat f32 curves + adaptive u32 spatial bands. Returns 1 on success. */
int fb_vec_pack_gpu(const fb_u8 *data, fb_u32 len, fb_vec_gpu_pack_t *pack);

/* Emit standalone SVG 1.1 from validated FGS1 slab. Returns 1 on success. */
int fb_vec_to_svg_ex(
    const fb_u8 *data,
    fb_u32 len,
    fb_u8 paper_override,
    const char *title,
    fb_buf_t *out
);
int fb_vec_to_svg(const fb_u8 *data, fb_u32 len, fb_buf_t *out);

/* Slab ID zero uses the frame. IDs 1..count borrow immutable views from
 * fb_vec_validate. The caller keeps their backing bytes alive for the call. */
int fb_vec_to_rgba_layers(
    const fb_u8 *data, fb_u32 len, fb_u8 paper_override,
    fb_u8 *rgba_out, fb_u32 out_w, fb_u32 out_h,
    const fb_vec_view_t *slabs, fb_u32 count
);

/* Non-clearing layers blend over an existing RGBA8 frame in painter order. */
int fb_vec_raster_layer(
    const fb_u8 *data, fb_u32 len, fb_u8 paper_override,
    fb_u8 *rgba_out, fb_u32 out_w, fb_u32 out_h,
    const fb_vec_view_t *slabs, fb_u32 count, int clear
);

/* Rasterize validated FGS1 slab into caller RGBA8 buffer using Citardauq MIT Slug winding. */
int fb_vec_to_rgba_ex(
    const fb_u8 *data,
    fb_u32 len,
    fb_u8 paper_override,
    fb_u8 *rgba_out,
    fb_u32 out_w,
    fb_u32 out_h
);
int fb_vec_to_rgba(
    const fb_u8 *data,
    fb_u32 len,
    fb_u8 *rgba_out,
    fb_u32 out_w,
    fb_u32 out_h
);

#endif /* FB_VEC_H */
