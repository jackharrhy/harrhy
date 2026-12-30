#ifndef FB_RIPPLE_H
#define FB_RIPPLE_H
#include "fe_posix.h"
/* 1. Interactive 4-Bit Ripple-Carry Adder Pane */
typedef struct {
    fb_u32 w, h;
    fb_u8  a_bits;      /* 4-bit operand A (0..15) */
    fb_u8  b_bits;      /* 4-bit operand B (0..15) */
    fb_u8  cin;         /* carry-in (0 or 1) */
    fb_u8  cut_c2;      /* 1 = copper carry trace C2->C3 severed! */
    fb_u8  sum_bits;    /* computed 4-bit sum */
    fb_u8  cout;        /* computed carry-out */
    fb_u8  dark;
    fb_u8  dirty;       /* 1 = needs full raster + UPLOAD_RECT */
    fb_u8  pixels[320U * 200U * 4U];
} stitch_adder_t;

void stitch_adder_init(stitch_adder_t *p, int dark);
void stitch_adder_set_theme(stitch_adder_t *p, int dark);
int  stitch_adder_pointer(stitch_adder_t *p, fb_u32 lx, fb_u32 ly, fb_u32 buttons, fb_u32 kind);
void stitch_adder_render(stitch_adder_t *p);

#endif
