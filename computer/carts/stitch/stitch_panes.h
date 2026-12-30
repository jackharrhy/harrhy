/*
 * stitch_panes.h - Interactive RGBA8 Software Surface Panes for Stitch (RFD 0019 W3)
 *
 * Strict ISO C89 freestanding header:
 *   - 1. stitch_adder_t:  4-bit ripple-carry adder schematic with severable C2->C3 trace
 *   - 2. stitch_cube_t:   3D perspective wireframe cube + live harmonic oscilloscope
 *   - 3. stitch_nested_t: nested Stitch desktop with two leaves sharing local_id == 1
 */
#ifndef STITCH_PANES_H
#define STITCH_PANES_H

#include "fe_posix.h"

#define STITCH_PANE_MAX_W 440U
#define STITCH_PANE_MAX_H 320U
#define STITCH_PANE_PIX_CAP (STITCH_PANE_MAX_W * STITCH_PANE_MAX_H * 4U)

#include "fb_ripple.h"

/* 2. Animated 3D Wireframe Cube & Oscilloscope Spectrum Pane (independent instances) */
typedef struct {
    fb_u32 w, h;
    fb_u32 phase_ticks;
    fb_u32 instance_tag; /* 0 = Cube A, 1 = Cube B */
    fb_i32 spin_dir;     /* +1 or -1 */
    fb_u8  paused;
    fb_u8  dark;
    fb_u8  dirty;        /* 1 = needs raster + UPLOAD_RECT */
    fb_u8  full_redraw;  /* 1 = upload full (0,0,w,h), 0 = dirty subrect ok */
    fb_u32 dirty_x, dirty_y, dirty_w, dirty_h;
    fb_u8  pixels[STITCH_PANE_PIX_CAP];
} stitch_cube_t;

void stitch_cube_init(stitch_cube_t *p, fb_u32 instance_tag, fb_u32 w, fb_u32 h, int dark);
void stitch_cube_resize(stitch_cube_t *p, fb_u32 new_w, fb_u32 new_h);
void stitch_cube_set_theme(stitch_cube_t *p, int dark);
void stitch_cube_toggle_pause(stitch_cube_t *p);
int  stitch_cube_tick(stitch_cube_t *p); /* returns 1 if pixels changed (0 when paused!) */
int  stitch_cube_pointer(stitch_cube_t *p, fb_u32 lx, fb_u32 ly, fb_u32 buttons, fb_u32 kind);
void stitch_cube_render(stitch_cube_t *p);

/* 3. Real Nested Stitch-in-Stitch Desktop Pane (2 leaves with EQUAL local_id == 1) */
typedef struct {
    fb_u32 local_id;     /* BOTH leaves intentionally use local_id = 1U! */
    fb_u32 x, y, w, h;   /* leaf rect inside nested surface */
    fb_u32 hit_count;
    fb_u32 last_cx, last_cy; /* last hit in leaf-local coordinates */
    fb_u32 drag_count;
    fb_u8  captured;     /* pointer capture active on this leaf */
    fb_u8  accent_idx;   /* 0 = cobalt, 1 = vermilion */
} stitch_nested_leaf_t;

typedef struct {
    fb_u32 w, h;
    stitch_nested_leaf_t leaves[2];
    fb_u32 focused_leaf;    /* 0 or 1 */
    fb_u32 captured_leaf;   /* 0, 1, or 0xFFFFFFFFU for none */
    fb_u32 fs_toggles;      /* incremented by parent on fullscreen enter/leave */
    fb_u8  is_fullscreen;
    fb_u8  dark;
    fb_u8  dirty;
    fb_u8  pixels[STITCH_PANE_PIX_CAP];
} stitch_nested_t;

void stitch_nested_init(stitch_nested_t *p, fb_u32 w, fb_u32 h, int dark);
void stitch_nested_resize(stitch_nested_t *p, fb_u32 new_w, fb_u32 new_h);
void stitch_nested_set_theme(stitch_nested_t *p, int dark);
void stitch_nested_set_fullscreen(stitch_nested_t *p, int fs);
int  stitch_nested_pointer(stitch_nested_t *p, fb_u32 lx, fb_u32 ly, fb_u32 buttons, fb_u32 kind);
int  stitch_nested_key(stitch_nested_t *p, fb_u32 code, fb_u32 state);
void stitch_nested_render(stitch_nested_t *p);

#endif /* STITCH_PANES_H */
