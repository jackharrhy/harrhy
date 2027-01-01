/* Zero-libc bridge for tools/theme/main.odin */
#include "fb_theme.h"

void fb_emit_init_bond(fb_theme_t *t) { fb_theme_init_bond(t); }
void fb_emit_init_graphite(fb_theme_t *t) { fb_theme_init_graphite(t); }
fb_u32 fb_emit_link_color(int dark) {
    /* FB-STD-008 hue 8 (240 deg cobalt), L step 3 (Bond) or 6 (Graphite), Standard */
    return fb_oklab_to_srgb8(fb_color_matrix(8U, dark ? 6U : 3U, FB_COLOR_GRADE_STANDARD), 255U);
}
