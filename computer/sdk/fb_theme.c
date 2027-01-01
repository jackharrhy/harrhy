/*
 * fb_theme.c - Strict ISO C89 FFI Entrypoints for FB-STD-008 Theme Slabs (RFD 0022)
 */
#include "fb_theme.h"

int fb_theme_preset_bytes(fb_u32 preset_id, fb_u8 *out, fb_u32 out_cap);
int fb_theme_validate_bytes(const fb_u8 *buf, fb_u32 len);

int fb_theme_preset_bytes(fb_u32 preset_id, fb_u8 *out, fb_u32 out_cap) {
    fb_theme_t t;
    if (preset_id == 0U) {
        fb_theme_init_bond(&t);
    } else if (preset_id == 1U) {
        fb_theme_init_graphite(&t);
    } else {
        return 0;
    }
    return fb_theme_encode(&t, out, out_cap);
}

int fb_theme_validate_bytes(const fb_u8 *buf, fb_u32 len) {
    fb_theme_t t;
    return fb_theme_decode(buf, len, &t);
}

void fb_ui_graphite(fb_theme_t *out) { fb_theme_init_graphite(out); }
int fb_ui_theme(const fb_u8 *src, fb_u32 n, fb_theme_t *out) {
    return fb_theme_decode(src, n, out);
}

void fb_ui_bond(fb_theme_t *theme) { fb_theme_init_bond(theme); }

/* Canonical FB-STD-008 Oklab/OKLCH color helpers for Odin carts. */
fb_u32 fb_ui_color_mix(fb_u32 a, fb_u32 b, float t) {
    fb_u8 aa = (fb_u8)((a >> 24) & 0xFFU);
    fb_u8 ba = (fb_u8)((b >> 24) & 0xFFU);
    float af = (float)aa + ((float)ba - (float)aa) * t;
    fb_u8 alpha = (af <= 0.0f) ? 0U : ((af >= 255.0f) ? 255U : (fb_u8)(af + 0.5f));
    return fb_oklab_to_srgb8(fb_oklab_mix(fb_srgb8_to_oklab(a), fb_srgb8_to_oklab(b), t), alpha);
}
fb_u32 fb_ui_color_matrix(fb_u32 hue, fb_u32 light, fb_u32 grade) {
    return fb_oklab_to_srgb8(fb_color_matrix(hue, light, grade), 255U);
}
fb_u32 fb_ui_color_neutral(fb_u32 step) {
    return fb_oklab_to_srgb8(fb_color_neutral(step), 255U);
}
fb_u32 fb_ui_color_warm(fb_u32 step) {
    return fb_oklab_to_srgb8(fb_color_warm(step), 255U);
}
