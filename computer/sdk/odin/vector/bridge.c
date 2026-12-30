/* Keep native arena, builder layouts inside the C codec. */
#include "fe_posix.h"
#include "fb_theme.h"
#include "fb_vec.h"

fb_vec_builder_t *fb_ui_begin(void *work, fb_u32 bytes, fb_u32 w, fb_u32 h,
                             fb_u32 paper, fb_u32 curves, fb_u32 shapes,
                             fb_u32 instances, fb_u32 clips) {
    fb_arena_t arena;
    fb_vec_builder_t *b;
    if (!work || !w || !h || w > 0xffffffffU/10 || h > 0xffffffffU/10) return 0;
    if (instances > bytes / sizeof(fb_vec_instance_t)) return 0;
    fb_arena_init(&arena, work, bytes);
    b = (fb_vec_builder_t *)fb_arena_alloc_aligned(&arena, sizeof(*b), 8);
    if (!b || !fb_vec_begin_caps(b, &arena, w*10, h*10, FB_PLOT_MED_DISPLAY_UI,
                                (fb_u8)paper, curves, shapes, instances, clips, 0))
        return 0;
    /* The caller can give all remaining scratch to glyphs and primitives. */
    if (!instances) {
        fb_u32 stride = (fb_u32)sizeof(fb_vec_instance_t);
        fb_u32 space = arena.cap - arena.used;
        fb_u32 pad = (8U - (arena.used & 7U)) & 7U;
        if (space < pad + stride) return 0;
        b->instance_cap = (space - pad) / stride;
        b->instances = (fb_vec_instance_t *)fb_arena_alloc_aligned(&arena, b->instance_cap * stride, 8);
        if (!b->instances) return 0;
    }
    return fb_vec_unit_rect(b) == 0 && !b->overflow ? b : 0;
}

fb_i32 fb_ui_submit(fe_cmd_ring_t *ring, const fb_vec_builder_t *b, fb_u32 slot,
                    fb_u32 flags, fb_u32 features, fb_u8 *out, fb_u32 cap,
                    const fb_vec_view_t *views, fb_u32 count) {
    fb_u32 n;
    if (!b || b->overflow) return FE_ERR_OVERFLOW;
    if (!fb_vec_finish(b, out, cap, &n)) return FE_ERR_INVALID;
    if (!(features & FE_FEATURE_VECTOR_SLAB)) {
        fb_u8 *pixels;
        fb_u32 w = b->w_mm_x10 / 10, h = b->h_mm_x10 / 10;
        fb_i32 status;
        fb_u8 *packet;
        if (slot || !(flags & 1)) return FE_ERR_UNSUPPORTED;
        if (!ring || ring->overflow || ring->write_pos > ring->cap) return FE_ERR_OVERFLOW;
        /* Rasterize straight into the next ring record, after any intents. */
        packet = ring->buf + ring->write_pos;
        status = fe_frame_rgba8(packet, ring->cap - ring->write_pos, 1, w, h, &pixels);
        if (status < 0) return status;
        if (!fb_vec_to_rgba_layers(out, n, (fb_u8)(flags >> 1), pixels, w, h, views, count))
            return FE_ERR_INVALID;
        return fe_cmd_ring_push(ring, FE_CMD_TEX_UPLOAD_RGBA8, 0, packet + 8, fb_rd_u32(packet + 4));
    }
    /* Keep static uploads valid when the next frame needs a fresh ring. */
    {
        fb_u32 room, count_written;
        if (!fe_cmd_ring_tail(ring, &room, &count_written) || room < 20U || n > room - 20U)
            return FE_ERR_OVERFLOW;
    }
    return fe_cmd_push_vector_slab(ring, slot, FE_VEC_ACT_DRAW_FRAME,
                                   b->instance_count, flags, out, n);
}

fb_u32 fb_ui_clip(const fb_vec_builder_t *b) { return b->active_clip_id; }
fb_u32 fb_ui_space(const fb_vec_builder_t *b) { return b->instance_cap - b->instance_count; }
fb_u32 fb_ui_clip_space(const fb_vec_builder_t *b) { return b->clip_cap - b->clip_count; }
int fb_ui_overflowed(const fb_vec_builder_t *b) { return b->overflow; }

void fb_ui_stroke(fb_vec_builder_t *b, float x, float y, float height,
                  const char *text, fb_u32 n, fb_u32 color) {
    fb_u32 i = b->instance_count;
    fb_vec_stroke_text(b, x, y, height, FB_PLOT_PEN_INK, text, n);
    for (; i < b->instance_count; ++i) b->instances[i].color_rgba8 = color;
}

void fb_ui_graphite(fb_theme_t *out) { fb_theme_init_graphite(out); }
int fb_ui_theme(const fb_u8 *src, fb_u32 n, fb_theme_t *out) {
    return fb_theme_decode(src, n, out);
}

#include "board/fb_bios_font.h"

void fb_ui_bond(fb_theme_t *theme) { fb_theme_init_bond(theme); }

const fb_u8 *fb_ui_spleen_small(void) { return fb_spleen_5x8; }
const fb_u8 *fb_ui_spleen_regular(void) { return fb_spleen_8x16; }
