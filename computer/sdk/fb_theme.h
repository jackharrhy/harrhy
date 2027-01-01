/*
 * fb_theme.h - Strict ISO C89 Data-Driven Styling Contract (RFD 0022, FB-STD-008)
 *
 * Canonical 320-byte theme slab ("FBT1") shared by Stitch, Run, and userland
 * cartridges. All default colors are plucked strictly from sdk/fb_color.h
 * (FB-STD-008 Oklab/Display P3 matrix) with calm neutral chrome so content pops.
 *
 * Strict ISO C89 (-std=c89 -pedantic -Wall -Wextra -Werror), zero heap, zero libm.
 */
#ifndef FB_THEME_H
#define FB_THEME_H

#include "fb_bytes.h"
#include "fb_color.h"

#define FB_THEME_MAGIC             0x31544246U /* "FBT1" little-endian */
#define FB_THEME_VERSION           1U
#define FB_THEME_BYTES             320U

#define FB_THEME_FLAG_DARK         1U
#define FB_THEME_FLAG_SOLO_NO_HDR  2U
#define FB_THEME_FLAG_SHOW_BADGE   4U

#define FB_THEME_NAME_CAP          24U
#define FB_THEME_FONT_CAP          40U

typedef struct {
    fb_u32 flags;
    /* 24 packed RGBA8 tokens (R low byte, A high byte) */
    fb_u32 bg_desk;
    fb_u32 bg_dot;
    fb_u32 bg_bar;
    fb_u32 bg_surface;
    fb_u32 bg_win;
    fb_u32 bg_title_idle;
    fb_u32 bg_title_focus;
    fb_u32 bg_control;
    fb_u32 bg_control_hover;
    fb_u32 bg_control_active;
    fb_u32 border_idle;
    fb_u32 border_focus;
    fb_u32 border_subtle;
    fb_u32 ink_primary;
    fb_u32 ink_secondary;
    fb_u32 ink_muted;
    fb_u32 ink_on_accent;
    fb_u32 signal_accent;
    fb_u32 signal_ok;
    fb_u32 signal_warn;
    fb_u32 signal_fault;
    fb_u32 wire_copper;
    fb_u32 note_bg;
    fb_u32 scrim;
    /* Layout metrics (px) */
    fb_u16 bar_h;
    fb_u16 title_h;
    fb_u16 border_idle_px;
    fb_u16 border_focus_px;
    fb_u16 tile_gap;
    fb_u16 ui_font_px;
    fb_u16 mono_font_px;
    fb_u16 reserved_metric;
    /* NUL-padded ASCII metadata and VFS font paths */
    char   name[FB_THEME_NAME_CAP];
    char   font_ui_reg[FB_THEME_FONT_CAP];
    char   font_ui_bold[FB_THEME_FONT_CAP];
    char   font_mono_reg[FB_THEME_FONT_CAP];
    char   font_mono_bold[FB_THEME_FONT_CAP];
} fb_theme_t;

FB_C_LOCAL void fb_theme_copy_str(char *dst, fb_u32 cap, const char *src) {
    fb_u32 i = 0U;
    if (!dst || cap == 0U) return;
    if (src) {
        while (i + 1U < cap && src[i] != '\0') {
            dst[i] = src[i];
            ++i;
        }
    }
    while (i < cap) {
        dst[i++] = '\0';
    }
}

FB_C_LOCAL int fb_theme_valid_ascii(const char *s, fb_u32 cap) {
    fb_u32 i;
    int seen_nul = 0;
    for (i = 0U; i < cap; ++i) {
        unsigned char c = (unsigned char)s[i];
        if (c == 0U) {
            seen_nul = 1;
        } else if (seen_nul || c < 0x20U || c > 0x7EU) {
            return 0;
        }
    }
    return seen_nul && s[0] != '\0';
}

