/*
 * fb_color.h - Strict ISO C89 Oklab / OKLCH Color Science & Perceptual Matrix Library
 *
 * Implements FB-STD-008 (Draft 0, L4-COLOR):
 *   - Pure colorimetric substrate: ZERO UI design tokens, ZERO malloc, ZERO host libm.
 *   - Compiles cleanly on native host (ASan/UBSan), freestanding wasm32, and BIOS firmware.
 *   - Exact Bjorn Ottosson Oklab <-> OKLCH <-> Linear sRGB / Linear Display P3 <-> 8-bit OETF.
 *   - Exact chroma-preserving gamut projection (fb_oklab_clip_srgb, fb_oklab_clip_p3).
 *   - Systematic perceptual matrix:
 *       - Neutral ladder N (C = 0, 14 calibrated L steps: N00..N100)
 *       - Warm neutral ladder W (h = 90 deg, C = 0.009, 14 steps: W00..W100)
 *       - Chromatic matrix H{000..330} (12 hues x 30 deg) x 9 L steps x 3 chroma grades (M, S, V)
 *         where grade M and S are guaranteed in-gamut sRGB and grade V reaches Display P3.
 */
#ifndef FB_COLOR_H
#define FB_COLOR_H

#include "fb_bytes.h"

#define FB_COLOR_NEUTRAL_COUNT  14U
#define FB_COLOR_HUE_COUNT      12U
#define FB_COLOR_L_COUNT        9U
#define FB_COLOR_CHROMA_COUNT   3U

#define FB_COLOR_GRADE_MUTED    0U /* M: calm structural tint (<= 42% sRGB, cap 0.055) */
#define FB_COLOR_GRADE_STANDARD 1U /* S: pigment-honest standard (<= 88% sRGB, cap 0.180) */
#define FB_COLOR_GRADE_VIVID_P3 2U /* V: wide-gamut Display P3 signal (96% P3 max) */

typedef struct {
    float L;
    float a;
    float b;
} fb_oklab_t;

typedef struct {
    float L;
    float C;
    float h_deg;
} fb_oklch_t;

typedef struct {
    float r;
    float g;
    float b;
} fb_rgb_f32_t;

/* Zero-libm scalar math helpers (exact to <= 1 ULP for cbrt, <= 2e-6 for sRGB OETF). */
float fb_color_cbrtf(float x);
float fb_color_srgb_encode(float lin);
float fb_color_srgb_decode(float s);

/* Oklab <-> OKLCH conversions. */
fb_oklab_t fb_oklch_to_oklab(fb_oklch_t lch);
fb_oklch_t fb_oklab_to_oklch(fb_oklab_t lab);

/* Oklab <-> Linear sRGB and Linear Display P3 (D65 white point). */
fb_rgb_f32_t fb_oklab_to_linear_srgb(fb_oklab_t lab);
fb_oklab_t   fb_linear_srgb_to_oklab(fb_rgb_f32_t rgb);
fb_rgb_f32_t fb_oklab_to_linear_p3(fb_oklab_t lab);
fb_oklab_t   fb_linear_p3_to_oklab(fb_rgb_f32_t rgb);
fb_rgb_f32_t fb_linear_srgb_to_linear_p3(fb_rgb_f32_t srgb);
fb_rgb_f32_t fb_linear_p3_to_linear_srgb(fb_rgb_f32_t p3);

/* Gamut checks and chroma-preserving L/h gamut projection (16-step monotonic binary search). */
int        fb_oklab_in_srgb(fb_oklab_t lab);
int        fb_oklab_in_p3(fb_oklab_t lab);
float      fb_oklab_max_chroma_srgb(float L, float h_deg);
float      fb_oklab_max_chroma_p3(float L, float h_deg);
fb_oklab_t fb_oklab_clip_srgb(fb_oklab_t lab);
fb_oklab_t fb_oklab_clip_p3(fb_oklab_t lab);

/* Packed RGBA8 (R in low byte, A in high byte; matches FGS1 / FB-CRT convention). */
fb_u32     fb_oklab_to_srgb8(fb_oklab_t lab, fb_u8 alpha);
fb_u32     fb_oklab_to_p3_8(fb_oklab_t lab, fb_u8 alpha);
fb_oklab_t fb_srgb8_to_oklab(fb_u32 rgba8);
fb_oklab_t fb_p3_8_to_oklab(fb_u32 rgba8);

/* Perceptual mixing, contrast metrics, and palette quantization. */
fb_oklab_t fb_oklab_mix(fb_oklab_t a, fb_oklab_t b, float t);
float      fb_oklab_delta_l(fb_oklab_t a, fb_oklab_t b);
float      fb_oklab_delta_e(fb_oklab_t a, fb_oklab_t b);
fb_u32     fb_oklab_nearest(fb_oklab_t target, const fb_oklab_t *palette, fb_u32 count);

/* Systematic FB-STD-008 perceptual matrix coordinates (zero invented names). */
float      fb_color_neutral_l(fb_u32 step_idx);
fb_u32     fb_color_neutral_code(fb_u32 step_idx);
fb_oklab_t fb_color_neutral(fb_u32 step_idx);
fb_oklab_t fb_color_warm(fb_u32 step_idx);
float      fb_color_hue_deg(fb_u32 hue_idx);
float      fb_color_matrix_l(fb_u32 l_idx);
fb_u32     fb_color_matrix_l_code(fb_u32 l_idx);
fb_oklch_t fb_color_matrix_oklch(fb_u32 hue_idx, fb_u32 l_idx, fb_u32 grade);
fb_oklab_t fb_color_matrix(fb_u32 hue_idx, fb_u32 l_idx, fb_u32 grade);

#endif /* FB_COLOR_H */
