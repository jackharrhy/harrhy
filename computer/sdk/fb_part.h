/*
 * fb_part.h - Strict ISO C89 `.fpart` 2-View ASME Y14.3 Orthographic Blueprint Plotter
 *
 * Operates strictly on resolved `.fpart` feature structs (optional `gen_janet` is
 * expanded by the host caller via `footbag-janet` so `janet.c` is never duplicated).
 * Emits canonical `FGS1` vector slabs (`sdk/fb_vec.h`) for both ISO A3 technical
 * blueprints and transparent CNC billet top-face etch overlays.
 */
#ifndef FB_PART_H
#define FB_PART_H

#include "fb_vec.h"

#define FB_PART_OP_POCKET  0U
#define FB_PART_OP_BORE    1U
#define FB_PART_OP_DRILL   2U
#define FB_PART_OP_CROSS   3U
#define FB_PART_OP_SLOT    4U

typedef struct {
    fb_u8 op;
    const char *label;
    float pos_x;
    float pos_z;
    float size_w;
    float size_d;
    float r_mm;
    float span_mm;
    float arm_mm;
    float depth_mm;
} fb_part_feature_t;

typedef struct {
    const char *id;
    const char *code;
    const char *model;
    const char *subtitle;
    float stock_w;
    float stock_h;
    float stock_d;
    float chamfer_mm;
    float corner_r_mm;
    float endmill_r_mm;
    fb_u32 feature_count;
    const fb_part_feature_t *features;
} fb_part_desc_t;

/* Emit an ISO A3 (420 x 297 mm) 2-view orthographic blueprint FGS1 slab. Returns 1 on success. */
int fb_part_plot_blueprint(
    const fb_part_desc_t *part,
    fb_u8 medium,
    fb_u8 paper,
    fb_u8 *arena_mem,
    fb_u32 arena_cap,
    fb_u8 *out_fplot,
    fb_u32 out_cap,
    fb_u32 *out_len
);

/* Emit a transparent top-face billet etch FGS1 slab (replaces _PartEtchCanvas SubViewport). */
int fb_part_plot_billet_etch(
    const fb_part_desc_t *part,
    int is_dark,
    int is_birch,
    fb_u8 *arena_mem,
    fb_u32 arena_cap,
    fb_u8 *out_fplot,
    fb_u32 out_cap,
    fb_u32 *out_len
);

#endif /* FB_PART_H */