/* Built-in preset 1: Playground Graphite (default dark, calm neutral chrome). */
FB_C_LOCAL void fb_theme_init_graphite(fb_theme_t *t) {
    fb_oklab_t n15 = fb_color_neutral(1U);
    fb_oklab_t n22 = fb_color_neutral(2U);
    fb_oklab_t n30 = fb_color_neutral(3U);
    fb_oklab_t n38 = fb_color_neutral(4U);
    fb_oklab_t n56 = fb_color_neutral(6U);
    fb_oklab_t n74 = fb_color_neutral(8U);
    fb_oklab_t n89 = fb_color_neutral(10U);
    fb_oklab_t n94 = fb_color_neutral(11U);
    if (!t) return;
    fb_mem_zero(t, (fb_u32)sizeof(*t));
    t->flags             = FB_THEME_FLAG_DARK | FB_THEME_FLAG_SOLO_NO_HDR;
    t->bg_desk           = fb_oklab_to_srgb8(fb_oklab_mix(n15, n22, 0.28f), 255U);
    t->bg_dot            = fb_oklab_to_srgb8(n30, 255U);
    t->bg_bar            = fb_oklab_to_srgb8(n22, 255U);
    t->bg_surface        = fb_oklab_to_srgb8(fb_oklab_mix(n22, n30, 0.35f), 255U);
    t->bg_win            = fb_oklab_to_srgb8(n15, 255U);
    t->bg_title_idle     = fb_oklab_to_srgb8(n22, 255U);
    t->bg_title_focus    = fb_oklab_to_srgb8(fb_oklab_mix(n22, n30, 0.72f), 255U);
    t->bg_control        = fb_oklab_to_srgb8(fb_oklab_mix(n22, n30, 0.55f), 255U);
    t->bg_control_hover  = fb_oklab_to_srgb8(fb_oklab_mix(n30, n38, 0.45f), 255U);
    t->bg_control_active = fb_oklab_to_srgb8(n94, 255U);
    t->border_idle       = fb_oklab_to_srgb8(n30, 255U);
    t->border_focus      = fb_oklab_to_srgb8(n74, 255U);
    t->border_subtle     = fb_oklab_to_srgb8(fb_oklab_mix(n22, n30, 0.65f), 255U);
    t->ink_primary       = fb_oklab_to_srgb8(n94, 255U);
    t->ink_secondary     = fb_oklab_to_srgb8(n74, 255U);
    t->ink_muted         = fb_oklab_to_srgb8(n56, 255U);
    t->ink_on_accent     = fb_oklab_to_srgb8(n15, 255U);
    t->signal_accent     = fb_oklab_to_srgb8(fb_color_matrix(3U, 7U, FB_COLOR_GRADE_VIVID_P3), 255U);
    t->signal_ok         = fb_oklab_to_srgb8(fb_color_matrix(5U, 5U, FB_COLOR_GRADE_STANDARD), 255U);
    t->signal_warn       = fb_oklab_to_srgb8(fb_color_matrix(3U, 6U, FB_COLOR_GRADE_STANDARD), 255U);
    t->signal_fault      = fb_oklab_to_srgb8(fb_color_matrix(1U, 3U, FB_COLOR_GRADE_VIVID_P3), 255U);
    t->wire_copper       = fb_oklab_to_srgb8(fb_color_matrix(2U, 5U, FB_COLOR_GRADE_STANDARD), 255U);
    t->note_bg           = fb_oklab_to_srgb8(fb_oklab_mix(n22, fb_color_warm(3U), 0.35f), 255U);
    t->scrim             = fb_oklab_to_srgb8(fb_color_neutral(0U), 120U);
    t->bar_h             = 30U;
    t->title_h           = 24U;
    t->border_idle_px    = 1U;
    t->border_focus_px   = 2U;
    t->tile_gap          = 6U;
    t->ui_font_px        = 11U;
    t->mono_font_px      = 10U;
    t->reserved_metric   = 0U;
    (void)n89;
    fb_theme_copy_str(t->name, FB_THEME_NAME_CAP, "Playground Graphite");
    fb_theme_copy_str(t->font_ui_reg, FB_THEME_FONT_CAP, "/mnt/font/ui.fvec");
    fb_theme_copy_str(t->font_ui_bold, FB_THEME_FONT_CAP, "/mnt/font/bold.fvec");
    fb_theme_copy_str(t->font_mono_reg, FB_THEME_FONT_CAP, "/mnt/font/mono.fvec");
    fb_theme_copy_str(t->font_mono_bold, FB_THEME_FONT_CAP, "/mnt/font/mono-bold.fvec");
}

