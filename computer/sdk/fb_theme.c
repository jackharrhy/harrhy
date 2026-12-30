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
