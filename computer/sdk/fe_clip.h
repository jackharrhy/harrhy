/* Immediate clip-space encoder. Call finish before another ring producer.
 * Resource IDs belong to the caller. All uploads precede drawing on the device,
 * so distinct versions used within the same frame need distinct IDs. */
#ifndef FE_CLIP_H
#define FE_CLIP_H
#include "fe_posix.h"

/* A fixed logical view uses the same transform for drawing and picking. */
typedef struct {
    float scale, left, top, x, y;
} fe_clip_fit_t;

FB_C_LOCAL fe_clip_fit_t fe_clip_fit(float w, float h, float pane_w, float pane_h) {
    fe_clip_fit_t f;
    float sx = pane_w / w, sy = pane_h / h;
    f.scale = sx < sy ? sx : sy;
    f.left = (pane_w - w * f.scale) * 0.5f;
    f.top = (pane_h - h * f.scale) * 0.5f;
    f.x = w * f.scale / pane_w;
    f.y = h * f.scale / pane_h;
    return f;
}

typedef struct {
    float x, y, z, w, u, v, s, t;
    fb_u32 rgba;
} fe_clip_vertex_t;

typedef struct {
    fe_cmd_ring_t *ring;
    fb_u8 *tail;
    fb_u32 start, room, count, texture, second, flags;
} fe_clip_t;

FB_C_LOCAL void fe_clip_begin(fe_clip_t *c, fe_cmd_ring_t *ring) {
    c->ring = ring;
    c->start = ring->write_pos;
    c->count = 0;
}

FB_C_LOCAL int fe_clip_finish(fe_clip_t *c) {
    fb_u32 n = c->count;
    if (!n) return !c->ring->overflow;
    c->count = 0;
    fb_wr_u32(c->tail, c->texture);
    fb_wr_u32(c->tail + 4, c->flags | FE_TRI_CLIP);
    fb_wr_u32(c->tail + 8, n);
    fb_wr_u32(c->tail + 12, c->second);
    return fe_cmd_ring_push(c->ring, FE_CMD_DRAW_DYNAMIC_TRIS, 0, c->tail, 16 + n * 36) == FE_OK;
}

/* Change destination. A completed image can be sampled in the next pass.
 * LOAD requires existing contents. Only CLEAR may allocate a new image. */
FB_C_LOCAL int fe_clip_target(fe_clip_t *c, fb_u32 id, fb_u32 w, fb_u32 h,
                              fb_u32 load, fb_u32 clear) {
    fb_u8 data[20];
    fb_u32 room, count;
    if ((id ? (!w || !h) : (w || h)) || w > FE_MAX_TEXTURE_EDGE || h > FE_MAX_TEXTURE_EDGE ||
        load > FE_TARGET_LOAD || (load && clear)) return 0;
    if (!fe_clip_finish(c) || !fe_cmd_ring_tail(c->ring, &room, &count) ||
        room < sizeof(data)) return 0;
    fb_wr_u32(data, id);
    fb_wr_u32(data+4, w);
    fb_wr_u32(data+8, h);
    fb_wr_u32(data+12, load);
    fb_wr_u32(data+16, clear);
    return fe_cmd_ring_push(c->ring, FE_CMD_GPU_TARGET, 0, data, sizeof(data)) == FE_OK;
}

FB_C_LOCAL int fe_clip_attachment(fe_clip_t *c, fb_u32 id, fb_u32 w, fb_u32 h,
                                  fb_u32 format, fb_u32 samples, fb_u32 load, const float *clear) {
    return fe_clip_finish(c) &&
        fe_cmd_gpu_target(c->ring,id,w,h,format,samples,load,clear) == FE_OK;
}

/* For producers that already hold 36-byte little-endian vertices. */
FB_C_LOCAL int fe_clip_packed(fe_clip_t *c, fb_u32 texture, fb_u32 second, fb_u32 flags,
                              const fb_u8 *vertices, fb_u32 n) {
    fb_u32 ignored;
    if (!vertices || !n || n % 3 || n > FE_MAX_DYNAMIC_TRIS_BYTES / 36) return 0;
    if (!fe_clip_finish(c)) return 0;
    c->tail = fe_cmd_ring_tail(c->ring, &c->room, &ignored);
    if (!c->tail || 16 + n * 36 > c->room) return 0;
    c->texture = texture;
    c->second = second;
    c->flags = flags;
    c->count = n;
    fb_mem_copy(c->tail + 16, vertices, n * 36);
    return fe_clip_finish(c);
}

FB_C_LOCAL int fe_clip_image(fe_clip_t *c, fb_u32 id, fb_u32 width, fb_u32 height,
                             fb_u32 row, fb_u32 rows, const fb_u8 *rgba) {
    fb_u32 room, count, bytes;
    fb_u8 *dst;
    if (!id || !width || width > FE_MAX_TEXTURE_EDGE || !height ||
        height > FE_MAX_TEXTURE_EDGE || !rgba || !rows || row >= height ||
        rows > height - row || rows > FE_MAX_TEX_UPLOAD_BYTES / (width * 4)) return 0;
    if (!fe_clip_finish(c)) return 0;
    bytes = width * rows * 4;
    dst = fe_cmd_ring_tail(c->ring, &room, &count);
    if (!dst || room < bytes + 16) return 0;
    fb_wr_u32(dst, id);
    fb_wr_u32(dst + 4, width);
    fb_wr_u32(dst + 8, rows);
    fb_wr_u32(dst + 12, (height << 16) | row);
    fb_mem_copy(dst + 16, rgba, bytes);
    return fe_cmd_ring_push(c->ring, FE_CMD_TEX_UPLOAD_RGBA8, 0, dst, 16 + bytes) == FE_OK;
}