/* Built-in preset 0: Archival Bond (daylight warm paper, crisp graphite ink). */
FB_C_LOCAL void fb_theme_init_bond(fb_theme_t *t) {
    fb_oklab_t n15 = fb_color_neutral(1U);
    fb_oklab_t n22 = fb_color_neutral(2U);
    fb_oklab_t n47 = fb_color_neutral(5U);
    fb_oklab_t n56 = fb_color_neutral(6U);
    fb_oklab_t n82 = fb_color_neutral(9U);
    fb_oklab_t n89 = fb_color_neutral(10U);
    fb_oklab_t n94 = fb_color_neutral(11U);
    fb_oklab_t n97 = fb_color_neutral(12U);
    fb_oklab_t n100 = fb_color_neutral(13U);
    fb_oklab_t w94 = fb_color_warm(11U);
    fb_oklab_t w97 = fb_color_warm(12U);
    fb_oklab_t desk = fb_oklab_mix(n94, w94, 0.25f);
    fb_oklab_t note = fb_oklab_mix(n97, w97, 0.25f);
    if (!t) return;
    fb_mem_zero(t, (fb_u32)sizeof(*t));
    t->flags             = FB_THEME_FLAG_SOLO_NO_HDR;
    t->bg_desk           = fb_oklab_to_srgb8(desk, 255U);
    t->bg_dot            = fb_oklab_to_srgb8(n82, 255U);
    t->bg_bar            = fb_oklab_to_srgb8(n97, 255U);
    t->bg_surface        = fb_oklab_to_srgb8(n100, 255U);
    t->bg_win            = fb_oklab_to_srgb8(n100, 255U);
    t->bg_title_idle     = fb_oklab_to_srgb8(desk, 255U);
    t->bg_title_focus    = fb_oklab_to_srgb8(n97, 255U);
    t->bg_control        = fb_oklab_to_srgb8(desk, 255U);
    t->bg_control_hover  = fb_oklab_to_srgb8(n89, 255U);
    t->bg_control_active = fb_oklab_to_srgb8(n22, 255U);
    t->border_idle       = fb_oklab_to_srgb8(n82, 255U);
    t->border_focus      = fb_oklab_to_srgb8(n22, 255U);
    t->border_subtle     = fb_oklab_to_srgb8(n89, 255U);
    t->ink_primary       = fb_oklab_to_srgb8(n15, 255U);
    t->ink_secondary     = fb_oklab_to_srgb8(n47, 255U);
    t->ink_muted         = fb_oklab_to_srgb8(n56, 255U);
    t->ink_on_accent     = fb_oklab_to_srgb8(n97, 255U);
    t->signal_accent     = fb_oklab_to_srgb8(fb_color_matrix(1U, 3U, FB_COLOR_GRADE_STANDARD), 255U);
    t->signal_ok         = fb_oklab_to_srgb8(fb_color_matrix(5U, 3U, FB_COLOR_GRADE_STANDARD), 255U);
    t->signal_warn       = fb_oklab_to_srgb8(fb_color_matrix(2U, 4U, FB_COLOR_GRADE_STANDARD), 255U);
    t->signal_fault      = fb_oklab_to_srgb8(fb_color_matrix(1U, 3U, FB_COLOR_GRADE_VIVID_P3), 255U);
    t->wire_copper       = fb_oklab_to_srgb8(fb_color_matrix(1U, 3U, FB_COLOR_GRADE_STANDARD), 255U);
    t->note_bg           = fb_oklab_to_srgb8(note, 255U);
    t->scrim             = fb_oklab_to_srgb8(n15, 56U);
    t->bar_h             = 30U;
    t->title_h           = 24U;
    t->border_idle_px    = 1U;
    t->border_focus_px   = 2U;
    t->tile_gap          = 6U;
    t->ui_font_px        = 11U;
    t->mono_font_px      = 10U;
    t->reserved_metric   = 0U;
    fb_theme_copy_str(t->name, FB_THEME_NAME_CAP, "Archival Bond");
    fb_theme_copy_str(t->font_ui_reg, FB_THEME_FONT_CAP, "/mnt/font/ui.fvec");
    fb_theme_copy_str(t->font_ui_bold, FB_THEME_FONT_CAP, "/mnt/font/bold.fvec");
    fb_theme_copy_str(t->font_mono_reg, FB_THEME_FONT_CAP, "/mnt/font/mono.fvec");
    fb_theme_copy_str(t->font_mono_bold, FB_THEME_FONT_CAP, "/mnt/font/mono-bold.fvec");
}

