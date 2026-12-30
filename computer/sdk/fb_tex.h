/*
 * fb_tex.h - Strict ISO C89 Technical Datasheet, PCB Schematic, Plate & Notice Typesetter
 *
 * Replaces C99 `clay.h` (deleted) and Rust's duplicate `build_notice_fplot()` with
 * deterministic, zero-malloc, zero-global, `wasm32`-clean ISO C89 emitters producing
 * canonical `FGS1` vector slabs (`sdk/fb_vec.h`).
 */
#ifndef FB_TEX_H
#define FB_TEX_H

#include "fb_diag.h"
#include "fb_std.h"
#include "fb_vec.h"

typedef struct {
    const char *id;
    const char *label;
    const char *package;
    const char *kind;
    float pos_x;
    float pos_y;
    float size_w;
    float size_h;
    float label_x;
    float label_y;
} fb_board_chip_geom_t;

typedef struct {
    fb_u8 is_bot;
    fb_u8 domain; /* 0=signal, 1=pwr, 2=rst, 3=flink */
    fb_u32 pt_offset;
    fb_u32 pt_count;
} fb_board_seg_geom_t;

typedef struct {
    const char *id;
    const char *title;
    float size_w;
    float size_h;
    fb_u32 chip_count;
    const fb_board_chip_geom_t *chips;
    fb_u32 seg_count;
    const fb_board_seg_geom_t *segs;
    fb_u32 pt_count;
    const float *pts_xy; /* interleaved [x0, y0, x1, y1, ...] */
    fb_u32 via_count;
    const float *vias_xy;
} fb_board_geom_t;

/* Lay out an ISO A4 (210 x 297 mm) TX-02 `.fstd` hardware standard datasheet -> FGS1. */
int fb_tex_plot_std(
    const fb_std_registry_t *reg,
    fb_u32 doc_idx,
    fb_u8 medium,
    fb_u8 paper,
    fb_u8 *arena_mem,
    fb_u32 arena_cap,
    fb_u8 *out_fplot,
    fb_u32 out_cap,
    fb_u32 *out_len
);

/* Lay out an ISO A3 (420 x 297 mm) 2-layer PCB schematic + BOM -> FGS1. */
int fb_tex_plot_board(
    const fb_board_geom_t *board,
    fb_u8 medium,
    fb_u8 paper,
    fb_u8 *arena_mem,
    fb_u32 arena_cap,
    fb_u8 *out_fplot,
    fb_u32 out_cap,
    fb_u32 *out_len
);

/* Lay out an etched shop nameplate or actuator badge -> FGS1. */
int fb_tex_plot_plate(
    const char *line1,
    const char *line2,
    fb_u8 accent_pen,
    fb_u8 paper,
    fb_u16 w_mm_x10,
    fb_u16 h_mm_x10,
    fb_u8 *arena_mem,
    fb_u32 arena_cap,
    fb_u8 *out_fplot,
    fb_u32 out_cap,
    fb_u32 *out_len
);

/* Emit transparent bright-white PCB silkscreen overlay -> FGS1. */
int fb_tex_plot_pcb_silk(
    const fb_board_geom_t *board,
    fb_u8 *arena_mem,
    fb_u32 arena_cap,
    fb_u8 *out_fplot,
    fb_u32 out_cap,
    fb_u32 *out_len
);

/* Emit inline signage / wall notice sheet -> FGS1 (replaces Rust build_notice_fplot). */
int fb_tex_plot_notice(
    const char *title,
    const char *body,
    fb_u8 accent_pen,
    fb_u8 paper,
    fb_u8 medium,
    fb_u16 w_mm_x10,
    fb_u16 h_mm_x10,
    fb_u8 *arena_mem,
    fb_u32 arena_cap,
    fb_u8 *out_fplot,
    fb_u32 out_cap,
    fb_u32 *out_len
);

#define fb_vec_plot_notice fb_tex_plot_notice

#endif /* FB_TEX_H */