/* Stream a stable revision over as many submissions as it needs. The caller
 * holds the row cursor. Return 1 when drawable, 0 for more time, -1 on error. */
FB_C_LOCAL int fe_clip_stream_image(fe_clip_t *c, fb_u32 id, fb_u32 w, fb_u32 h,
                                    fb_u32 *next, const fb_u8 *pixels) {
    fb_u32 room, count, rows, stride;
    if (!id || !w || w > FE_MAX_TEXTURE_EDGE || !h || h > FE_MAX_TEXTURE_EDGE ||
        !pixels || !next || *next > h) return -1;
    if (*next == h) return 1;
    if (!fe_clip_finish(c)) return -1;
    stride = w * 4;
    while (*next < h) {
        if (!fe_cmd_ring_tail(c->ring, &room, &count) || room < 16 + stride) return 0;
        rows = (room - 16) / stride;
        if (rows > FE_MAX_TEX_UPLOAD_BYTES / stride) rows = FE_MAX_TEX_UPLOAD_BYTES / stride;
        if (rows > h - *next) rows = h - *next;
        if (!fe_clip_image(c, id, w, h, *next, rows, pixels + stride * *next)) return -1;
        *next += rows;
    }
    return 1;
}

/* On a cold frame, commit completed uploads but keep the previous picture.
 * Only visit complete records written by this encoder. Moving forward toward
 * the start of the buffer is safe even when two ranges overlap. */
FB_C_LOCAL void fe_clip_defer_draws(fe_clip_t *c) {
    fe_cmd_ring_t *r = c->ring;
    fb_u32 src = c->start, dst = src, n;
    c->count = 0;
    while (src < r->write_pos) {
        n = (fb_rd_u32(r->buf + src + 4) + FE_CMD_HEADER_BYTES + 15U) & ~15U;
        if (fb_rd_u16(r->buf + src) == FE_CMD_DRAW_DYNAMIC_TRIS ||
            fb_rd_u16(r->buf + src) == FE_CMD_GPU_TARGET) {
            --r->count;
        } else {
            if (src != dst) fb_mem_copy(r->buf + dst, r->buf + src, n);
            dst += n;
        }
        src += n;
    }
    r->write_pos = dst;
}

FB_C_LOCAL int fe_clip_release(fe_clip_t *c, fb_u32 id) {
    fb_u8 data[16];
    fb_u32 room, count;
    if (!id || !fe_clip_finish(c) || !fe_cmd_ring_tail(c->ring, &room, &count) ||
        room < sizeof(data)) return 0;
    fb_mem_zero(data, 16);
    fb_wr_u32(data, id);
    fb_wr_u32(data + 12, FE_TEX_RELEASE);
    return fe_cmd_ring_push(c->ring, FE_CMD_TEX_UPLOAD_RGBA8, 0, data, 16) == FE_OK;
}

FB_C_LOCAL void fe_clip_write(fb_u8 *p, const fe_clip_vertex_t *v) {
    fb_wr_f32(p, v->x);
    fb_wr_f32(p+4, v->y);
    fb_wr_f32(p+8, v->z);
    fb_wr_f32(p+12, v->w);
    fb_wr_f32(p+16, v->u);
    fb_wr_f32(p+20, v->v);
    fb_wr_f32(p+24, v->s);
    fb_wr_f32(p+28, v->t);
    fb_wr_u32(p+32, v->rgba);
}

/* Only consecutive compatible draws may merge. Never reorder transparency. */
FB_C_LOCAL int fe_clip_triangle(fe_clip_t *c, fb_u32 texture, fb_u32 second, fb_u32 flags,
                                const fe_clip_vertex_t *a, const fe_clip_vertex_t *b,
                                const fe_clip_vertex_t *d) {
    fb_u32 ignored;
    fb_u8 *p;
    if (c->count && (c->texture != texture || c->second != second || c->flags != flags ||
        (c->count + 3) * 36 > FE_MAX_DYNAMIC_TRIS_BYTES)) {
        if (!fe_clip_finish(c)) return 0;
    }
    if (!c->count) {
        c->tail = fe_cmd_ring_tail(c->ring, &c->room, &ignored);
        if (!c->tail) return 0;
        c->texture = texture;
        c->second = second;
        c->flags = flags;
    }
    if (16 + (c->count + 3) * 36 > c->room) return 0;
    p = c->tail + 16 + 36 * c->count;
    fe_clip_write(p, a);
    fe_clip_write(p+36, b);
    fe_clip_write(p+72, d);
    c->count += 3;
    return 1;
}

/* Mask overscan after drawing. Sprites may cross a logical edge. */
FB_C_LOCAL int fe_clip_bar(fe_clip_t *c, float l, float t, float r, float b) {
    fe_clip_vertex_t a = {0, 0, 0, 1, 0, 0, 0, 0, 0xff000000U};
    fe_clip_vertex_t p = a, q = a, d = a;
    a.x = d.x = l;
    p.x = q.x = r;
    a.y = p.y = t;
    q.y = d.y = b;
    return fe_clip_triangle(c, 0, 0, 0, &a, &p, &q) &&
           fe_clip_triangle(c, 0, 0, 0, &a, &q, &d);
}

FB_C_LOCAL int fe_clip_matte(fe_clip_t *c, float x, float y) {
    if (x < 0.999999f)
        return fe_clip_bar(c, -1, 1, -x, -1) && fe_clip_bar(c, x, 1, 1, -1);
    if (y < 0.999999f)
        return fe_clip_bar(c, -1, 1, 1, y) && fe_clip_bar(c, -1, -y, 1, -1);
    return 1;
}
#endif