FB_C_LOCAL int fb_theme_validate(const fb_theme_t *t) {
    if (!t) return 0;
    if ((t->flags & ~7U) != 0U) return 0;
    if (t->bar_h < 24U || t->bar_h > 44U) return 0;
    if (t->title_h < 18U || t->title_h > 36U) return 0;
    if (t->border_idle_px < 1U || t->border_idle_px > 4U) return 0;
    if (t->border_focus_px < 1U || t->border_focus_px > 4U) return 0;
    if (t->tile_gap > 20U) return 0;
    if (t->ui_font_px < 9U || t->ui_font_px > 18U) return 0;
    if (t->mono_font_px < 8U || t->mono_font_px > 16U) return 0;
    if (t->reserved_metric != 0U) return 0;
    if (!fb_theme_valid_ascii(t->name, FB_THEME_NAME_CAP)) return 0;
    if (!fb_theme_valid_ascii(t->font_ui_reg, FB_THEME_FONT_CAP)) return 0;
    if (!fb_theme_valid_ascii(t->font_ui_bold, FB_THEME_FONT_CAP)) return 0;
    if (!fb_theme_valid_ascii(t->font_mono_reg, FB_THEME_FONT_CAP)) return 0;
    if (!fb_theme_valid_ascii(t->font_mono_bold, FB_THEME_FONT_CAP)) return 0;
    return 1;
}

FB_C_LOCAL int fb_theme_encode(const fb_theme_t *t, fb_u8 *out, fb_u32 out_cap) {
    fb_u32 colors[24];
    fb_u32 i;
    if (!t || !out || out_cap < FB_THEME_BYTES) return 0;
    if (!fb_theme_validate(t)) return 0;
    fb_mem_zero(out, FB_THEME_BYTES);
    fb_wr_u32(out + 0U, FB_THEME_MAGIC);
    fb_wr_u32(out + 4U, FB_THEME_VERSION);
    fb_wr_u32(out + 8U, t->flags);
    fb_wr_u32(out + 12U, 0U);
    colors[0]  = t->bg_desk;
    colors[1]  = t->bg_dot;
    colors[2]  = t->bg_bar;
    colors[3]  = t->bg_surface;
    colors[4]  = t->bg_win;
    colors[5]  = t->bg_title_idle;
    colors[6]  = t->bg_title_focus;
    colors[7]  = t->bg_control;
    colors[8]  = t->bg_control_hover;
    colors[9]  = t->bg_control_active;
    colors[10] = t->border_idle;
    colors[11] = t->border_focus;
    colors[12] = t->border_subtle;
    colors[13] = t->ink_primary;
    colors[14] = t->ink_secondary;
    colors[15] = t->ink_muted;
    colors[16] = t->ink_on_accent;
    colors[17] = t->signal_accent;
    colors[18] = t->signal_ok;
    colors[19] = t->signal_warn;
    colors[20] = t->signal_fault;
    colors[21] = t->wire_copper;
    colors[22] = t->note_bg;
    colors[23] = t->scrim;
    for (i = 0U; i < 24U; ++i) {
        fb_wr_u32(out + 16U + i * 4U, colors[i]);
    }
    fb_wr_u16(out + 112U, t->bar_h);
    fb_wr_u16(out + 114U, t->title_h);
    fb_wr_u16(out + 116U, t->border_idle_px);
    fb_wr_u16(out + 118U, t->border_focus_px);
    fb_wr_u16(out + 120U, t->tile_gap);
    fb_wr_u16(out + 122U, t->ui_font_px);
    fb_wr_u16(out + 124U, t->mono_font_px);
    fb_wr_u16(out + 126U, 0U);
    fb_mem_copy(out + 128U, t->name, FB_THEME_NAME_CAP);
    fb_mem_copy(out + 152U, t->font_ui_reg, FB_THEME_FONT_CAP);
    fb_mem_copy(out + 192U, t->font_ui_bold, FB_THEME_FONT_CAP);
    fb_mem_copy(out + 232U, t->font_mono_reg, FB_THEME_FONT_CAP);
    fb_mem_copy(out + 272U, t->font_mono_bold, FB_THEME_FONT_CAP);
    return 1;
}

FB_C_LOCAL int fb_theme_decode(const fb_u8 *buf, fb_u32 len, fb_theme_t *out) {
    fb_theme_t tmp;
    fb_u32 colors[24];
    fb_u32 i;
    if (!buf || !out || len != FB_THEME_BYTES) return 0;
    if (fb_rd_u32(buf + 0U) != FB_THEME_MAGIC) return 0;
    if (fb_rd_u32(buf + 4U) != FB_THEME_VERSION) return 0;
    if (fb_rd_u32(buf + 12U) != 0U) return 0;
    for (i = 312U; i < FB_THEME_BYTES; ++i) {
        if (buf[i] != 0U) return 0;
    }
    fb_mem_zero(&tmp, (fb_u32)sizeof(tmp));
    tmp.flags = fb_rd_u32(buf + 8U);
    for (i = 0U; i < 24U; ++i) {
        colors[i] = fb_rd_u32(buf + 16U + i * 4U);
    }
    tmp.bg_desk           = colors[0];
    tmp.bg_dot            = colors[1];
    tmp.bg_bar            = colors[2];
    tmp.bg_surface        = colors[3];
    tmp.bg_win            = colors[4];
    tmp.bg_title_idle     = colors[5];
    tmp.bg_title_focus    = colors[6];
    tmp.bg_control        = colors[7];
    tmp.bg_control_hover  = colors[8];
    tmp.bg_control_active = colors[9];
    tmp.border_idle       = colors[10];
    tmp.border_focus      = colors[11];
    tmp.border_subtle     = colors[12];
    tmp.ink_primary       = colors[13];
    tmp.ink_secondary     = colors[14];
    tmp.ink_muted         = colors[15];
    tmp.ink_on_accent     = colors[16];
    tmp.signal_accent     = colors[17];
    tmp.signal_ok         = colors[18];
    tmp.signal_warn       = colors[19];
    tmp.signal_fault      = colors[20];
    tmp.wire_copper       = colors[21];
    tmp.note_bg           = colors[22];
    tmp.scrim             = colors[23];
    tmp.bar_h             = fb_rd_u16(buf + 112U);
    tmp.title_h           = fb_rd_u16(buf + 114U);
    tmp.border_idle_px    = fb_rd_u16(buf + 116U);
    tmp.border_focus_px   = fb_rd_u16(buf + 118U);
    tmp.tile_gap          = fb_rd_u16(buf + 120U);
    tmp.ui_font_px        = fb_rd_u16(buf + 122U);
    tmp.mono_font_px      = fb_rd_u16(buf + 124U);
    tmp.reserved_metric   = fb_rd_u16(buf + 126U);
    fb_mem_copy(tmp.name, buf + 128U, FB_THEME_NAME_CAP);
    fb_mem_copy(tmp.font_ui_reg, buf + 152U, FB_THEME_FONT_CAP);
    fb_mem_copy(tmp.font_ui_bold, buf + 192U, FB_THEME_FONT_CAP);
    fb_mem_copy(tmp.font_mono_reg, buf + 232U, FB_THEME_FONT_CAP);
    fb_mem_copy(tmp.font_mono_bold, buf + 272U, FB_THEME_FONT_CAP);
    if (!fb_theme_validate(&tmp)) return 0;
    *out = tmp;
    return 1;
}

#endif /* FB_THEME_H */
