#include "fe_posix.h"

#if !defined(__clang__)
#if defined(__UINTPTR_TYPE__)
__extension__ typedef __UINTPTR_TYPE__ fe_uptr_t;
#elif defined(_WIN64)
typedef unsigned __int64 fe_uptr_t;
#else
typedef unsigned long fe_uptr_t;
#endif
typedef char fe_assert_uptr[(sizeof(fe_uptr_t) == sizeof(void *)) ? 1 : -1];
#endif

static void write_floats(fb_u8 *p, const float *f, fb_u32 count) {
    fb_u32 i;
    for (i = 0; i < count; ++i) fb_wr_f32(p+4*i, f[i]);
}

static int read_floats(const fb_u8 *p, float *f, fb_u32 count) {
    fb_u32 i;
    for (i = 0; i < count; ++i) {
        if ((fb_rd_u32(p+4*i) & 0x7f800000U) == 0x7f800000U) return 0;
        f[i] = fb_rd_f32(p+4*i);
    }
    return 1;
}

/* One local command frame. Zero high clock, events, peer, interpolation and subtick. */
fb_i32 fe_tick_encode(fb_u8 *p, fb_u32 n, const fe_tick_in_t *t) {
    fe_tick_in_t check;
    if (!p || !t || n < FE_TICK_BYTES) return FE_ERR_INVALID;
    fb_mem_zero(p, FE_TICK_BYTES);
    fb_wr_u32(p, t->tick);
    fb_wr_u32(p+4, t->time_units_300);
    fb_wr_u32(p+12, t->dt_units_300);
    fb_wr_u32(p+16, 1);
    fb_wr_u32(p+28, t->tick);
    fb_wr_u32(p+40, t->buttons);
    fb_wr_u32(p+44, t->buttons_pressed);
    fb_wr_u32(p+48, t->buttons_released);
    fb_wr_u32(p+52, t->key_mods);
    fb_wr_f32(p+56, t->move_forward);
    fb_wr_f32(p+60, t->move_right);
    fb_wr_f32(p+64, t->look_yaw);
    fb_wr_f32(p+68, t->look_pitch);
    return fe_tick_decode(p, FE_TICK_BYTES, &check);
}

fb_i32 fe_tick_decode(const fb_u8 *p, fb_u32 n, fe_tick_in_t *t) {
    float axes[4];
    if (!p || !t || n != FE_TICK_BYTES || fb_rd_u32(p+8) || fb_rd_u32(p+16) != 1U ||
        fb_rd_u32(p+20) || fb_rd_u32(p+24) || fb_rd_u32(p+28) != fb_rd_u32(p) ||
        fb_rd_u32(p+32) || fb_rd_u32(p+36) || !read_floats(p+56, axes, 4) ||
        !fb_rd_u32(p+12) || fb_rd_u32(p+12) > 30U) return FE_ERR_INVALID;
    t->tick = fb_rd_u32(p);
    t->time_units_300 = fb_rd_u32(p+4);
    t->dt_units_300 = fb_rd_u32(p+12);
    t->dt_sec = (float)t->dt_units_300 / 300.0f;
    t->buttons = fb_rd_u32(p+40);
    t->buttons_pressed = fb_rd_u32(p+44);
    t->buttons_released = fb_rd_u32(p+48);
    t->key_mods = fb_rd_u32(p+52);
    t->move_forward = axes[0];
    t->move_right = axes[1];
    t->look_yaw = axes[2];
    t->look_pitch = axes[3];
    return FE_OK;
}

fe_budget_t fe_budget_standard(void) {
    fe_budget_t b;
    b.max_tx_bytes = FE_MAX_TX;
    b.max_commands = FE_MAX_DECODED / 256U;
    b.max_frame_instances = FE_MAX_FRAME_INSTANCES;
    b.max_decoded_bytes = FE_MAX_DECODED;
    b.max_live_instance_bytes = FE_MAX_LIVE_INSTANCE_BYTES;
    b.max_instance_buffers = FE_MAX_INSTANCE_BUFFERS;
    return b;
}

fe_budget_t fe_budget_lab(void) {
    fe_budget_t b;
    b.max_tx_bytes = FE_LAB_MAX_TX;
    b.max_commands = FE_LAB_MAX_COMMANDS;
    b.max_frame_instances = FE_LAB_MAX_FRAME_INSTANCES;
    b.max_decoded_bytes = FE_LAB_MAX_DECODED;
    b.max_live_instance_bytes = FE_LAB_MAX_LIVE_INSTANCE_BYTES;
    b.max_instance_buffers = FE_MAX_INSTANCE_BUFFERS;
    return b;
}

fe_budget_t fe_budget_lab_compact(void) {
    fe_budget_t b = fe_budget_lab();
    b.max_tx_bytes = FE_MAX_TX;
    b.max_commands = (FE_LAB_MAX_DECODED-b.max_tx_bytes)/256U;
    b.max_decoded_bytes = b.max_tx_bytes + 256U*b.max_commands;
    b.max_frame_instances = 1000000U;
    return b;
}

static int budget_ok(const fe_budget_t *b) {
    return b && b->max_tx_bytes && b->max_tx_bytes <= FE_LAB_MAX_TX &&
        b->max_commands && b->max_commands <= FE_LAB_MAX_DECODED / 256U &&
        b->max_frame_instances <= FE_LAB_MAX_FRAME_INSTANCES &&
        b->max_decoded_bytes && b->max_decoded_bytes <= FE_LAB_MAX_DECODED &&
        b->max_live_instance_bytes <= FE_LAB_MAX_LIVE_INSTANCE_BYTES &&
        b->max_instance_buffers <= FE_MAX_INSTANCE_BUFFERS;
}

void fe_cmd_ring_init_budget(fe_cmd_ring_t *r, fb_u8 *p, fb_u32 cap, const fe_budget_t *b) {
    if (!r) return;
    r->buf = p;
    r->cap = cap;
    r->write_pos = r->count = r->instances = r->pending = r->pending_update = 0;
    r->overflow = !p || !budget_ok(b) || cap > b->max_tx_bytes;
#if defined(__clang__)
    if (p && !__builtin_is_aligned(p, 16)) r->overflow = 1;
#else
    if (((fe_uptr_t)p & (fe_uptr_t)15U) != (fe_uptr_t)0U) r->overflow = 1;
#endif
    if (!r->overflow) r->budget = *b;
}

void fe_cmd_ring_init(fe_cmd_ring_t *r, fb_u8 *p, fb_u32 cap) {
    fe_budget_t b = fe_budget_standard();
    fe_cmd_ring_init_budget(r, p, cap, &b);
}

static fb_i32 fail_ring(fe_cmd_ring_t *r) {
    if (r && r->overflow >= FE_RING_INVALID) return FE_ERR_INVALID;
    if (r) r->overflow = 1;
    return FE_ERR_OVERFLOW;
}

static fb_i32 invalid_ring(fe_cmd_ring_t *r, fb_u32 detail) {
    if (r && !r->overflow) r->overflow = detail;
    return FE_ERR_INVALID;
}

/* Align the complete record, including its eight byte envelope. */
static fb_u32 padding(fb_u32 n) {
    return (0U - FE_CMD_HEADER_BYTES - n) & 15U;
}

/* Whole aligned records, allowing for one more decoded command. */
static fb_u32 record_space(const fe_cmd_ring_t *r) {
    fb_u32 reserve, limit;
    if (!r || r->overflow || !r->buf || !budget_ok(&r->budget) ||
        r->count >= r->budget.max_commands || r->cap > r->budget.max_tx_bytes ||
        (r->write_pos & 15U)) return 0;
    reserve = (r->count + 1U) * 256U;
    if (reserve > r->budget.max_decoded_bytes) return 0;
    limit = r->budget.max_decoded_bytes - reserve;
    if (limit > r->cap) limit = r->cap;
    return limit > r->write_pos ? (limit - r->write_pos) & ~15U : 0U;
}

static int fits(const fe_cmd_ring_t *r, fb_u32 n) {
    fb_u32 space = record_space(r);
    return space && n <= space - FE_CMD_HEADER_BYTES;
}

fb_u8 *fe_cmd_ring_tail(fe_cmd_ring_t *r, fb_u32 *bytes, fb_u32 *count) {
    fb_u32 space = record_space(r);
    if (!bytes || !count) return 0;
    *bytes = 0U;
    *count = r ? r->count : 0U;
    if (!space || r->pending || r->pending_update) return 0;
    *bytes = space - FE_CMD_HEADER_BYTES;
    return r->buf + r->write_pos + FE_CMD_HEADER_BYTES;
}

static void envelope(fb_u8 *p, fb_u16 op, fb_u32 n) {
    fb_wr_u16(p, op);
    fb_wr_u16(p+2, 0);
    fb_wr_u32(p+4, n);
}

static int instance_count_ok(const fe_cmd_ring_t *r, fb_u32 count) {
    return count && count <= FE_MAX_INSTANCES_PER_BATCH &&
        r->instances <= r->budget.max_frame_instances &&
        count <= r->budget.max_frame_instances-r->instances;
}

/* A header with no inline rows carries the optional index range instead. */
static int pull_shape(const fb_u8 *p) {
    fb_u32 id = fb_rd_u32(p), flags = fb_rd_u32(p+8);
    fb_u32 offset = fb_rd_u32(p+12), bytes = fb_rd_u32(p+16), width = fb_rd_u32(p+20);
    if (!fe_draw_flags_valid(flags) || (flags & FE_DRAW_PROGRAM_1)) return 0;
    if (!id) return !(offset | bytes | width);
    return (width == 2U || width == 4U) && bytes && !((offset | bytes) & (width-1U)) &&
           offset <= FE_GPU_BUFFER_MAX_BYTES && bytes <= FE_GPU_BUFFER_MAX_BYTES-offset;
}

fb_i32 fe_cmd_ring_push(fe_cmd_ring_t *r, fb_u16 op, fb_u16 flags, const fb_u8 *data, fb_u32 n) {
    fb_u8 *p;
    fb_u32 count = 0;
    if (!r || r->pending || r->pending_update || (!data && n) || flags || !op)
        return invalid_ring(r,FE_RING_INVALID);
    if (!fits(r,n)) return fail_ring(r);
    if (op == FE_CMD_INST_BUF_DRAW) {
        if (n != 24) return fail_ring(r);
        count = fb_rd_u32(data+16);
        if (!instance_count_ok(r, count)) return fail_ring(r);
    } else if (op == FE_CMD_DRAW_INSTANCES && n == FE_DRAW_BATCH_HEADER_BYTES) {
        if (!pull_shape(data)) {
            fb_u32 draw = fb_rd_u32(data+8);
            if (!(draw & FE_DRAW_BLEND_MASK) && (draw & (FE_DRAW_ALWAYS|FE_DRAW_WRITE_DEPTH)))
                return invalid_ring(r,FE_RING_PULL_BLEND);
            if (!fe_draw_flags_valid(draw) || (draw & FE_DRAW_PROGRAM_1))
                return invalid_ring(r,FE_RING_PULL_FLAGS);
            return invalid_ring(r,FE_RING_PULL_RANGE);
        }
    } else if (op == FE_CMD_DRAW_INSTANCES) {
        if (n < FE_DRAW_BATCH_HEADER_BYTES) return fail_ring(r);
        count = fb_rd_u32(data+16);
        if (!instance_count_ok(r, count) || n != 24U + 48U*count) return fail_ring(r);
    }
    p = r->buf+r->write_pos;
    envelope(p, op, n);
    if (n && data != p+8) fb_mem_copy(p+8, data, n);
    fb_mem_zero(p+8+n, padding(n));
    r->write_pos += 8U+n+padding(n);
    r->instances += count;
    ++r->count;
    return FE_OK;
}

static int valid_handle(fb_u32 id) {
    return FE_ALLOC_INDEX(id) && FE_ALLOC_INDEX(id) <= FE_MAX_INSTANCE_BUFFERS && FE_ALLOC_GEN(id);
}

static fb_u32 update_stride(fb_u32 layout) {
    static const fb_u32 strides[] = {48, 12, 24, 8};
    return layout <= FE_INST_LAYOUT_Y_SY_8 ? strides[layout] : 0;
}

static int valid_range(fb_u32 first, fb_u32 count, fb_u32 limit) {
    return count && first <= limit && count <= limit-first;
}

static int mesh_range(fb_u32 nv, fb_u32 ni, fb_u32 first, fb_u32 count) {
    return nv <= FE_MAX_MESH_BYTES/36 && ni <= (FE_MAX_MESH_BYTES-36*nv)/4 &&
        valid_range(first,count,nv);
}

fb_i32 fe_cmd_mesh_vertices(fe_cmd_ring_t *r, fb_u32 id, fb_u32 nv, fb_u32 ni,
                            fb_u32 first, const fb_u8 *vertices, fb_u32 count) {
    fb_u32 space, sent;
    fb_u8 *p = fe_cmd_ring_tail(r, &space, &sent);
    if (!p || !vertices || !id || !mesh_range(nv,ni,first,count) ||
        space < 16+36*count) return fail_ring(r);
    fb_wr_u32(p,id);
    fb_wr_u32(p+4,nv | FE_MESH_VERTEX_RANGE);
    fb_wr_u32(p+8,ni);
    fb_wr_u32(p+12,first);
    if (vertices != p+16) fb_mem_copy(p+16,vertices,36*count);
    return fe_cmd_ring_push(r,FE_CMD_MESH_UPLOAD,0,p,16+36*count);
}

static int writer_handle(const fe_cmd_ring_t *r, fb_u32 id) {
    return r && !r->overflow && valid_handle(id) && FE_ALLOC_INDEX(id) <= r->budget.max_instance_buffers;
}

fb_i32 fe_cmd_push_inst_buf_create(fe_cmd_ring_t *r, fb_u32 id, fb_u32 capacity) {
    fb_u8 p[8];
    if (!writer_handle(r,id) || !capacity || capacity > r->budget.max_live_instance_bytes/48U)
        return fail_ring(r);
    fb_wr_u32(p,id);
    fb_wr_u32(p+4,capacity);
    return fe_cmd_ring_push(r, FE_CMD_INST_BUF_CREATE, 0, p, sizeof(p));
}

fb_u8 *fe_cmd_reserve_inst_buf_update(fe_cmd_ring_t *r, fb_u32 id, fb_u32 first,
                                      fb_u32 count, fb_u32 layout) {
    fb_u32 stride = update_stride(layout);
    fb_u8 *p;
    if (!writer_handle(r,id) || r->pending || r->pending_update || !stride ||
        !valid_range(first,count,r->budget.max_live_instance_bytes/48U) ||
        count > (FE_LAB_MAX_TX-24U)/stride || !fits(r,24U+stride*count)) {
        fail_ring(r);
        return 0;
    }
    p = r->buf+r->write_pos+8;
    fb_wr_u32(p,id);
    fb_wr_u32(p+4,first);
    fb_wr_u32(p+8,count);
    fb_wr_u32(p+12,layout);
    fb_mem_zero(p+16,8);
    r->pending_update = 24U+stride*count;
    return p+24;
}

fb_i32 fe_cmd_commit_inst_buf_update(fe_cmd_ring_t *r) {
    fb_u32 n;
    fb_u8 *p;
    if (!r || !r->pending_update || !fits(r,r->pending_update)) return fail_ring(r);
    n = r->pending_update;
    p = r->buf+r->write_pos;
    envelope(p,FE_CMD_INST_BUF_UPDATE,n);
    fb_mem_zero(p+8+n,padding(n));
    r->write_pos += 8U+n+padding(n);
    r->pending_update = 0;
    ++r->count;
    return FE_OK;
}

fb_i32 fe_cmd_push_inst_buf_draw(fe_cmd_ring_t *r, fb_u32 id, fb_u32 mesh, fb_u32 tex,
                                 fb_u32 layers, fb_u32 count, fb_u32 first) {
    fb_u8 p[24];
    if (!writer_handle(r,id) || !mesh ||
        !valid_range(first,count,r->budget.max_live_instance_bytes/48U)) return fail_ring(r);
    fb_wr_u32(p,id);
    fb_wr_u32(p+4,mesh);
    fb_wr_u32(p+8,tex);
    fb_wr_u32(p+12,layers);
    fb_wr_u32(p+16,count);
    fb_wr_u32(p+20,first);
    return fe_cmd_ring_push(r,FE_CMD_INST_BUF_DRAW,0,p,sizeof(p));
}

fb_i32 fe_cmd_push_inst_buf_destroy(fe_cmd_ring_t *r, fb_u32 id) {
    fb_u8 p[8];
    if (!writer_handle(r,id)) return fail_ring(r);
    fb_wr_u32(p,id);
    fb_wr_u32(p+4,0);
    return fe_cmd_ring_push(r,FE_CMD_INST_BUF_DESTROY,0,p,sizeof(p));
}

static int vector_envelope_ok(fb_u32 slab_id, fb_u32 action, fb_u32 slab_bytes,
                              fb_u32 draw_count, fb_u32 flags) {
    fb_u32 paper_ov;
    if (slab_id >= FE_MAX_VEC_STATIC_SLABS || slab_bytes > FE_MAX_VEC_SLAB_BYTES) return 0;
    if ((flags & ~15U) != 0U) return 0;
    paper_ov = (flags >> 1) & 7U;
    if (paper_ov > 6U) return 0;
    switch (action) {
    case FE_VEC_ACT_UPLOAD_STATIC:
        return slab_id >= 1U && slab_bytes > 0U && draw_count == 0U && flags == 0U;
    case FE_VEC_ACT_DRAW_FRAME:
        return (slab_id == 0U && slab_bytes > 0U) || (slab_id >= 1U && slab_bytes == 0U);
    case FE_VEC_ACT_UPLOAD_AND_DRAW:
        return slab_id >= 1U && slab_bytes > 0U;
    case FE_VEC_ACT_DESTROY_STATIC:
        return slab_id >= 1U && slab_bytes == 0U && draw_count == 0U && flags == 0U;
    default:
        return 0;
    }
}

fb_i32 fe_cmd_push_vector_slab(fe_cmd_ring_t *r, fb_u32 slab_id, fb_u32 action,
                               fb_u32 draw_instance_count, fb_u32 flags,
                               const fb_u8 *slab_data, fb_u32 slab_bytes) {
    fb_u32 n;
    fb_u8 *dst;
    if (!r || r->overflow || r->pending || r->pending_update ||
        (slab_bytes && !slab_data) ||
        !vector_envelope_ok(slab_id, action, slab_bytes, draw_instance_count, flags) ||
        !fits(r, 20U + slab_bytes)) {
        return fail_ring(r);
    }
    n = 20U + slab_bytes;
    dst = r->buf + r->write_pos;
    envelope(dst, FE_CMD_VECTOR_SLAB, n);
    fb_wr_u32(dst + 8U, slab_id);
    fb_wr_u32(dst + 12U, action);
    fb_wr_u32(dst + 16U, slab_bytes);
    fb_wr_u32(dst + 20U, draw_instance_count);
    fb_wr_u32(dst + 24U, flags);
#if defined(__wasm_bulk_memory__)
    if (slab_bytes) __builtin_memmove(dst + 28U, slab_data, slab_bytes);
#else
    if (slab_bytes) fb_mem_copy(dst + 28U, slab_data, slab_bytes);
#endif
    fb_mem_zero(dst + 8U + n, padding(n));
    r->write_pos += 8U + n + padding(n);
    ++r->count;
    return FE_OK;
}

static int valid_surface_filter(fb_u32 filter) {
    return filter <= FE_SURF_FILTER_NEAREST_OVER ||
           (filter & ~FE_SURF_IMPORT) <= FE_SURF_FILTER_LINEAR;
}

static int valid_surface_handle(fb_u32 id) {
    return FE_ALLOC_INDEX(id) && FE_ALLOC_INDEX(id) <= FE_MAX_SURFACES && FE_ALLOC_GEN(id);
}

static int valid_wire_coord(fb_u32 raw) {
    return raw <= 32767U || raw >= 4294934528U;
}

static int valid_surface_coord(fb_i32 v) {
    return v >= -32768 && v <= 32767;
}

static int valid_surface_rect_u(fb_u32 x, fb_u32 y, fb_u32 w, fb_u32 h, fb_u32 max_w, fb_u32 max_h) {
    return w && h && x < max_w && w <= max_w - x && y < max_h && h <= max_h - y;
}

static int valid_surface_upload(fb_u32 x, fb_u32 y, fb_u32 w, fb_u32 h, fb_u32 bytes) {
    return valid_surface_rect_u(x, y, w, h, FE_MAX_SURFACE_EDGE, FE_MAX_SURFACE_EDGE) &&
        w * h <= FE_MAX_TEX_UPLOAD_BYTES / 4U &&
        bytes == 4U * w * h;
}

static int valid_surface_composite_rects(const fb_u8 *p) {
    fb_u32 sx = fb_rd_u32(p), sy = fb_rd_u32(p + 4U), sw = fb_rd_u32(p + 8U), sh = fb_rd_u32(p + 12U);
    fb_u32 dx = fb_rd_u32(p + 16U), dy = fb_rd_u32(p + 20U), dw = fb_rd_u32(p + 24U), dh = fb_rd_u32(p + 28U);
    fb_u32 cx = fb_rd_u32(p + 32U), cy = fb_rd_u32(p + 36U), cw = fb_rd_u32(p + 40U), ch = fb_rd_u32(p + 44U);
    return valid_surface_rect_u(sx, sy, sw, sh, FE_MAX_SURFACE_EDGE, FE_MAX_SURFACE_EDGE) &&
        valid_wire_coord(dx) && valid_wire_coord(dy) &&
        dw >= 1U && dw <= 32768U && dh >= 1U && dh <= 32768U &&
        valid_wire_coord(cx) && valid_wire_coord(cy) &&
        cw >= 1U && cw <= 32768U && ch >= 1U && ch <= 32768U;
}

fb_i32 fe_cmd_push_surface_create(fe_cmd_ring_t *r, fb_u32 handle, fb_u32 width, fb_u32 height) {
    fb_u8 p[24];
    if (!valid_surface_handle(handle) || !width || width > FE_MAX_SURFACE_EDGE ||
        !height || height > FE_MAX_SURFACE_EDGE) {
        return fail_ring(r);
    }
    fb_wr_u32(p, FE_SURF_ACT_CREATE);
    fb_wr_u32(p + 4U, handle);
    fb_wr_u32(p + 8U, width);
    fb_wr_u32(p + 12U, height);
    fb_wr_u32(p + 16U, 0U);
    fb_wr_u32(p + 20U, 0U);
    return fe_cmd_ring_push(r, FE_CMD_SURFACE, 0U, p, 24U);
}

fb_i32 fe_cmd_push_surface_upload_rect(fe_cmd_ring_t *r, fb_u32 handle, fb_u32 x, fb_u32 y,
                                       fb_u32 width, fb_u32 height, const fb_u8 *rgba,
                                       fb_u32 rgba_bytes) {
    fb_u32 n;
    fb_u8 *dst;
    if (!r || r->overflow || r->pending || r->pending_update || !rgba ||
        !valid_surface_handle(handle) || !valid_surface_upload(x, y, width, height, rgba_bytes)) {
        return fail_ring(r);
    }
    n = 24U + rgba_bytes;
    if (!fits(r, n)) return fail_ring(r);
    dst = r->buf + r->write_pos;
    envelope(dst, FE_CMD_SURFACE, n);
    fb_wr_u32(dst + 8U, FE_SURF_ACT_UPLOAD_RECT);
    fb_wr_u32(dst + 12U, handle);
    fb_wr_u32(dst + 16U, x);
    fb_wr_u32(dst + 20U, y);
    fb_wr_u32(dst + 24U, width);
    fb_wr_u32(dst + 28U, height);
    fb_mem_copy(dst + 32U, rgba, rgba_bytes);
    fb_mem_zero(dst + 8U + n, padding(n));
    r->write_pos += 8U + n + padding(n);
    ++r->count;
    return FE_OK;
}

/* Both loaders run this work/resource gate on the actual ROM bytes. The
 * device still validates WGSL, entry point, stage, types and binding layout.
 * One inlined entry, no unguarded iteration, extra stages, arrays or writable bindings.
 * Accept ASCII compiler output only so token boundaries are unambiguous. */
static int frag_letter(fb_u8 b) {
    return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || b == '_';
}

static int frag_word(const fb_u8 *p, fb_u32 n, const char *word) {
    fb_u32 i;
    for (i = 0; i < n; ++i) if (!word[i] || p[i] != (fb_u8)word[i]) return 0;
    return !word[n];
}

static int grid_match(const fb_u8 *p, fb_u32 n, fb_u32 *at, const char *token) {
    fb_u32 i = *at;
    while (*token) {
        if (i >= n || p[i++] != (fb_u8)*token++) return 0;
    }
    *at = i;
    return 1;
}

/* Only the structured form emitted by the guest writer can take a back
 * edge. No code outside its header may mention the counter. The bound
 * is executable, not a claim made by the cartridge. */
typedef struct {
    fb_u32 weight, remaining, loops, depth[64], factor[64];
} fe_loop_budget_t;

static int bounded_for(const fb_u8 *p, fb_u32 n, fb_u32 *at, fb_u32 depth, fe_loop_budget_t *b) {
    fb_u32 i = *at, name, end, part, count = 0;
    if (!depth || depth >= 64 || b->loops >= 64 || !grid_match(p,n,&i,"(var feTrip")) return 0;
    name = i;
    while (i < n && p[i] >= '0' && p[i] <= '9') ++i;
    end = i;
    if (name == end || !grid_match(p,n,&i,"=0u;feTrip")) return 0;
    for (part = name; part < end; ++part) if (i >= n || p[i++] != p[part]) return 0;
    if (!grid_match(p,n,&i,"<") || i >= n || p[i]=='0') return 0;
    while (i < n && p[i] >= '0' && p[i] <= '9') {
        count = count*10U + (p[i++]-'0');
        if (count > b->remaining/b->weight) return 0;
    }
    if (!count || !grid_match(p,n,&i,"u;feTrip")) return 0;
    for (part = name; part < end; ++part) if (i >= n || p[i++] != p[part]) return 0;
    if (!grid_match(p,n,&i,"++) {")) return 0;
    b->factor[b->loops] = count;
    b->depth[b->loops++] = depth;
    b->weight *= count;
    b->remaining -= b->weight;
    *at = i-1;
    return 1;
}

static void end_block(fe_loop_budget_t *b, fb_u32 depth) {
    if (b->loops && b->depth[b->loops-1] == depth) b->weight /= b->factor[--b->loops];
}

int fe_fragment_profile(const fb_u8 *p, fb_u32 n) {
    static const char *const blocked[] = {
        "loop", "for", "while", "array", "binding_array", "storage", "workgroup",
        "override", "enable", "requires", "diagnostic", "vertex", "compute", "builtin",
        "size", "private", "ptr", "atomic", "textureStore", "const_assert"
    };
    fe_loop_budget_t budget = {1,500000,0,{0},{0}};
    fb_u32 i = 0, entries = 0, stages = 0, names = 0, depth = 0;
    if (!p || !n) return 0;
    while (i < n) {
        fb_u32 start = i, j, len;
        fb_u8 b = p[i++];
        if (b == '\n' || b == '\r' || b == '\t') continue;
        if (b < 32U || b > 126U) return 0;
        if (b == '/' && i < n && (p[i] == '/' || p[i] == '*')) return 0;
        if (b == '{' || b == '(' || b == '[') {
            if (++depth > 64U) return 0;
        } else if (b == '}' || b == ')' || b == ']') {
            if (!depth) return 0;
            --depth;
            if (b == '}') end_block(&budget,depth);
        }
        if (!frag_letter(b)) continue;
        while (i < n && (frag_letter(p[i]) || (p[i] >= '0' && p[i] <= '9'))) ++i;
        len = i - start;
        if (len >= 6 && frag_word(p+start,6,"feTrip")) return 0;
        if (frag_word(p+start,len,"for") && bounded_for(p,n,&i,depth,&budget)) continue;
        for (j = 0; j < sizeof(blocked)/sizeof(blocked[0]); ++j)
            if (frag_word(p + start, len, blocked[j])) return 0;
        if (frag_word(p + start, len, "fn")) ++entries;
        if (frag_word(p + start, len, "fragment")) ++stages;
        if (frag_word(p + start, len, "surfaceFS")) ++names;
    }
    return !depth && entries == 1U && stages == 1U && names == 1U;
}

/* Only the compiler's fixed grid declarations may precede the entry.
 * The launch dimensions and scratch charge come from the exact bytes the
 * device sees. Each separate workgroup allocation rounds up to 16 bytes. */
static fb_u32 grid_positive(const fb_u8 *p, fb_u32 n, fb_u32 *at) {
    fb_u32 k = 0, i = *at;
    if (i >= n || p[i] == '0') return 0;
    while (i < n && p[i] >= '0' && p[i] <= '9') {
        k = k*10U + (fb_u32)(p[i++]-'0');
        if (k > 4096U) return 0;
    }
    *at = i;
    return k;
}

static fb_u32 grid_header(const fb_u8 *p, fb_u32 n, fb_u32 *start) {
    fb_u32 i = 0, axis, threads = 1, words = 0, k;
    if (!p || !grid_match(p,n,&i,"const feSize = vec3u(")) return 0;
    for (axis=0; axis<3U; ++axis) {
        k = grid_positive(p,n,&i);
        if (!k || i >= n || p[i++] != (axis == 2U ? ')' : ',')) return 0;
        if ((axis == 2U && k > 64U) || threads*k > 256U) return 0;
        threads *= k;
    }
    if (!grid_match(p,n,&i,";\nalias feWord = ") ||
        (!grid_match(p,n,&i,"u32;\n") && !grid_match(p,n,&i,"atomic<u32>;\n"))) return 0;
    while (grid_match(p,n,&i,"var<workgroup> feTile")) {
        if (!grid_match(p,n,&i,"0") && !grid_positive(p,n,&i)) return 0;
        if (!grid_match(p,n,&i,": array<") ||
            (!grid_match(p,n,&i,"u32,") && !grid_match(p,n,&i,"i32,") &&
             !grid_match(p,n,&i,"f32,") && !grid_match(p,n,&i,"atomic<u32>,"))) return 0;
        k = grid_positive(p,n,&i);
        if (!k || !grid_match(p,n,&i,">;\n")) return 0;
        words += (k+3U) & ~3U;
        if (words > 4096U) return 0;
    }
    if (n-i < 8U || !frag_word(p+i,8U,"fn grid(")) return 0;
    *start = i;
    return (threads+words)*4U;
}

fb_u32 fe_grid_group_bytes(const fb_u8 *p, fb_u32 n) {
    fb_u32 at;
    return grid_header(p,n,&at);
}

/* Bento emits two interfaces for the same values. The centre entry changes
 * only the sample point. Admit just these declarations before scanning the
 * functions as usual. The pipeline checks actual device location limits. */
static int mesh_location(const fb_u8 *p, fb_u32 n, fb_u32 *i, fb_u32 *value) {
    fb_u32 k = 0;
    if (!grid_match(p,n,i,"0")) {
        if (*i >= n || p[*i] < '1' || p[*i] > '9') return 0;
        while (*i < n && p[*i] >= '0' && p[*i] <= '9') {
            fb_u32 digit = (fb_u32)(p[(*i)++]-'0');
            if (k > (0xffffffffU-digit)/10U) return 0;
            k = k*10U+digit;
        }
    }
    *value = k;
    return 1;
}

static fb_u32 mesh_field(const fb_u8 *p, fb_u32 n, fb_u32 *i, fb_u32 *loc, int center) {
    fb_u32 id, mode, width = 1, type;
    if (!grid_match(p,n,i,"@location(") || !mesh_location(p,n,i,loc) ||
        !grid_match(p,n,i,") @interpolate(")) return 0;
    if (grid_match(p,n,i,"flat")) mode = 1;
    else {
        if (grid_match(p,n,i,"perspective,")) mode = 2;
        else if (grid_match(p,n,i,"linear,")) mode = 3;
        else return 0;
        if (!grid_match(p,n,i,"center") && (center ||
            (!grid_match(p,n,i,"centroid") && !grid_match(p,n,i,"sample")))) return 0;
    }
    if (!grid_match(p,n,i,") v") || !mesh_location(p,n,i,&id) || id != *loc ||
        !grid_match(p,n,i,":")) return 0;
    if (grid_match(p,n,i,"vec")) {
        if (*i >= n || p[*i] < '2' || p[*i] > '4') return 0;
        width = (fb_u32)(p[(*i)++]-'0');
        if (!grid_match(p,n,i,"<")) return 0;
    }
    if (grid_match(p,n,i,"f32")) type = 1;
    else if (mode == 1 && grid_match(p,n,i,"u32")) type = 2;
    else if (mode == 1 && grid_match(p,n,i,"i32")) type = 3;
    else return 0;
    if ((width > 1 && !grid_match(p,n,i,">")) || !grid_match(p,n,i,",\n")) return 0;
    return (mode<<8) | (width<<4) | type;
}

static int mesh_header(const fb_u8 *p, fb_u32 n, fb_u32 *start) {
    fb_u32 i = 0, first, end, a, b, field;
    if (!grid_match(p,n,&i,"struct Pixel {\n@builtin(position) clip:vec4f,\n")) return 0;
    first = i;
    while (i < n && p[i] == '@')
        if (!mesh_field(p,n,&i,&a,0)) return 0;
    end = i;
    if (!grid_match(p,n,&i,"}\nstruct CenterPixel {\n@builtin(position) clip:vec4f,\n")) return 0;
    while (first < end) {
        field = mesh_field(p,end,&first,&a,0);
        if (!field || field != mesh_field(p,n,&i,&b,1) || a != b) return 0;
    }
    if (!grid_match(p,n,&i,"}\n") || n-i < 14 || !frag_word(p+i,14,"fn meshVertex(")) return 0;
    *start = i;
    return 1;
}

/* The driver supplies all bindings, entry points and output stores. Accept
 * only the SDK function shapes, with no module declarations.
 * Policy flags control optional capabilities such as FE_PROGRAM_ALLOW_LOOPS;
 * NULL applies the strict default policy for untrusted runtime shaders.
 * Type checking and pipeline creation remain mandatory after this scan. */
fb_u32 fe_program_check_policy(const fb_u8 *p, fb_u32 n, const fe_program_policy_t *policy,
                               fb_u32 *input_mask, const char **reason, fb_u32 *offset) {
    static const char *const denied[] = {
        "loop","for","while","array","binding_array","ptr","atomic","storage","override",
        "enable","requires","diagnostic","const_assert","textureStore","workgroup",
        "textureBarrier","subgroupBarrier",
        "var_workgroup","feOutput","feKernel","feVertex","fePixel","fePoints","feRows"
    };
    fb_u32 flags = policy ? policy->flags : 0U;
    fb_u32 i = 0, braces = 0, nesting = 0, body = 0, stage, header = 0, returned = 0;
    fe_loop_budget_t budget = {1,500000,0,{0},{0}};
    fb_u32 flat = 0;
#define REJECT(msg,at) do { if (reason) *reason = (msg); if (offset) *offset = (at); return 0; } while (0)
    if (reason) *reason = 0;
    if (offset) *offset = 0;
    if (!input_mask) return 0;
    *input_mask = 0;
    if (!p || !n) REJECT("empty program",0);
    if (n >= 10 && frag_word(p, 10, "fn kernel(")) stage = FE_PROGRAM_COMPUTE;
    else if (n >= 11 && frag_word(p, 11, "fn compute(")) stage = FE_PROGRAM_STORAGE;
    else if (n >= 14 && frag_word(p, 14, "fn meshVertex(")) stage = FE_PROGRAM_MESH;
    else if (mesh_header(p,n,&i)) stage = FE_PROGRAM_MESH;
    else if (grid_header(p,n,&i)) stage = FE_PROGRAM_GRID;
    else if (fe_fragment_profile(p,n)) return FE_PROGRAM_SURFACE;
    else REJECT("expected kernel, compute or meshVertex and meshPixel (invalid stage header)",0);
    while (i < n) {
        fb_u32 start = i, len, j;
        fb_u8 b = p[i++];
        if (b == ' ' || b == '\t' || b == '\r' || b == '\n') continue;
        if (b < 32U || b > 126U || b == '@' || b == '\\') REJECT("invalid character or attribute",start);
        if (b == '/' && i < n && (p[i] == '/' || p[i] == '*')) REJECT("comments are not allowed",start);
        if (!braces && !header) {
            if (body && (n-start < 3 || !frag_word(p+start,3,"fn "))) REJECT("expected another function",start);
            if (stage == FE_PROGRAM_MESH && body == 1 &&
                (n-start < 13 || !frag_word(p+start,13,"fn meshPixel("))) REJECT("missing fn meshPixel after fn meshVertex",start);
            header = 1;
        }
        if (b == '{') {
            if (++braces > 64U) REJECT("block depth exceeds 64",start);
            header = 0;
        } else if (b == '}') {
            if (!braces) REJECT("unmatched closing brace",start);
            if (!--braces) ++body;
            end_block(&budget,braces);
        } else if (b == '(' || b == '[') {
            if (++nesting > 64U) REJECT("expression depth exceeds 64",start);
        } else if (b == ')' || b == ']') {
            if (!nesting) REJECT("unmatched closing delimiter",start);
            --nesting;
        } else if (!braces && b == ';') REJECT("unexpected top-level semicolon",start);
        if (!frag_letter(b)) continue;
        while (i < n && (frag_letter(p[i]) || (p[i] >= '0' && p[i] <= '9'))) ++i;
        len = i-start;
        if (len >= 6 && frag_word(p+start,6,"feTrip")) REJECT("reserved loop counter",start);
        if (frag_word(p+start,len,"for")) {
            if (!bounded_for(p,n,&i,braces,&budget)) REJECT("invalid loop guard or excessive nested work",start);
            continue;
        }
        if (!braces && body == 1U && stage == FE_PROGRAM_MESH && len == 9U &&
            frag_word(p+start,8,"FeColors")) {
            fb_u32 colors = p[start+8]-'0';
            if (colors < 2U || colors > FE_COLOR_TARGETS || FE_PROGRAM_COLORS(*input_mask) != 1U) REJECT("invalid color target count",start);
            *input_mask |= (colors-1U)<<10;
        }
        if (len >= 6U && (frag_word(p+start,6,"source") || frag_word(p+start,6,"detail"))) {
            const fb_u8 *suffix = p+start+6;
            fb_u32 size = len-6U, slot = p[start] == 'd', view = 0;
            if (!size) flat |= 1U<<slot;
            else if (frag_word(suffix,size,"_depth")) {
                if (FE_INPUT_VIEW(*input_mask,slot)) REJECT("conflicting depth view",start);
                *input_mask |= 1U<<slot;
            } else if (frag_word(suffix,size,"_depth_array")) {
                if ((*input_mask & (1U<<slot)) && !FE_INPUT_VIEW(*input_mask,slot)) REJECT("conflicting depth array",start);
                *input_mask |= 1U<<slot;
                view = FE_VIEW_DEPTH_ARRAY;
            }
            else if (frag_word(suffix,size,"_filter")) {
                if (*input_mask & (FE_INPUT_COMPARE<<slot)) REJECT("filter conflicts with comparison sampler",start);
                *input_mask |= 4U<<slot;
            } else if (frag_word(suffix,size,"_compare")) {
                if ((*input_mask & (4U<<slot)) && !(*input_mask & (FE_INPUT_COMPARE<<slot))) REJECT("comparison conflicts with filter",start);
                *input_mask |= (FE_INPUT_COMPARE|4U)<<slot;
            }
            else if (frag_word(suffix,size,"_array")) view = FE_IMAGE_ARRAY;
            else if (frag_word(suffix,size,"_cube")) view = FE_IMAGE_CUBE;
            else if (frag_word(suffix,size,"_volume")) view = FE_IMAGE_VOLUME;
            else if (frag_word(suffix,size,"_cubes")) view = FE_VIEW_CUBES;
            if (view) {
                fb_u32 prev = FE_INPUT_VIEW(*input_mask,slot);
                if (prev && prev != view) REJECT("conflicting texture views",start);
                *input_mask |= view<<(4U+3U*slot);
            }
            view = FE_INPUT_VIEW(*input_mask,slot);
            if (view && (flat & (1U<<slot))) REJECT("flat and layered inputs conflict",start);
            if (view && view != FE_VIEW_DEPTH_ARRAY && (*input_mask & (1U<<slot))) REJECT("depth and color views conflict",start);
        }
        if (frag_word(p+start,len,"feSceneLights") || frag_word(p+start,len,"feShadowAtlas") ||
            frag_word(p+start,len,"feShadowCompare") || frag_word(p+start,len,"feIrradianceVol") ||
            frag_word(p+start,len,"feReflections") || frag_word(p+start,len,"feSceneLinear")) {
            if (stage != FE_PROGRAM_MESH) REJECT("scene lighting bindings require a mesh program",start);
            *input_mask |= FE_PROGRAM_SCENE;
        }
        if (frag_word(p+start,len,"return")) returned = 1;
        if (frag_word(p+start,len,"workgroupBarrier") || frag_word(p+start,len,"storageBarrier")) {
            /* All lanes must reach the same barrier, including tail lanes. */
            if (stage != FE_PROGRAM_GRID || body || braces != 1U || nesting || returned ||
                !grid_match(p,n,&i,"();")) REJECT("barrier must be unconditional in the grid entry before return",start);
        }
        for (j = (flags & FE_PROGRAM_ALLOW_LOOPS) ? 3U : 0U; j < sizeof(denied)/sizeof(denied[0]); ++j)
            if (frag_word(p+start, len, denied[j])) REJECT("disallowed keyword or reserved identifier",start);
    }
    if (nesting || braces || header) REJECT("unclosed delimiter or incomplete function",n);
    if (stage == FE_PROGRAM_MESH && body < 2U) REJECT("missing fn meshPixel after fn meshVertex",n);
    if (!body) REJECT("missing function body",n);
    if (((*input_mask>>13)&3U) & ~*input_mask) REJECT("comparison sampler requires depth input",n);
    *input_mask |= (flat & *input_mask) << 15;
#undef REJECT
    return stage;
}

fb_u32 fe_program_check(const fb_u8 *p, fb_u32 n, fb_u32 *input_mask, const char **reason, fb_u32 *offset) {
    return fe_program_check_policy(p,n,0,input_mask,reason,offset);
}

fb_u32 fe_program_inputs(const fb_u8 *p, fb_u32 n, fb_u32 *mask) {
    return fe_program_check_policy(p,n,0,mask,0,0);
}

fb_u32 fe_program_profile(const fb_u8 *p, fb_u32 n) {
    fb_u32 mask;
    return fe_program_inputs(p,n,&mask);
}

fb_i32 fe_program_inspect(const fb_u8 *wgsl, fb_u32 bytes,
                          const fe_program_policy_t *policy,
                          fe_program_info_t *out) {
    fb_u32 mask = 0U, stage, slot;
    const char *reason = 0;
    fb_u32 offset = 0U;
    if (!out) return FE_ERR_INVALID;
    fb_mem_zero(out, (fb_u32)sizeof(*out));
    stage = fe_program_check_policy(wgsl, bytes, policy, &mask, &reason, &offset);
    if (!stage) {
        out->error_reason = reason;
        out->error_offset = offset;
        return FE_ERR_INVALID;
    }
    out->stage = (fb_u8)stage;
    out->color_outputs = (fb_u8)FE_PROGRAM_COLORS(mask);
    for (slot = 0U; slot < 2U; ++slot) {
        out->inputs[slot].view = (fb_u8)FE_INPUT_VIEW(mask, slot);
        out->inputs[slot].is_depth = (fb_u8)((mask >> slot) & 1U);
        out->inputs[slot].is_both = (fb_u8)((mask >> (15U + slot)) & 1U);
        if ((mask >> (13U + slot)) & 1U) {
            out->inputs[slot].sampler_mode = FE_SAMPLER_MODE_COMPARE;
        } else if ((mask >> (2U + slot)) & 1U) {
            out->inputs[slot].sampler_mode = FE_SAMPLER_MODE_FILTER;
        } else {
            out->inputs[slot].sampler_mode = FE_SAMPLER_MODE_NONE;
        }
    }
    if (stage == FE_PROGRAM_GRID) {
        out->grid_group_charge_bytes = fe_grid_group_bytes(wgsl, bytes);
    }
    return FE_OK;
}

static int gpu_range(fb_u32 id, fb_u32 cap, fb_u32 off, fb_u32 n) {
    return id && !((cap | off | n) & 3U) && cap <= FE_GPU_BUFFER_MAX_BYTES &&
        off <= cap && n <= cap-off && (n || !off);
}

fb_i32 fe_cmd_gpu_buffer(fe_cmd_ring_t *r, fb_u32 id, fb_u32 cap, fb_u32 off,
                         const fb_u8 *bytes, fb_u32 n) {
    fb_u32 space, count;
    fb_u8 *p = fe_cmd_ring_tail(r, &space, &count);
    if (!gpu_range(id,cap,off,n) || (n && !bytes)) return invalid_ring(r,FE_RING_BUFFER_RANGE);
    if (!p || space < 16U || n > space-16U) return fail_ring(r);
    fb_wr_u32(p, id);
    fb_wr_u32(p+4, cap);
    fb_wr_u32(p+8, off);
    fb_wr_u32(p+12, n);
    if (n) fb_mem_copy(p+16, bytes, n);
    return fe_cmd_ring_push(r, FE_CMD_GPU_BUFFER, 0, p, 16U+n);
}

fe_gpu_block_t fe_gpu_block(fb_u32 format) {
    static const fb_u8 bytes[FE_FORMAT_COLOR_COUNT] = {4,8,1,2,2,4,4,4,16};
    static const fb_u8 astc[][2] = {
        {4,4},{5,4},{5,5},{6,5},{6,6},{8,5},{8,6},{8,8},
        {10,5},{10,6},{10,8},{10,10},{12,10},{12,12}
    };
    fe_gpu_block_t b = {1,1,0};
    if (format < FE_FORMAT_COLOR_COUNT) b.bytes = bytes[format];
    else if (format < FE_FORMAT_ASTC_4X4) {
        b.w = b.h = 4;
        b.bytes = (format == FE_FORMAT_BC1 || format == FE_FORMAT_BC1_SRGB ||
                   format == FE_FORMAT_BC4) ? 8U : 16U;
    } else if (format < FE_FORMAT_COUNT) {
        b.w = astc[format-FE_FORMAT_ASTC_4X4][0];
        b.h = astc[format-FE_FORMAT_ASTC_4X4][1];
        b.bytes = 16;
    }
    return b;
}

fb_i32 fe_gpu_pad_image(fe_gpu_image_t *im) {
    fe_gpu_block_t b;
    fb_u32 w, h;
    if (!im || !im->w || !im->h || im->w > FE_MAX_TEXTURE_EDGE ||
        im->h > FE_MAX_TEXTURE_EDGE) return FE_ERR_INVALID;
    b = fe_gpu_block(im->format);
    if (!b.bytes) return FE_ERR_UNSUPPORTED;
    w = (im->w+b.w-1U)/b.w*b.w;
    h = (im->h+b.h-1U)/b.h*b.h;
    if (w > FE_MAX_TEXTURE_EDGE || h > FE_MAX_TEXTURE_EDGE) return FE_ERR_UNSUPPORTED;
    im->w = w;
    im->h = h;
    return FE_OK;
}

fb_i32 fe_gpu_caps(fe_host_h h, fe_gpu_caps_t *out) {
    fb_u8 req[4], rsp[12];
    fb_i32 n;
    if (!out) return FE_ERR_INVALID;
    fb_mem_zero(out,sizeof(*out));
    fb_wr_u32(req,FE_HOST_CAPS_GPU);
    n = fe_sys(h,FE_SYS_HOST_CAPS,req,4,rsp,12);
    if (n < 0) return n;
    if (n != 12) return FE_ERR_INVALID;
    out->granted = fb_rd_u32(rsp);
    out->max_edge = fb_rd_u32(rsp+4);
    out->features = fb_rd_u32(rsp+8);
    return FE_OK;
}

fb_i32 fe_gpu_format(const fe_gpu_caps_t *caps, fb_u32 format, fe_gpu_format_t *info) {
    fb_u32 granted;
    if (!info) return FE_ERR_INVALID;
    fb_mem_zero(info,sizeof(*info));
    if (!caps) return FE_ERR_INVALID;
    granted = caps->granted;
    if (!(granted & FE_COPROC_TARGET) || format >= FE_FORMAT_COUNT ||
        (format == FE_FORMAT_RGBA32F && !(caps->features & FE_GPU_FLOAT32)) ||
        (format && !(granted & FE_COPROC_FORMATS))) return FE_ERR_UNSUPPORTED;
    if (format >= FE_FORMAT_COLOR_COUNT) {
        fb_u32 feature = format < FE_FORMAT_ASTC_4X4 ? FE_GPU_BC : FE_GPU_ASTC;
        if (!(caps->features & feature) || !(granted & FE_COPROC_COPY)) return FE_ERR_UNSUPPORTED;
        info->block = fe_gpu_block(format);
        info->uses = FE_IMAGE_SAMPLE | FE_IMAGE_LINEAR | FE_IMAGE_COPY;
        if (granted & FE_COPROC_LAYERS) info->uses |= FE_IMAGE_LAYERS;
        if (granted & FE_COPROC_LEVELS) info->uses |= FE_IMAGE_LEVELS;
        info->sample_counts = 1;
        return FE_OK;
    }
    info->block = fe_gpu_block(format);
    info->uses = FE_IMAGE_SAMPLE | FE_IMAGE_LINEAR | FE_IMAGE_COLOR | FE_IMAGE_BLEND;
    if (granted & FE_COPROC_COPY) info->uses |= FE_IMAGE_COPY;
    if (granted & FE_COPROC_LAYERS) info->uses |= FE_IMAGE_LAYERS;
    if (granted & FE_COPROC_LEVELS) info->uses |= FE_IMAGE_LEVELS;
    if (granted & FE_COPROC_SAMPLED_DEPTH) info->uses |= FE_IMAGE_SAMPLED_DEPTH;
    if (granted & FE_COPROC_MESH_TARGET) info->uses |= FE_IMAGE_MESH_TARGET;
    if ((granted & FE_COPROC_PROGRAM) &&
        (format == FE_FORMAT_RGBA8 || format == FE_FORMAT_RGBA16F || format == FE_FORMAT_RGBA32F))
        info->uses |= FE_IMAGE_STORAGE;
    info->sample_counts = (granted & FE_COPROC_FORMATS) && format != FE_FORMAT_RGBA32F ? 5U : 1U;
    return FE_OK;
}

fb_u32 fe_gpu_image_bytes(fb_u32 format, fb_u32 samples, fb_u32 w, fb_u32 h) {
    fe_gpu_block_t b = fe_gpu_block(format);
    fb_u32 stride = b.bytes;
    if (!stride || !w || !h || w > FE_MAX_TEXTURE_EDGE || h > FE_MAX_TEXTURE_EDGE ||
        (samples != 1U && samples != 4U)) return 0;
    if (format >= FE_FORMAT_RGBA32F && samples != 1U) return 0;
    w = (w+b.w-1U)/b.w;
    h = (h+b.h-1U)/b.h;
    if (samples == 4U) stride *= 5U; /* retained samples plus their resolve */
    return w*h <= 0xffffffffU/stride ? w*h*stride : 0;
}

fb_u32 fe_gpu_levels(fb_u32 w, fb_u32 h) {
    fb_u32 dim = w > h ? w : h, n = 0;
    if (!w || !h || dim > FE_MAX_TEXTURE_EDGE) return 0;
    while (dim) { ++n; dim >>= 1; }
    return n;
}

static fb_u32 mip_size(fb_u32 x, fb_u32 level) {
    x >>= level;
    return x ? x : 1U;
}

fb_u32 fe_gpu_chain_bytes(fb_u32 format, fb_u32 w, fb_u32 h, fb_u32 levels) {
    fb_u32 i, total = 0;
    if (!levels || levels > fe_gpu_levels(w,h)) return 0;
    for (i=0; i<levels; ++i) {
        fb_u32 n = fe_gpu_image_bytes(format,1,mip_size(w,i),mip_size(h,i));
        if (!n || n > 0xffffffffU-total) return 0;
        total += n;
    }
    return total;
}

fb_u32 fe_gpu_layer_bytes(fb_u32 format, fb_u32 w, fb_u32 h, fb_u32 levels,
                          fb_u32 kind, fb_u32 layers) {
    fb_u32 i, total = 0, volume = kind == FE_IMAGE_VOLUME;
    fb_u32 dim = volume && layers > w ? layers : w;
    if (!w || !kind || kind > FE_IMAGE_VOLUME || !layers || layers > 16383U ||
        (kind == FE_IMAGE_CUBE && (w != h || layers%6U)) ||
        !levels || levels > fe_gpu_levels(dim,h)) return 0;
    for (i=0; i<levels; ++i) {
        fb_u32 n = fe_gpu_image_bytes(format,1,mip_size(w,i),mip_size(h,i));
        fb_u32 d = volume ? mip_size(layers,i) : layers;
        if (!n || n > (0xffffffffU-total)/d) return 0;
        total += n*d;
    }
    return total;
}

fb_u32 fe_gpu_depth_bytes(fb_u32 w, fb_u32 h, fb_u32 layers, fb_u32 retain) {
    fb_u32 stride = retain == FE_RETAIN_D16 ? 2U : 4U;
    if ((retain != FE_RETAIN_D16 && retain != FE_RETAIN_D32) ||
        !w || !h || w > FE_MAX_TEXTURE_EDGE || h > FE_MAX_TEXTURE_EDGE ||
        !layers || layers > 16383U || w > 0xffffffffU/stride/h/layers) return 0;
    return w*h*layers*stride;
}

fb_i32 fe_gpu_plan(const fe_gpu_caps_t *caps, const fe_gpu_image_t *im,
                   const fe_gpu_layout_t *layout, fe_gpu_plan_t *out) {
    fe_gpu_format_t info;
    fb_u32 uses, bytes = 0, depth = 0, kind, layers, samples, granted;
    if (!out) return FE_ERR_INVALID;
    out->bytes = out->uses = 0;
    if (!caps || !im || !layout || !im->w || !im->h || !im->levels) return FE_ERR_INVALID;
    granted = caps->granted;
    kind = layout->kind;
    layers = layout->layers;
    samples = layout->samples;
    if (!layers || (!kind && layers != 1U) || kind > FE_IMAGE_VOLUME ||
        layout->separate > 1U || (layout->separate && samples != 4U) ||
        layout->retain > FE_RETAIN_D16) return FE_ERR_INVALID;
    if (im->w > caps->max_edge || im->h > caps->max_edge || !(granted & FE_COPROC_TARGET))
        return FE_ERR_UNSUPPORTED;
    if (kind) {
        if (!(granted & FE_COPROC_LAYERS)) return FE_ERR_UNSUPPORTED;
        if (kind == FE_IMAGE_VOLUME) {
            if (layers > 2048U || im->w > 2048U || im->h > 2048U) return FE_ERR_UNSUPPORTED;
        } else if (layers > 256U) return FE_ERR_UNSUPPORTED;
    }
    if (im->levels > 1U && !(granted & FE_COPROC_LEVELS)) return FE_ERR_UNSUPPORTED;
    if (samples != 1U && (kind || im->levels != 1U || layout->retain))
        return FE_ERR_UNSUPPORTED;
    if (layout->retain) {
        if (!(granted & FE_COPROC_SAMPLED_DEPTH) || im->levels != 1U) return FE_ERR_UNSUPPORTED;
        depth = fe_gpu_depth_bytes(im->w,im->h,layers,layout->retain);
        if (!depth) return FE_ERR_INVALID;
    }
    if (im->format == FE_FORMAT_DEPTH_ONLY) {
        if (!depth) return FE_ERR_INVALID;
        if (kind > FE_IMAGE_ARRAY || !(granted & FE_COPROC_MESH_TARGET)) return FE_ERR_UNSUPPORTED;
        uses = FE_IMAGE_SAMPLED_DEPTH | FE_IMAGE_MESH_TARGET;
        if (kind) uses |= FE_IMAGE_LAYERS;
    } else {
        if (fe_gpu_format(caps,im->format,&info) ||
            (samples != 1U && samples != 4U) || !(info.sample_counts & samples) ||
            (kind && depth)) return FE_ERR_UNSUPPORTED;
        if (!(info.uses & FE_IMAGE_COLOR) &&
            ((kind && kind != FE_IMAGE_ARRAY) || depth || im->w%info.block.w || im->h%info.block.h))
            return FE_ERR_UNSUPPORTED;
        uses = info.uses;
        if (!kind) uses &= ~FE_IMAGE_LAYERS;
        if (!depth) uses &= ~FE_IMAGE_SAMPLED_DEPTH;
        if (im->levels == 1U) uses &= ~FE_IMAGE_LEVELS;
        if (kind || samples != 1U) uses &= ~FE_IMAGE_STORAGE;
        if (layout->separate) {
            uses &= ~(FE_IMAGE_SAMPLE | FE_IMAGE_LINEAR | FE_IMAGE_COPY);
            bytes = fe_gpu_image_bytes(im->format,1,im->w,im->h);
            if (bytes > 0xffffffffU/4U) return FE_ERR_INVALID;
            bytes *= 4U;
        } else if (kind) {
            bytes = fe_gpu_layer_bytes(im->format,im->w,im->h,im->levels,kind,layers);
        } else if (samples == 4U) {
            bytes = fe_gpu_image_bytes(im->format,samples,im->w,im->h);
        } else bytes = fe_gpu_chain_bytes(im->format,im->w,im->h,im->levels);
        if (!bytes || bytes > 0xffffffffU-depth) return FE_ERR_INVALID;
    }
    out->uses = uses;
    out->bytes = bytes+depth;
    return FE_OK;
}

static int image_valid(fb_u32 id, fb_u32 w, fb_u32 h, fb_u32 format) {
    fe_gpu_block_t block = fe_gpu_block(format);
    return id && fe_gpu_image_bytes(format,1,w,h) && !(w%block.w) && !(h%block.h);
}

static int sampled_image_valid(fb_u32 id, fb_u32 w, fb_u32 h, fb_u32 format,
                               fb_u32 levels, fb_u32 layers) {
    return image_valid(id,w,h,format) && (layers ?
        fe_gpu_layer_bytes(format,w,h,levels,FE_IMAGE_ARRAY,layers) :
        fe_gpu_chain_bytes(format,w,h,levels));
}

fb_i32 fe_cmd_gpu_image_layers(fe_cmd_ring_t *r, const fe_gpu_image_t *im, fb_u32 layers) {
    fb_u8 p[24];
    if (!im || !sampled_image_valid(im->id,im->w,im->h,im->format,im->levels,layers))
        return invalid_ring(r,FE_RING_INVALID);
    fb_wr_u32(p,im->id);
    fb_wr_u32(p+4,im->w);
    fb_wr_u32(p+8,im->h);
    fb_wr_u32(p+12,im->format);
    fb_wr_u32(p+16,im->levels);
    fb_wr_u32(p+20,layers);
    return fe_cmd_ring_push(r,FE_CMD_GPU_IMAGE,0,p,!layers && im->levels==1U ? 16U : 24U);
}

fb_i32 fe_cmd_gpu_image(fe_cmd_ring_t *r, const fe_gpu_image_t *im) {
    return fe_cmd_gpu_image_layers(r,im,0);
}

fb_i32 fe_cmd_gpu_scene(fe_cmd_ring_t *r, fb_u32 lights, fb_u32 shadow_atlas,
                        fb_u32 irradiance_vol, fb_u32 reflections) {
    fb_u8 p[16];
    fb_wr_u32(p,lights);
    fb_wr_u32(p+4,shadow_atlas);
    fb_wr_u32(p+8,irradiance_vol);
    fb_wr_u32(p+12,reflections);
    return fe_cmd_ring_push(r,FE_CMD_GPU_SCENE,0,p,sizeof(p));
}

static int slice_valid(fb_u32 layout, fb_u32 w, fb_u32 h, fb_u32 shape) {
    fb_u32 level = (layout>>16)&15U, last = layout>>20;
    fb_u32 kind = shape>>30, layers = (shape>>16)&16383U;
    fb_u32 planes = kind == FE_IMAGE_VOLUME ? mip_size(layers,level) : layers;
    if ((layout&255U) == FE_FORMAT_DEPTH_ONLY)
        return kind == FE_IMAGE_ARRAY && (shape&65535U) < layers && !level && !last &&
            ((layout>>8)&63U) == 1U && fe_gpu_depth_bytes(w,h,layers,(layout>>14)&3U);
    return (layout&255U) < FE_FORMAT_COLOR_COUNT && ((layout>>8)&255U) == 1U && level <= last && (shape&65535U) < planes &&
        fe_gpu_layer_bytes(layout&255U,w,h,last+1,kind,layers);
}

/* Typed layout after the load byte: format:8, samples:6, depth:2,
 * level:4, last:4. Depth 0 is transient, 1 retains D32 and 2 retains D16. */
static int target_valid(fb_u32 layout, fb_u32 w, fb_u32 h) {
    fb_u32 level = (layout>>16)&15U, last = layout>>20;
    fb_u32 depth = (layout>>14)&3U, samples = (layout>>8)&63U;
    if (depth && (depth == 3U || samples != 1U || last)) return 0;
    if ((layout&255U) == FE_FORMAT_DEPTH_ONLY)
        return depth && !level && w && h && w <= FE_MAX_TEXTURE_EDGE && h <= FE_MAX_TEXTURE_EDGE;
    if ((layout&255U) >= FE_FORMAT_COLOR_COUNT) return 0;
    if (!last) return !level && fe_gpu_image_bytes(layout&255U,samples,w,h);
    return samples == 1U && level <= last && fe_gpu_chain_bytes(layout&255U,w,h,last+1);
}

static int store_valid(fb_u32 src, fb_u32 dst, fb_u32 control) {
    fb_u32 op = control&255U, level = (control>>8)&255U, plane = control>>16;
    if (op < FE_STORE_RESOLVE) return !dst && !(control>>8);
    return op <= FE_STORE_RESOLVE_KEEP && src != dst && dst && level < 16U && plane < 16383U;
}

static fb_i32 target_record(fe_cmd_ring_t *r, fb_u32 id, fb_u32 w, fb_u32 h,
                            fb_u32 layout, fb_u32 load, const float *clear, fb_u32 batches,
                            fb_u32 shape, const fe_gpu_store_t *store) {
    fb_u8 p[44];
    fb_u32 i;
    if (!id || !(shape ? slice_valid(layout,w,h,shape) : target_valid(layout,w,h)) ||
        (batches > FE_LAB_MAX_COMMANDS && batches != FE_TARGET_MORE) || load > FE_TARGET_LOAD ||
        (load && clear)) return invalid_ring(r,FE_RING_INVALID);
    fb_wr_u32(p,id);
    fb_wr_u32(p+4,w);
    fb_wr_u32(p+8,h);
    fb_wr_u32(p+12,load | (layout<<8));
    for (i=0; i<4U; ++i) {
        float channel = clear ? clear[i] : 0.0f;
        fb_wr_f32(p+16+i*4U,channel);
        if ((fb_rd_u32(p+16+i*4U)&0x7f800000U) == 0x7f800000U ||
            ((layout&255U)!=FE_FORMAT_RGBA32F && (channel < -65504.0f || channel > 65504.0f)))
            return invalid_ring(r,FE_RING_INVALID);
    }
    if (batches || shape || store) fb_wr_u32(p+32,batches);
    if (shape) fb_wr_u32(p+36,shape);
    if (store) {
        fb_u32 control = store->op | (store->level<<8) | (store->plane<<16);
        if (store->op > FE_STORE_RESOLVE_KEEP || store->level >= 16U || store->plane >= 16383U ||
            !store_valid(id,store->id,control)) return invalid_ring(r,FE_RING_INVALID);
        fb_wr_u32(p+36,store->id);
        fb_wr_u32(p+40,control);
    }
    return fe_cmd_ring_push(r,FE_CMD_GPU_TARGET,0,p,store ? 44U : shape ? 40U : batches ? 36U : 32U);
}

fb_i32 fe_cmd_gpu_target(fe_cmd_ring_t *r, fb_u32 id, fb_u32 w, fb_u32 h,
                         fb_u32 format, fb_u32 samples, fb_u32 load, const float *clear) {
    if (format >= FE_FORMAT_COLOR_COUNT || samples > 63U) return invalid_ring(r,FE_RING_INVALID);
    return target_record(r,id,w,h,format | (samples<<8),load,clear,0,0,0);
}

fb_i32 fe_cmd_gpu_depth_target(fe_cmd_ring_t *r, fb_u32 id, fb_u32 w, fb_u32 h,
                               fb_u32 format, fb_u32 depth, fb_u32 load, const float *clear) {
    if (format >= FE_FORMAT_COLOR_COUNT || depth > FE_DEPTH_D16) return invalid_ring(r,FE_RING_INVALID);
    return target_record(r,id,w,h,format | (1U<<8) | ((depth+1U)<<14),load,clear,0,0,0);
}

fb_i32 fe_cmd_gpu_level(fe_cmd_ring_t *r, const fe_gpu_image_t *image, fb_u32 level,
                        fb_u32 load, const float *clear) {
    fb_u32 layout;
    if (!image || image->format >= FE_FORMAT_COLOR_COUNT || level >= image->levels ||
        image->levels > fe_gpu_levels(image->w,image->h)) return invalid_ring(r,FE_RING_INVALID);
    layout = image->format | (1U<<8) | (level<<16) | ((image->levels-1U)<<20);
    return target_record(r,image->id,image->w,image->h,layout,load,clear,0,0,0);
}

fb_i32 fe_cmd_gpu_msaa(fe_cmd_ring_t *r, const fe_gpu_image_t *image, fb_u32 batches,
                       fb_u32 load, const float *clear, const fe_gpu_store_t *store) {
    if (!image || image->levels != 1U || image->format >= FE_FORMAT_COLOR_COUNT || !store)
        return invalid_ring(r,FE_RING_INVALID);
    return target_record(r,image->id,image->w,image->h,image->format|(4U<<8),
                         load,clear,batches,0,store);
}

fb_i32 fe_cmd_gpu_mesh_target(fe_cmd_ring_t *r, const fe_gpu_image_t *image, fb_u32 batches,
                              fb_u32 level, fb_u32 samples, fb_u32 retain,
                              fb_u32 load, const float *clear) {
    fb_u32 layout;
    if (!image || !batches || samples > 63U ||
        retain > FE_RETAIN_D16 ||
        (image->format == FE_FORMAT_DEPTH_ONLY ? (clear || batches == FE_TARGET_MORE) :
         image->format >= FE_FORMAT_COLOR_COUNT) ||
        level >= image->levels || image->levels > fe_gpu_levels(image->w,image->h))
        return invalid_ring(r,FE_RING_INVALID);
    layout = image->format | (samples<<8) | (retain<<14) | (level<<16) | ((image->levels-1U)<<20);
    return target_record(r,image->id,image->w,image->h,layout,load,clear,batches,0,0);
}

fb_i32 fe_cmd_gpu_slice(fe_cmd_ring_t *r, const fe_gpu_image_t *image, fb_u32 kind, fb_u32 layers,
                        fb_u32 plane, fb_u32 level, fb_u32 batches, fb_u32 load, const float *clear) {
    fb_u32 layout, shape;
    if (!image || image->format >= FE_FORMAT_COLOR_COUNT || level >= image->levels || image->levels > 15U ||
        !kind || kind > FE_IMAGE_VOLUME || layers > 16383U || plane >= layers) return invalid_ring(r,FE_RING_INVALID);
    shape = (kind<<30) | (layers<<16) | plane;
    layout = image->format | (1U<<8) | (level<<16) | ((image->levels-1U)<<20);
    return target_record(r,image->id,image->w,image->h,layout,load,clear,batches,shape,0);
}

fb_i32 fe_cmd_gpu_depth_slice(fe_cmd_ring_t *r, const fe_gpu_image_t *image, fb_u32 layers,
                              fb_u32 plane, fb_u32 batches, fb_u32 retain, fb_u32 load) {
    fb_u32 shape, layout;
    if (!image || image->format != FE_FORMAT_DEPTH_ONLY || image->levels != 1U ||
        !batches || batches == FE_TARGET_MORE || retain > FE_RETAIN_D16 ||
        layers > 16383U || plane >= layers) return invalid_ring(r,FE_RING_INVALID);
    shape = (FE_IMAGE_ARRAY<<30) | (layers<<16) | plane;
    layout = image->format | (1U<<8) | (retain<<14);
    return target_record(r,image->id,image->w,image->h,layout,load,0,batches,shape,0);
}

static int view_rect(fb_u32 origin, fb_u32 extent) {
    fb_u32 w = extent & 65535U, h = extent >> 16;
    if (!extent) return !origin;
    return w && h && (origin & 65535U)+w <= FE_MAX_TEXTURE_EDGE &&
        (origin >> 16)+h <= FE_MAX_TEXTURE_EDGE;
}

static int write_rect(fb_u8 *p, const fe_gpu_rect_t *r) {
    if (!r) { fb_mem_zero(p,8); return 1; }
    if (!r->w || !r->h || r->w > FE_MAX_TEXTURE_EDGE || r->h > FE_MAX_TEXTURE_EDGE ||
        r->x > FE_MAX_TEXTURE_EDGE-r->w || r->y > FE_MAX_TEXTURE_EDGE-r->h) return 0;
    fb_wr_u32(p,r->x | (r->y<<16));
    fb_wr_u32(p+4,r->w | (r->h<<16));
    return 1;
}

static int query_shape(fb_u32 tag, fb_u32 flags, fb_u32 id, fb_u32 offset) {
    return flags && !(flags & ~(FE_QUERY_TIME | FE_QUERY_VISIBILITY)) &&
        (tag || (id && flags == FE_QUERY_VISIBILITY)) &&
        (id ? ((flags & FE_QUERY_VISIBILITY) && !(offset & 7U)) : !offset);
}

fb_i32 fe_cmd_gpu_query(fe_cmd_ring_t *r, fb_u32 tag, fb_u32 flags, fb_u32 id, fb_u32 offset) {
    fb_u8 p[16];
    if (!query_shape(tag,flags,id,offset)) return invalid_ring(r,FE_RING_INVALID);
    fb_wr_u32(p,tag);
    fb_wr_u32(p+4,flags);
    fb_wr_u32(p+8,id);
    fb_wr_u32(p+12,offset);
    return fe_cmd_ring_push(r,FE_CMD_GPU_QUERY,0,p,sizeof(p));
}

static int blend_valid(const fb_u8 *b) {
    if (!b[2]) return !b[0] && !b[1];
    if (b[2] >= FE_BLEND_MIN)
        return b[2] <= FE_BLEND_MAX && b[0] == FE_FACTOR_ONE && b[1] == FE_FACTOR_ONE;
    return b[0] <= FE_FACTOR_SRC_ALPHA_SATURATED && b[1] <= FE_FACTOR_SRC_ALPHA_SATURATED;
}

/* Mask, RGB factors, alpha factors, two operations. Source occupies the low nibble. */
static int color_valid(const fb_u8 *s) {
    fb_u8 rgb[3], alpha[3];
    rgb[0] = s[1]&15U; rgb[1] = s[1]>>4; rgb[2] = s[3]&15U;
    alpha[0] = s[2]&15U; alpha[1] = s[2]>>4; alpha[2] = s[3]>>4;
    return s[0] <= 15U && (!rgb[2] == !alpha[2]) && blend_valid(rgb) && blend_valid(alpha);
}

static int state_valid(const fb_u8 *s) {
    float f[5];
    fb_u32 i;
    if (s[0] > FE_DEPTH_D24S8 || s[1] > FE_CMP_ALWAYS || s[2] > 1 || s[3] > 15 ||
        !read_floats(s+24,f,5) || f[0] < 0 || f[0] > 1) return 0;
    if (s[0] == FE_DEPTH_D24S8) {
        for (i=4; i<12; ++i) if (s[i] > 7U) return 0;
    } else if (fb_rd_u32(s+4) || fb_rd_u32(s+8) || fb_rd_u16(s+12) || fb_rd_u16(s+20)) return 0;
    return ((s[16] == 0) == (s[19] == 0)) && blend_valid(s+14) && blend_valid(s+17);
}

void fe_gpu_state_init(fe_gpu_state_t *s) {
    fb_mem_zero(s,sizeof(*s));
    s->compare = FE_CMP_LESS;
    s->depth_write = 1;
    s->color_mask = 15;
    s->clear_depth = 1;
    s->clear_rgba8 = 0xff000000U;
}

static void write_face(fb_u8 *p, const fe_stencil_face_t *face) {
    p[0] = face->compare;
    p[1] = face->fail;
    p[2] = face->depth_fail;
    p[3] = face->pass;
}

static void write_blend(fb_u8 *p, const fe_blend_t *b) {
    p[0] = b->src;
    p[1] = b->dst;
    p[2] = b->op;
}

fb_i32 fe_cmd_gpu_color_state(fe_cmd_ring_t *r, const fe_gpu_rect_t *viewport,
                              const fe_gpu_rect_t *scissor, float lo, float hi,
                              const fe_gpu_state_t *state, const fe_gpu_color_t *extra, fb_u32 count) {
    fb_u8 p[24+FE_GPU_STATE_BYTES+4*(FE_COLOR_TARGETS-1)], *s = p+24;
    fb_u32 i;
    if (count >= FE_COLOR_TARGETS || (count && (!state || !extra))) return invalid_ring(r,FE_RING_INVALID);
    if (!write_rect(p,viewport) || !write_rect(p+8,scissor) ||
        !(lo >= 0 && lo <= hi && hi <= 1)) return invalid_ring(r,FE_RING_INVALID);
    fb_wr_f32(p+16,lo);
    fb_wr_f32(p+20,hi);
    if (!state) return fe_cmd_ring_push(r,FE_CMD_GPU_VIEW,0,p,24);
    s[0] = state->format;
    s[1] = state->compare;
    s[2] = state->depth_write;
    s[3] = state->color_mask;
    write_face(s+4,&state->front);
    write_face(s+8,&state->back);
    s[12] = state->read_mask;
    s[13] = state->write_mask;
    write_blend(s+14,&state->rgb);
    write_blend(s+17,&state->alpha);
    s[20] = state->reference;
    s[21] = state->clear_stencil;
    s[22] = (fb_u8)state->depth_bias;
    s[23] = (fb_u8)state->depth_bias_slope;
    fb_wr_f32(s+24,state->clear_depth);
    for (i=0; i<4; ++i) fb_wr_f32(s+28+i*4,state->constant[i]);
    fb_wr_u32(s+44,state->clear_rgba8);
    if (!state_valid(s)) return invalid_ring(r,FE_RING_INVALID);
    for (i=0; i<count; ++i) {
        const fe_blend_t *rgb = &extra[i].rgb, *alpha = &extra[i].alpha;
        fb_u8 *out = s+FE_GPU_STATE_BYTES+i*4U;
        if ((rgb->src|rgb->dst|rgb->op|alpha->src|alpha->dst|alpha->op) > 15)
            return invalid_ring(r,FE_RING_INVALID);
        out[0] = extra[i].color_mask;
        out[1] = (fb_u8)(rgb->src | (rgb->dst<<4));
        out[2] = (fb_u8)(alpha->src | (alpha->dst<<4));
        out[3] = (fb_u8)(rgb->op | (alpha->op<<4));
        if (!color_valid(out)) return invalid_ring(r,FE_RING_INVALID);
    }
    return fe_cmd_ring_push(r,FE_CMD_GPU_VIEW,0,p,24U+FE_GPU_STATE_BYTES+4U*count);
}

fb_i32 fe_cmd_gpu_state(fe_cmd_ring_t *r, const fe_gpu_rect_t *viewport,
                        const fe_gpu_rect_t *scissor, float lo, float hi, const fe_gpu_state_t *state) {
    return fe_cmd_gpu_color_state(r,viewport,scissor,lo,hi,state,0,0);
}

fb_i32 fe_cmd_gpu_view(fe_cmd_ring_t *r, const fe_gpu_rect_t *viewport,
                       const fe_gpu_rect_t *scissor, float lo, float hi) {
    return fe_cmd_gpu_state(r,viewport,scissor,lo,hi,0);
}

/* Blits are ordinary clip triangles. The viewport selects destination pixels.
 * Clamp at the image edge, keeping the source rectangle's actual neighbours. */
static fb_i32 blit_view(fe_cmd_ring_t *r, const fe_gpu_image_t *src, fb_u32 level,
                        const fe_gpu_rect_t *from, const fe_gpu_rect_t *to, fb_u32 flags,
                        fb_u32 shape, float z) {
    fb_u8 p[16+3*36];
    fb_u32 w, h, i;
    float u = 0, v = 0, du = 1, dv = 1;
    if (!src || !src->id || level >= src->levels ||
        (flags & ~(FE_BLIT_NEAREST|FE_BLIT_FLIP_X|FE_BLIT_FLIP_Y))) return invalid_ring(r,FE_RING_INVALID);
    w = mip_size(src->w,level);
    h = mip_size(src->h,level);
    if (from) {
        if (!from->w || !from->h || from->w > w || from->h > h ||
            from->x > w-from->w || from->y > h-from->h) return invalid_ring(r,FE_RING_INVALID);
        u = (float)from->x/(float)w;
        v = (float)from->y/(float)h;
        du = (float)from->w/(float)w;
        dv = (float)from->h/(float)h;
    }
    if (flags & FE_BLIT_FLIP_X) { u += du; du = -du; }
    if (flags & FE_BLIT_FLIP_Y) { v += dv; dv = -dv; }
    if (to && fe_cmd_gpu_view(r,to,0,0,1)) return fail_ring(r);
    fb_mem_zero(p,sizeof(p));
    fb_wr_u32(p,src->id);
    fb_wr_u32(p+4,FE_TRI_CLIP | FE_TRI_CLAMP | FE_TRI_WRITE_ALPHA | FE_TRI_LEVEL(level) |
              (shape ? FE_TRI_SLICE : 0U) | (flags & FE_BLIT_NEAREST));
    fb_wr_u32(p+8,3);
    fb_wr_u32(p+12,shape);
    for (i=0; i<3U; ++i) {
        fb_u8 *a = p+16+36*i;
        fb_wr_f32(a,i == 1U ? 3.0f : -1.0f);
        fb_wr_f32(a+4,i == 2U ? -3.0f : 1.0f);
        fb_wr_f32(a+12,1);
        fb_wr_f32(a+16,i == 1U ? u+2*du : u);
        fb_wr_f32(a+20,i == 2U ? v+2*dv : v);
        fb_wr_f32(a+24,z);
        fb_wr_u32(a+32,0xffffffffU);
    }
    return fe_cmd_ring_push(r,FE_CMD_DRAW_DYNAMIC_TRIS,0,p,sizeof(p));
}

fb_i32 fe_cmd_gpu_blit(fe_cmd_ring_t *r, const fe_gpu_image_t *src, fb_u32 level,
                       const fe_gpu_rect_t *from, const fe_gpu_rect_t *to, fb_u32 flags) {
    if (!src || !fe_gpu_chain_bytes(src->format,src->w,src->h,src->levels)) return invalid_ring(r,FE_RING_INVALID);
    return blit_view(r,src,level,from,to,flags,0,0);
}

static fb_i32 blit_plane(fe_cmd_ring_t *r, const fe_gpu_image_t *src, fb_u32 level,
                         const fe_gpu_rect_t *from, const fe_gpu_rect_t *to, fb_u32 flags,
                         fb_u32 kind, fb_u32 layers, fb_u32 plane, fb_u32 count) {
    fb_u32 shape = (kind<<30) | (layers<<16);
    float z = 0;
    if (kind == FE_IMAGE_VOLUME) z = ((float)plane+0.5f)/(float)count;
    else shape |= plane;
    return blit_view(r,src,level,from,to,flags,shape,z);
}

fb_i32 fe_cmd_gpu_blit_slice(fe_cmd_ring_t *r, const fe_gpu_image_t *src, fb_u32 kind, fb_u32 layers,
                             fb_u32 plane, fb_u32 level, const fe_gpu_rect_t *from,
                             const fe_gpu_rect_t *to, fb_u32 flags) {
    fb_u32 count;
    if (!src || level >= src->levels ||
        !fe_gpu_layer_bytes(src->format,src->w,src->h,src->levels,kind,layers)) return invalid_ring(r,FE_RING_INVALID);
    count = kind == FE_IMAGE_VOLUME ? mip_size(layers,level) : layers;
    if (plane >= count) return invalid_ring(r,FE_RING_INVALID);
    return blit_plane(r,src,level,from,to,flags,kind,layers,plane,count);
}

/* Finish the entire previous level before sampling it. A volume filters Z
 * at destination texel centres. Array and cube planes never mix. */
static fb_i32 image_mips(fe_cmd_ring_t *r, const fe_gpu_image_t *image, fb_u32 kind, fb_u32 layers) {
    fb_u32 i, plane;
    if (!image || image->levels < 2U) return invalid_ring(r,FE_RING_INVALID);
    for (i=1; i<image->levels; ++i) {
        fb_u32 count = kind == FE_IMAGE_VOLUME ? mip_size(layers,i) : layers;
        for (plane=0; plane<count; ++plane) {
            fb_i32 rc = kind ? fe_cmd_gpu_slice(r,image,kind,layers,plane,i,0,FE_TARGET_CLEAR,0)
                             : fe_cmd_gpu_level(r,image,i,FE_TARGET_CLEAR,0);
            if (rc) return rc;
            rc = kind ? blit_plane(r,image,i-1,0,0,0,kind,layers,plane,count)
                      : blit_view(r,image,i-1,0,0,0,0,0);
            if (rc) return rc;
        }
    }
    return FE_OK;
}

fb_i32 fe_cmd_gpu_mips(fe_cmd_ring_t *r, const fe_gpu_image_t *image) {
    return image_mips(r,image,0,1);
}

fb_i32 fe_cmd_gpu_layer_mips(fe_cmd_ring_t *r, const fe_gpu_image_t *image, fb_u32 kind, fb_u32 layers) {
    if (!kind || !layers) return invalid_ring(r,FE_RING_INVALID);
    return image_mips(r,image,kind,layers);
}

static int copy_shape(fb_u32 src, fb_u32 dst, fb_u32 from, fb_u32 to, fb_u32 w, fb_u32 h,
                      fb_u32 levels) {
    if (!dst && (!to || (levels>>8))) return 0;
    if (!src) return !dst && !from && !w && !h && !levels;
    if ((levels&255U) >= 15U || (levels>>8) >= 15U) return 0;
    return (src != dst || (levels&255U) != (levels>>8)) && w && h &&
        w <= FE_GPU_BUFFER_MAX_BYTES/4U/h;
}

static int box_valid(fb_u32 w, fb_u32 h, fb_u32 d, fb_u32 pitch) {
    fb_u32 pixels = pitch&65535U, rows = pitch>>16;
    return d && d <= 16383U && (!pixels || pixels >= w) && (!rows || rows >= h);
}

fb_i32 fe_cmd_gpu_copy_box(fe_cmd_ring_t *r, const fe_gpu_location_t *src,
                           const fe_gpu_location_t *dst, const fe_gpu_box_t *box) {
    fb_u8 p[40];
    fb_u32 levels, pitch;
    if (!src || !dst || !box || !src->id || src->level >= 15U || dst->level >= 15U ||
        src->z >= 16384U || dst->z >= 16384U || box->pixels_per_row > 65535U ||
        box->rows_per_layer > 65535U) return invalid_ring(r,FE_RING_INVALID);
    levels = src->level | (dst->level<<8);
    pitch = box->pixels_per_row | (box->rows_per_layer<<16);
    if (!copy_shape(src->id,dst->id,src->start,dst->start,box->w,box->h,levels) ||
        !box_valid(box->w,box->h,box->d,pitch) || (!dst->id && (dst->z || pitch))) return invalid_ring(r,FE_RING_INVALID);
    fb_wr_u32(p,src->id);
    fb_wr_u32(p+4,dst->id);
    fb_wr_u32(p+8,src->start);
    fb_wr_u32(p+12,dst->start);
    fb_wr_u32(p+16,box->w);
    fb_wr_u32(p+20,box->h);
    fb_wr_u32(p+24,levels);
    fb_wr_u32(p+28,src->z | (dst->z<<16));
    fb_wr_u32(p+32,box->d);
    fb_wr_u32(p+36,pitch);
    return fe_cmd_ring_push(r,FE_CMD_GPU_COPY,0,p,sizeof(p));
}

fb_i32 fe_cmd_gpu_copy_levels(fe_cmd_ring_t *r, fb_u32 src, fb_u32 dst, fb_u32 from, fb_u32 to,
                              fb_u32 width, fb_u32 height, fb_u32 src_level, fb_u32 dst_level) {
    fb_u8 p[28];
    fb_u32 levels = src_level | (dst_level<<8);
    if (src_level >= 15U || dst_level >= 15U ||
        !copy_shape(src,dst,from,to,width,height,levels)) return invalid_ring(r,FE_RING_INVALID);
    fb_wr_u32(p,src);
    fb_wr_u32(p+4,dst);
    fb_wr_u32(p+8,from);
    fb_wr_u32(p+12,to);
    fb_wr_u32(p+16,width);
    fb_wr_u32(p+20,height);
    fb_wr_u32(p+24,levels);
    return fe_cmd_ring_push(r,FE_CMD_GPU_COPY,0,p,levels ? 28U : 24U);
}

fb_i32 fe_cmd_gpu_copy(fe_cmd_ring_t *r, fb_u32 src, fb_u32 dst, fb_u32 from, fb_u32 to,
                       fb_u32 width, fb_u32 height) {
    return fe_cmd_gpu_copy_levels(r,src,dst,from,to,width,height,0,0);
}

fb_i32 fe_cmd_gpu_download(fe_cmd_ring_t *r, fb_u32 tag, fb_u32 src, fb_u32 from,
                           fb_u32 width, fb_u32 height) {
    if (!src) return invalid_ring(r,FE_RING_INVALID);
    return fe_cmd_gpu_copy(r,src,0,from,tag,width,height);
}

fb_i32 fe_cmd_gpu_fence(fe_cmd_ring_t *r, fb_u32 tag) {
    return fe_cmd_gpu_copy(r,0,0,0,tag,0,0);
}

fb_i32 fe_gpu_read(fe_host_h h, fb_u32 tag, fb_u32 offset, fb_u8 *dst, fb_u32 len) {
    fb_u8 req[8];
    if (!tag || !dst || !len || len > FE_MAX_RESPONSE) return FE_ERR_INVALID;
    fb_wr_u32(req,tag);
    fb_wr_u32(req+4,offset);
    return fe_sys(h,FE_SYS_GPU_READ,req,8,dst,len);
}

static int run_shape(fb_u32 dst, fb_u32 w, fb_u32 h, fb_u32 src, fb_u32 aux) {
    if (!dst) return !h && w <= FE_LAB_MAX_FRAME_INSTANCES;
    if (!w || dst == src || dst == aux) return 0;
    return h ? (w <= FE_MAX_TEXTURE_EDGE && h <= FE_MAX_TEXTURE_EDGE) :
        w <= FE_GPU_BUFFER_MAX_BYTES/4U;
}

static int arg_shape(fb_u32 id, fb_u32 off, fb_u32 size, fb_u32 dst) {
    return id && id != dst && !(off & 255U) && size &&
        gpu_range(id,FE_GPU_BUFFER_MAX_BYTES,off,size);
}

static int grid_shape(fb_u32 dst, fb_u32 z, fb_u32 src, fb_u32 aux, fb_u32 bytes) {
    return dst && dst != src && dst != aux &&
        !(z & ~(FE_GPU_GRID | FE_GPU_INDIRECT | 65535U)) &&
        (!(z & FE_GPU_INDIRECT) || bytes >= 12U);
}

/* Geometry is an optional suffix on a mesh invocation. The driver never
 * interprets a guest buffer as a native indirect command. */
static int geometry_ok(const fb_u8 *tail, fb_u32 prim, fb_u32 repeat, fb_u32 bytes) {
    fb_u32 first = fb_rd_u32(tail), count = fb_rd_u32(tail+4);
    fb_u32 step = fb_rd_u32(tail+8), last = fb_rd_u32(tail+12);
    fb_u32 width = (prim & FE_PRIM_PLAIN) ? 16U : 20U;
    if ((prim & ~255U) || (prim & 7U) > FE_PRIM_POINTS ||
        (prim & 48U) == 48U || !count) return 0;
    if (prim & FE_PRIM_LIST) {
        if (!step) step = width;
        return repeat && last && step >= width && !((step|first)&3U) &&
            first <= bytes && width <= bytes-first &&
            count-1U <= (bytes-first-width)/step;
    }
    return (!(prim & FE_PRIM_PLAIN) || !step) && first <= 0xffffffffU-count;
}

static int sampler_valid(fb_u32 s) {
    return s < 1024U && (s & 48U) != 48U && (s & 192U) != 192U &&
        (s >= FE_SAMPLE_COMPARE || !(s & FE_SAMPLE_ANISO4) || (s & FE_SAMPLE_LINEAR) == FE_SAMPLE_LINEAR);
}

fb_u32 fe_gpu_sampled(fb_u32 program, fb_u32 source, fb_u32 detail) {
    if (!program || program > FE_PROGRAM_MASK ||
        !sampler_valid(source) || !sampler_valid(detail)) return 0;
    return program | ((source&768U)<<4) | ((detail&768U)<<6) |
        ((source&255U)<<16) | ((detail&255U)<<24);
}

static int program_valid(fb_u32 word, fb_u32 src, fb_u32 aux) {
    fb_u32 a = FE_PROGRAM_SAMPLER(word,0), b = FE_PROGRAM_SAMPLER(word,1);
    return (!a || src) && (!b || aux) && fe_gpu_sampled(FE_PROGRAM_ID(word),a,b);
}

static fb_i32 gpu_invoke(fe_cmd_ring_t *r, fb_u32 program, fb_u32 dst, fb_u32 w, fb_u32 h,
                         fb_u32 src, fb_u32 aux, const float *args, const fe_gpu_range_t *root,
                         const fb_u8 *tail) {
    fb_u8 bytes[FE_GPU_RUN_BYTES+12U+16U];
    fb_u32 i, size = root ? 52U : 40U;
    if (!program_valid(program,src,aux) || !args) return invalid_ring(r,FE_RING_INVALID);
    if (h & FE_GPU_GRID) {
        if (tail || !grid_shape(dst,h,src,aux,root ? root->bytes : 0U)) return invalid_ring(r,FE_RING_INVALID);
    } else if (((w & FE_GPU_INDIRECT) && (!root || h || tail || w == FE_GPU_INDIRECT)) ||
               !run_shape(dst,w & ~FE_GPU_INDIRECT,tail ? 0U : h,src,aux)) return invalid_ring(r,FE_RING_INVALID);
    if (tail && (dst || !geometry_ok(tail,h,w,root ? root->bytes : 0U))) return invalid_ring(r,FE_RING_INVALID);
    fb_wr_u32(bytes, program);
    fb_wr_u32(bytes+4, dst);
    fb_wr_u32(bytes+8, w);
    fb_wr_u32(bytes+12, h);
    fb_wr_u32(bytes+16, src);
    fb_wr_u32(bytes+20, aux);
    for (i = 0; i < 4U; ++i) fb_wr_f32(bytes+24+4*i,args[i]);
    if (root) {
        if (!arg_shape(root->id,root->offset,root->bytes,dst)) return invalid_ring(r,FE_RING_INVALID);
        fb_wr_u32(bytes+40,root->id);
        fb_wr_u32(bytes+44,root->offset);
        fb_wr_u32(bytes+48,root->bytes);
    }
    if (tail) fb_mem_copy(bytes+size,tail,16U);
    return fe_cmd_ring_push(r, FE_CMD_GPU_RUN, 0, bytes, size+(tail ? 16U : 0U));
}

fb_i32 fe_cmd_gpu_grid(fe_cmd_ring_t *r, fb_u32 program, fb_u32 dst, const fb_u32 *groups,
                       fb_u32 flags, fb_u32 src, fb_u32 aux, const float *args,
                       const fe_gpu_range_t *root) {
    if (!groups || (flags & ~FE_GPU_INDIRECT) ||
        (groups[0] | groups[1] | groups[2]) > 65535U) return invalid_ring(r,FE_RING_INVALID);
    return gpu_invoke(r,program,dst,groups[0] | (groups[1]<<16),
                      groups[2] | FE_GPU_GRID | flags,src,aux,args,root,0);
}

fb_i32 fe_cmd_gpu_invoke(fe_cmd_ring_t *r, fb_u32 program, fb_u32 dst, fb_u32 w, fb_u32 h,
                         fb_u32 src, fb_u32 aux, const float *args, const fe_gpu_range_t *root) {
    if (h & FE_GPU_GRID) return invalid_ring(r,FE_RING_INVALID);
    return gpu_invoke(r,program,dst,w,h,src,aux,args,root,0);
}

fb_i32 fe_cmd_gpu_draw(fe_cmd_ring_t *r, fb_u32 program, fb_u32 repeat, fb_u32 primitive,
                       const fe_gpu_span_t *span, fb_u32 src, fb_u32 aux, const float *args,
                       const fe_gpu_range_t *root) {
    fb_u8 p[16];
    if (!span || (primitive & FE_PRIM_LIST)) return invalid_ring(r,FE_RING_INVALID);
    fb_wr_u32(p,span->first);
    fb_wr_u32(p+4,span->count);
    fb_wr_u32(p+8,(fb_u32)span->vertex_offset);
    fb_wr_u32(p+12,span->first_instance);
    return gpu_invoke(r,program,0,repeat,primitive,src,aux,args,root,p);
}

fb_i32 fe_cmd_gpu_pull(fe_cmd_ring_t *r, const fe_gpu_range_t *indices, fb_u32 width,
                       fb_u32 material, fb_u32 flags) {
    fb_u8 p[FE_DRAW_BATCH_HEADER_BYTES];
    if (indices && !indices->id) return invalid_ring(r,FE_RING_PULL_RANGE);
    fb_wr_u32(p,indices ? indices->id : 0U);
    fb_wr_u32(p+4,material);
    fb_wr_u32(p+8,flags);
    fb_wr_u32(p+12,indices ? indices->offset : 0U);
    fb_wr_u32(p+16,indices ? indices->bytes : 0U);
    fb_wr_u32(p+20,width);
    return fe_cmd_ring_push(r,FE_CMD_DRAW_INSTANCES,0,p,sizeof(p));
}

fb_i32 fe_cmd_gpu_draws(fe_cmd_ring_t *r, fb_u32 program, fb_u32 max_instances, fb_u32 primitive,
                        const fe_gpu_list_t *list, fb_u32 src, fb_u32 aux, const float *args,
                        const fe_gpu_range_t *root) {
    fb_u8 p[16];
    if (!list || !root || (primitive & FE_PRIM_LIST)) return invalid_ring(r,FE_RING_INVALID);
    fb_wr_u32(p,list->offset);
    fb_wr_u32(p+4,list->count);
    fb_wr_u32(p+8,list->stride);
    fb_wr_u32(p+12,list->max_elements);
    return gpu_invoke(r,program,0,max_instances,primitive|FE_PRIM_LIST,src,aux,args,root,p);
}

fb_i32 fe_cmd_gpu_run(fe_cmd_ring_t *r, fb_u32 program, fb_u32 dst, fb_u32 w, fb_u32 h,
                      fb_u32 src, fb_u32 aux, const float *args) {
    return fe_cmd_gpu_invoke(r,program,dst,w,h,src,aux,args,0);
}

static fb_i32 push_composite(fe_cmd_ring_t *r, const fe_surf_composite_t *c,
                             fb_u32 program, const float *args) {
    fb_u8 p[80];
    if (!c || !valid_surface_handle(c->handle) || !valid_surface_filter(c->filter) || !c->epoch ||
        !valid_surface_rect_u(c->src_x, c->src_y, c->src_w, c->src_h, FE_MAX_SURFACE_EDGE, FE_MAX_SURFACE_EDGE) ||
        !valid_surface_coord(c->dst_x) || !valid_surface_coord(c->dst_y) ||
        c->dst_w < 1U || c->dst_w > 32768U || c->dst_h < 1U || c->dst_h > 32768U ||
        !valid_surface_coord(c->clip_x) || !valid_surface_coord(c->clip_y) ||
        c->clip_w < 1U || c->clip_w > 32768U || c->clip_h < 1U || c->clip_h > 32768U) {
        return fail_ring(r);
    }
    fb_wr_u32(p, FE_SURF_ACT_COMPOSITE);
    fb_wr_u32(p + 4U, c->handle);
    fb_wr_u32(p + 8U, c->filter | (program << FE_SURF_PROGRAM_SHIFT));
    fb_wr_u32(p + 12U, c->epoch);
    fb_wr_u32(p + 16U, c->src_x);
    fb_wr_u32(p + 20U, c->src_y);
    fb_wr_u32(p + 24U, c->src_w);
    fb_wr_u32(p + 28U, c->src_h);
    fb_wr_u32(p + 32U, (fb_u32)c->dst_x);
    fb_wr_u32(p + 36U, (fb_u32)c->dst_y);
    fb_wr_u32(p + 40U, c->dst_w);
    fb_wr_u32(p + 44U, c->dst_h);
    fb_wr_u32(p + 48U, (fb_u32)c->clip_x);
    fb_wr_u32(p + 52U, (fb_u32)c->clip_y);
    fb_wr_u32(p + 56U, c->clip_w);
    fb_wr_u32(p + 60U, c->clip_h);
    if (program) {
        float checked[4];
        if (!args || program > FE_PROGRAM_MASK || c->filter > FE_SURF_FILTER_LINEAR)
            return fail_ring(r);
        write_floats(p + 64U, args, 4U);
        if (!read_floats(p + 64U, checked, 4U)) return fail_ring(r);
    }
    return fe_cmd_ring_push(r, FE_CMD_SURFACE, 0U, p, program ? 80U : 64U);
}

fb_i32 fe_cmd_push_surface_composite(fe_cmd_ring_t *r, const fe_surf_composite_t *c) {
    return push_composite(r, c, 0U, 0);
}

fb_i32 fe_cmd_push_surface_fragment(fe_cmd_ring_t *r, const fe_surf_composite_t *c,
                                    fb_u32 program, const float args[4]) {
    if (!program) return fail_ring(r);
    return push_composite(r, c, program, args);
}

fb_i32 fe_cmd_push_surface_destroy(fe_cmd_ring_t *r, fb_u32 handle) {
    fb_u8 p[8];
    if (!valid_surface_handle(handle)) return fail_ring(r);
    fb_wr_u32(p, FE_SURF_ACT_DESTROY);
    fb_wr_u32(p + 4U, handle);
    return fe_cmd_ring_push(r, FE_CMD_SURFACE, 0U, p, 8U);
}

int fe_surface_locate(fb_i32 px, fb_i32 py, const fe_surf_composite_t *c,
                      fb_u32 *out_x, fb_u32 *out_y) {
    fb_u32 dx, dy;
    if (!c || !out_x || !out_y ||
        !valid_surface_rect_u(c->src_x, c->src_y, c->src_w, c->src_h, FE_MAX_SURFACE_EDGE, FE_MAX_SURFACE_EDGE) ||
        !valid_surface_coord(c->dst_x) || !valid_surface_coord(c->dst_y) ||
        c->dst_w < 1U || c->dst_w > 32768U || c->dst_h < 1U || c->dst_h > 32768U ||
        !valid_surface_coord(c->clip_x) || !valid_surface_coord(c->clip_y) ||
        c->clip_w < 1U || c->clip_w > 32768U || c->clip_h < 1U || c->clip_h > 32768U) {
        return 0;
    }
    if (px < c->clip_x || px >= c->clip_x + (fb_i32)c->clip_w ||
        py < c->clip_y || py >= c->clip_y + (fb_i32)c->clip_h ||
        px < c->dst_x  || px >= c->dst_x  + (fb_i32)c->dst_w  ||
        py < c->dst_y  || py >= c->dst_y  + (fb_i32)c->dst_h) {
        return 0;
    }
    dx = (fb_u32)(px - c->dst_x);
    dy = (fb_u32)(py - c->dst_y);
    *out_x = c->src_x + (dx * c->src_w) / c->dst_w;
    *out_y = c->src_y + (dy * c->src_h) / c->dst_h;
    return 1;
}

fb_i32 fe_cmd_push_host_intent(fe_cmd_ring_t *r, fb_u32 intent,
                               const fb_u8 *body, fb_u32 body_len) {
    fb_u32 n;
    fb_u8 *dst;
    if (!r || r->overflow || r->pending || r->pending_update ||
        intent > FE_INTENT_PRINT_FGS1 || (body_len && !body) ||
        body_len > 2097152U || !fits(r, 8U + body_len)) {
        return fail_ring(r);
    }
    n = 8U + body_len;
    dst = r->buf + r->write_pos;
    envelope(dst, FE_CMD_HOST_INTENT, n);
    fb_wr_u32(dst + 8U, intent);
    fb_wr_u32(dst + 12U, body_len);
    if (body_len) fb_mem_copy(dst + 16U, body, body_len);
    fb_mem_zero(dst + 8U + n, padding(n));
    r->write_pos += 8U + n + padding(n);
    ++r->count;
    return FE_OK;
}

static int indexed_size_ok(fb_u32 id, fb_u32 w, fb_u32 h, fb_u32 palette_bytes) {
    return id && w && h && w <= FE_MAX_TEXTURE_EDGE && h <= FE_MAX_TEXTURE_EDGE &&
        (!palette_bytes || palette_bytes == FE_PALETTE_BYTES) &&
        w <= FE_MAX_TEX_UPLOAD_BYTES / 4U / h;
}

fb_i32 fe_cmd_push_tex_upload_indexed(fe_cmd_ring_t *r, fb_u32 id, fb_u32 w, fb_u32 h,
                                      const fb_u8 *palette, fb_u32 palette_bytes,
                                      const fb_u8 *indices, fb_u32 index_bytes) {
    fb_u8 *p;
    fb_u32 n;
    if (!r || r->pending || r->pending_update || !indices || (palette_bytes && !palette) ||
        !indexed_size_ok(id,w,h,palette_bytes) || index_bytes != w*h) return fail_ring(r);
    n = 16U + palette_bytes + index_bytes;
    if (!fits(r,n)) return fail_ring(r);
    p = r->buf+r->write_pos;
    envelope(p,FE_CMD_TEX_UPLOAD_INDEXED,n);
    fb_wr_u32(p+8,id);
    fb_wr_u32(p+12,w);
    fb_wr_u32(p+16,h);
    fb_wr_u32(p+20,palette_bytes);
    if (palette_bytes) fb_mem_copy(p+24,palette,palette_bytes);
    fb_mem_copy(p+24+palette_bytes,indices,index_bytes);
    fb_mem_zero(p+8+n,padding(n));
    r->write_pos += 8U+n+padding(n);
    ++r->count;
    return FE_OK;
}

void fe_write_vertex(fb_u8 *p, const fe_vtx_t *v) {
    write_floats(p, v->pos, 3);
    write_floats(p+12, v->normal, 3);
    write_floats(p+24, v->uv, 2);
    fb_wr_u32(p+32, v->color_rgba8);
}

void fe_read_vertex(const fb_u8 *p, fe_vtx_t *v) {
    read_floats(p, v->pos, 3);
    read_floats(p+12, v->normal, 3);
    read_floats(p+24, v->uv, 2);
    v->color_rgba8 = fb_rd_u32(p+32);
}

fb_i32 fe_draw_flags_valid(fb_u32 flags) {
    fb_u32 blend = flags & FE_DRAW_BLEND_MASK;
    if (flags & ~FE_DRAW_FLAGS_MASK) return 0;
    if ((flags & FE_DRAW_PIXEL_CENTER) && !(flags & FE_DRAW_SAMPLE4)) return 0;
    if (!blend) return !(flags & (FE_DRAW_ALWAYS | FE_DRAW_WRITE_DEPTH));
    return !(flags & FE_DRAW_PROGRAM_1);
}

int fe_cmd_instances_fit(const fe_cmd_ring_t *r, fb_u32 count) {
    return r && !r->overflow && !r->pending && !r->pending_update &&
        instance_count_ok(r, count) &&
        fits(r, FE_DRAW_BATCH_HEADER_BYTES + FE_DRAW_INSTANCE_BYTES*count);
}

fb_u8 *fe_cmd_reserve_draw_instances(fe_cmd_ring_t *r, fb_u32 mesh, fb_u32 tex,
                                    fb_u32 flags, fb_u32 layers, fb_u32 count) {
    fb_u8 *p;
    if (!mesh || !fe_draw_flags_valid(flags) || !fe_cmd_instances_fit(r, count)) {
        fail_ring(r);
        return 0;
    }
    p = r->buf + r->write_pos;
    fb_wr_u32(p+8, mesh);
    fb_wr_u32(p+12, tex);
    fb_wr_u32(p+16, flags);
    fb_wr_u32(p+20, layers);
    fb_wr_u32(p+24, count);
    fb_wr_u32(p+28, 0);
    r->pending = count;
    return p+FE_DRAW_BATCH_PREFIX_BYTES;
}

void fe_write_instance(fb_u8 *p, const fe_draw_instance_t *d) {
    write_floats(p, d->pos, 3);
    write_floats(p+12, d->rot, 4);
    write_floats(p+28, d->scale, 3);
    fb_wr_u32(p+40, d->tint_rgba8);
    fb_wr_u32(p+44, 0);
}

fb_i32 fe_cmd_commit_draw_instances(fe_cmd_ring_t *r) {
    fb_u32 n;
    if (!r || r->overflow || !instance_count_ok(r, r->pending)) return fail_ring(r);
    n = FE_DRAW_BATCH_HEADER_BYTES + FE_DRAW_INSTANCE_BYTES*r->pending;
    if (!fits(r, n)) return fail_ring(r);
    envelope(r->buf+r->write_pos, FE_CMD_DRAW_INSTANCES, n);
    r->write_pos += FE_CMD_HEADER_BYTES+n;
    r->instances += r->pending;
    r->pending = 0;
    ++r->count;
    return FE_OK;
}

fb_i32 fe_cmd_push_draw_instances(fe_cmd_ring_t *r, fb_u32 mesh, fb_u32 tex,
                                 fb_u32 flags, fb_u32 layers,
                                 const fe_draw_instance_t *instances, fb_u32 count) {
    fb_u8 *p;
    fb_u32 i;
    if (!instances) return fail_ring(r);
    p = fe_cmd_reserve_draw_instances(r, mesh, tex, flags, layers, count);
    if (!p) return FE_ERR_OVERFLOW;
    for (i = 0; i < count; ++i) {
        if (instances[i].pad0) return fail_ring(r);
        fe_write_instance(p + FE_DRAW_INSTANCE_BYTES*i, instances+i);
    }
    return fe_cmd_commit_draw_instances(r);
}

fb_i32 fe_cmd_push_draw_mesh(fe_cmd_ring_t *r, const fe_cmd_draw_mesh_t *d) {
    fe_draw_instance_t one;
    fb_u32 i;
    if (!d) return fail_ring(r);
    for (i = 0; i < 3; ++i) {
        one.pos[i] = d->pos[i];
        one.scale[i] = d->scale[i];
    }
    for (i = 0; i < 4; ++i) one.rot[i] = d->rot[i];
    one.tint_rgba8 = d->tint_rgba8;
    one.pad0 = d->pad0;
    return fe_cmd_push_draw_instances(r, d->mesh_id, d->tex_id, d->flags, d->layer_mask, &one, 1);
}

fb_i32 fe_cmd_push_camera(fe_cmd_ring_t *r, const fe_cmd_set_camera_t *c) {
    fb_u8 p[40];
    write_floats(p, c->pos, 3);
    fb_wr_f32(p+12, c->yaw);
    fb_wr_f32(p+16, c->pitch);
    fb_wr_f32(p+20, c->roll);
    fb_wr_f32(p+24, c->fov_deg);
    fb_wr_f32(p+28, c->near_z);
    fb_wr_f32(p+32, c->far_z);
    fb_wr_u32(p+36, c->flags);
    return fe_cmd_ring_push(r, FE_CMD_SET_CAMERA, 0, p, 40);
}

fb_i32 fe_cmd_push_ui(fe_cmd_ring_t *r, fb_u32 id, float value) {
    fb_u8 p[16];
    fb_wr_u32(p, id);
    fb_wr_u32(p+4, 1);
    fb_wr_u32(p+8, 4);
    fb_wr_f32(p+12, value);
    return fe_cmd_ring_push(r, FE_CMD_SET_UI_PROP, 0, p, 16);
}

/* Each fixture schema declares slot 1 as a vec3. Only the host assigns ownership. */
fb_i32 fe_cmd_push_position(fe_cmd_ring_t *r, fb_u16 type, fb_u32 key, const float *pos) {
    fb_u8 p[24];
    fb_wr_u16(p, type);
    fb_wr_u16(p+2, 1);
    fb_wr_u32(p+4, key);
    p[8] = 1;
    p[9] = 3;
    fb_wr_u16(p+10, 12);
    write_floats(p+12, pos, 3);
    return fe_cmd_ring_push(r, FE_CMD_NET_UPSERT, 0, p, 24);
}

static int utf8(const fb_u8 *s, fb_u32 n) {
    fb_u32 i = 0, c, k, lo, hi;
    while (i < n) {
        c = s[i++];
        if (!c) return 0;
        if (c < 128U) continue;
        if (c < 194U || c > 244U) return 0;
        k = c < 224U ? 1U : (c < 240U ? 2U : 3U);
        lo = c == 224U ? 160U : (c == 240U ? 144U : 128U);
        hi = c == 237U ? 159U : (c == 244U ? 143U : 191U);
        if (k > n-i || s[i] < lo || s[i] > hi) return 0;
        ++i;
        while (--k) if ((s[i++] & 192U) != 128U) return 0;
    }
    return 1;
}

static int string_field(const fb_u8 *p, fb_u32 n, fb_u32 *at, fe_view_t *v, fb_u32 slot) {
    fb_u32 size;
    if (*at > n || n-*at < 4) return 0;
    size = fb_rd_u32(p+*at);
    *at += 4;
    if (!size || size > 512 || size > n-*at || !utf8(p+*at, size)) return 0;
    v->off[slot] = *at;
    v->len[slot] = size;
    *at += size;
    return 1;
}

/* Check the IEEE exponent bits directly. No per-instance materialization. */
static int valid_instances(const fb_u8 *p, fb_u32 count) {
    fb_u32 i, j, quat;
    for (i = 0; i < count; ++i, p += FE_DRAW_INSTANCE_BYTES) {
        if (fb_rd_u32(p+44)) return 0;
        for (j = 0; j < 40; j += 4)
            if ((fb_rd_u32(p+j) & 0x7f800000U) == 0x7f800000U) return 0;
        quat = fb_rd_u32(p+12) | fb_rd_u32(p+16) | fb_rd_u32(p+20) | fb_rd_u32(p+24);
        if (!(quat & 0x7fffffffU)) return 0;
    }
    return 1;
}

int fe_command_allowed(fb_u32 op, fb_u32 features, fb_u32 authority) {
    if (op >= FE_CMD_TEX_UPLOAD_RGBA8 && op <= FE_CMD_SURFACE)
        return (features & (1U << (op-1))) != 0;
    switch (op) {
    case FE_CMD_NET_UPSERT:
    case FE_CMD_NET_DESPAWN: return (authority & FE_CAP_NET) != 0;
    case FE_CMD_PORTAL_WARP: return (authority & FE_CAP_WARP) != 0;
    case FE_CMD_WORLD_EVENT: return (authority & FE_CAP_EVENT) != 0;
    case FE_CMD_GPU_SCENE:
    case FE_CMD_GPU_IMAGE:
    case FE_CMD_GPU_QUERY:
    case FE_CMD_GPU_VIEW:
    case FE_CMD_GPU_COPY:
    case FE_CMD_GPU_BUFFER:
    case FE_CMD_GPU_RUN:
    case FE_CMD_GPU_TARGET:
        return (features & (1U << (FE_CMD_TEX_UPLOAD_RGBA8-1))) &&
               (features & (1U << (FE_CMD_DRAW_DYNAMIC_TRIS-1)));
    case FE_CMD_GPU_WORK:
        return (features & (1U << (FE_CMD_SET_CAMERA-1))) &&
               (features & (1U << (FE_CMD_DRAW_INSTANCES-1)));
    case FE_CMD_HOST_INTENT: return (authority & FE_CAP_HOST_INTENT) != 0;
    default: return 0;
    }
}

int fe_syscall_allowed(fb_u32 op, fb_u32 world, fb_u32 authority) {
    if (op >= FE_SYS_WORLD_RAYCAST && op <= FE_SYS_WORLD_LIGHT_PROBE)
        return (world & FE_WORLD_BIT(op)) != 0;
    switch (op) {
    case FE_SYS_VFS_STAT:
    case FE_SYS_DOCUMENT_REPLACE:
    case FE_SYS_DOCUMENT_PREVIEW:
    case FE_SYS_DOCUMENT_SELECT:
    case FE_SYS_VFS_TRY_READ:
    case FE_SYS_CJ:
    case FE_SYS_VFS_READ: return (authority & FE_CAP_FILES) != 0;
    case FE_SYS_GPU_READ: /* Host checks the lease and delivered tag. */
    case FE_SYS_HOST_CAPS: /* Bootstrap before any guest grant is known. */
    case FE_SYS_CVAR_GET_F32:
    case FE_SYS_ASSET_FIND: return 1;
    default: return 0;
    }
}

static int valid_preset_id(const fb_u8 *s, fb_u32 n) {
    fb_u32 i;
    if (!n || n > 64U) return 0;
    for (i = 0U; i < n; ++i) {
        fb_u8 c = s[i];
        if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_')) return 0;
    }
    return 1;
}

static int valid_route_path(const fb_u8 *s, fb_u32 n) {
    fb_u32 i;
    if (!n || n > 512U || s[0] != '/') return 0;
    if (n == 1U) return 1;
    for (i = 1U; i < n; ++i) {
        fb_u8 c = s[i];
        if (c == '/') {
            if (s[i - 1U] == '/' || i + 1U == n) return 0;
            continue;
        }
        if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
              (c >= '0' && c <= '9') || c == '_' || c == '-')) {
            return 0;
        }
    }
    return 1;
}

static int command(const fb_u8 *p, fb_u32 n, fb_u32 features, fb_u32 caps, fe_view_t *v, int validated) {
    fb_u32 i, at, count, a, b, c;
    float tmp[8];
    float *f = v->f;
    fb_u32 *u = v->u;
    if (n < 4 || !fe_command_allowed(v->op, features, caps)) return 0;
    a = u[0] = fb_rd_u32(p);
    b = u[1] = n >= 8 ? fb_rd_u32(p+4) : 0;
    c = u[2] = n >= 12 ? fb_rd_u32(p+8) : 0;
    u[3] = n >= 16 ? fb_rd_u32(p+12) : 0;
    switch (v->op) {
    case FE_CMD_INST_BUF_CREATE:
        return n == 8 && valid_handle(a) && b && b <= FE_LAB_MAX_LIVE_INSTANCE_BYTES/48U;
    case FE_CMD_INST_BUF_DESTROY:
        return n == 8 && valid_handle(a) && !b;
    case FE_CMD_INST_BUF_DRAW:
        if (n != 24 || !valid_handle(a) || !b) return 0;
        u[4] = fb_rd_u32(p+16);
        u[5] = fb_rd_u32(p+20);
        return u[4] <= FE_MAX_INSTANCES_PER_BATCH &&
            valid_range(u[5],u[4],FE_LAB_MAX_LIVE_INSTANCE_BYTES/48U);
    case FE_CMD_INST_BUF_UPDATE:
        at = update_stride(u[3]);
        if (n < 24 || !valid_handle(a) || !at || fb_rd_u32(p+16) || fb_rd_u32(p+20) ||
            !valid_range(b,c,FE_LAB_MAX_LIVE_INSTANCE_BYTES/48U) ||
            c > (n-24)/at || n-24 != c*at) return 0;
        v->off[0] = 24;
        v->len[0] = n-24;
        if (validated) return 1;
        if (u[3] == FE_INST_LAYOUT_FULL_48) return valid_instances(p+24,c);
        for (i = 24; i < n; i += 4)
            if ((fb_rd_u32(p+i) & 0x7f800000U) == 0x7f800000U) return 0;
        return 1;
    case FE_CMD_TEX_UPLOAD_INDEXED:
        if (n < 16 || !indexed_size_ok(a,b,c,u[3]) || n-16 != u[3]+b*c) return 0;
        v->off[0] = 16+u[3];
        v->len[0] = b*c;
        v->off[1] = 16;
        v->len[1] = u[3];
        return 1;
    case FE_CMD_VECTOR_SLAB:
        if (n < 20U) return 0;
        u[4] = fb_rd_u32(p+16);
        if (c != n - 20U || !vector_envelope_ok(a, b, c, u[3], u[4])) return 0;
        v->off[0] = 20U;
        v->len[0] = c;
        return 1;
    case FE_CMD_SURFACE:
        if (n < 8U || !valid_surface_handle(b)) return 0;
        switch (a) {
        case FE_SURF_ACT_CREATE:
            if (n != 24U) return 0;
            u[4] = fb_rd_u32(p + 16U);
            u[5] = fb_rd_u32(p + 20U);
            return c >= 1U && c <= FE_MAX_SURFACE_EDGE &&
                u[3] >= 1U && u[3] <= FE_MAX_SURFACE_EDGE &&
                u[4] == 0U && u[5] == 0U;
        case FE_SURF_ACT_UPLOAD_RECT:
            if (n < 24U) return 0;
            u[4] = fb_rd_u32(p + 16U);
            u[5] = fb_rd_u32(p + 20U);
            if (!valid_surface_upload(c, u[3], u[4], u[5], n - 24U)) return 0;
            v->off[0] = 24U;
            v->len[0] = n - 24U;
            return 1;
        case FE_SURF_ACT_COMPOSITE:
            if (c >> FE_SURF_PROGRAM_SHIFT) {
                if (n != 80U || (c >> FE_SURF_PROGRAM_SHIFT) > FE_PROGRAM_MASK ||
                    (c & 255U) > FE_SURF_FILTER_LINEAR || !read_floats(p+64, tmp, 4)) return 0;
                v->off[1] = 64U;
                v->len[1] = 16U;
            } else if (n != 64U || !valid_surface_filter(c)) return 0;
            if (!u[3] || !valid_surface_composite_rects(p + 16U)) return 0;
            v->off[0] = 16U;
            v->len[0] = 48U;
            return 1;
        case FE_SURF_ACT_DESTROY:
            return n == 8U;
        default:
            return 0;
        }
    case FE_CMD_TEX_UPLOAD_RGBA8:
        if (n == 16U && a && !b && !c && u[3] == FE_TEX_RELEASE) return 1;
        if (!a || !b || !c || n < 16 || b > FE_MAX_TEX_UPLOAD_BYTES/4U/c ||
            n-16 != 4U*b*c) return 0;
        if (u[3] == FE_TEX_MIPMAPS) {
            u[3] = 0;
            u[4] = FE_TEX_MIPMAPS;
        }
        if (u[3] && (c > (u[3] >> 16) || (u[3] & 65535U) > (u[3] >> 16) - c)) return 0;
        v->off[0] = 16;
        v->len[0] = n-16;
        return 1;
    case FE_CMD_MESH_UPLOAD:
        if (a && n == 12 && !b && !c) return 1;
        if (b & FE_MESH_VERTEX_RANGE) {
            if (!a || n < 16 || (n-16)%36) return 0;
            count = (n-16)/36;
            u[1] = b & ~FE_MESH_VERTEX_RANGE;
            if (!mesh_range(u[1],c,u[3],count)) return 0;
            ++u[3];
            at = 16;
            break;
        }
        u[3] = 0;
        if (!a || !b || n < 12 || n-12 > FE_MAX_MESH_BYTES ||
            b > (n-12)/36 || c > (n-12-36*b)/4 || n-12 != 36*b + 4*c) return 0;
        if (!validated) {
            for (i = 0; i < c; ++i) if (fb_rd_u32(p+12+36*b+4*i) >= b) return 0;
        }
        count = b;
        at = 12;
        break;
    case FE_CMD_DRAW_DYNAMIC_TRIS:
        if (b && (!(b & FE_TRI_CLIP) || (b & ~0x80ffffffU) || (!a && (b & 0x3c00U)) ||
            (b & 24U) == 24U || (b & 224U) > FE_TRI_ADD_ALPHA)) return 0;
        if (b & FE_TRI_SLICE) {
            fb_u32 kind = u[3]>>30, layers = (u[3]>>16)&16383U, plane = u[3]&65535U;
            if (!(b&0x3c00U) || !kind || plane >= layers ||
                (kind == FE_IMAGE_VOLUME && plane) || (kind == FE_IMAGE_CUBE && layers%6U)) return 0;
        }
        if (!c || c%3 || c > FE_MAX_DYNAMIC_TRIS_BYTES/36U || n != 16+36*c) return 0;
        count = c;
        at = 16;
        break;
    case FE_CMD_DRAW_INSTANCES:
        /* A range with pulled vertices has no inline rows. */
        if (n == FE_DRAW_BATCH_HEADER_BYTES) {
            u[4] = fb_rd_u32(p+16);
            u[5] = fb_rd_u32(p+20);
            return pull_shape(p);
        }
        if (n < FE_DRAW_BATCH_HEADER_BYTES || !a || !fe_draw_flags_valid(c) || fb_rd_u32(p+20)) return 0;
        count = fb_rd_u32(p+16);
        if (!count || count > FE_MAX_INSTANCES_PER_BATCH ||
            n-FE_DRAW_BATCH_HEADER_BYTES != FE_DRAW_INSTANCE_BYTES*count) return 0;
        v->off[0] = FE_DRAW_BATCH_HEADER_BYTES;
        v->len[0] = n-FE_DRAW_BATCH_HEADER_BYTES;
        u[4] = count;
        p += FE_DRAW_BATCH_HEADER_BYTES;
        if (!validated && !valid_instances(p, count)) return 0;
        if (count == 1) {
            read_floats(p, f, 10);
            u[5] = fb_rd_u32(p+40);
        }
        return 1;
    case FE_CMD_AUDIO_PCM_PUSH:
        if (a != 48000 || (b != 1 && b != 2) || !c || c > FE_MAX_PCM_FRAMES || u[3] ||
            n != 16+4*b*c) return 0;
        for (i = 0; i < b*c; ++i) if (!read_floats(p+16+4*i, tmp, 1)) return 0;
        v->off[0] = 16;
        v->len[0] = n-16;
        return 1;
    case FE_CMD_PLAY_SOUND:
        at = 24;
        return n >= 28 && read_floats(p, f, 5) && f[3] >= 0 && f[4] > 0 &&
            !fb_rd_u32(p+20) && string_field(p, n, &at, v, 0) && at == n;
    case FE_CMD_GPU_QUERY:
        return n == 16U && query_shape(a,b,c,u[3]);
    case FE_CMD_GPU_VIEW:
        if (n >= 24U+FE_GPU_STATE_BYTES) {
            if ((n&3U) || n > 24U+FE_GPU_STATE_BYTES+4U*(FE_COLOR_TARGETS-1U) ||
                !state_valid(p+24)) return 0;
            for (i=24U+FE_GPU_STATE_BYTES; i<n; i+=4U) if (!color_valid(p+i)) return 0;
            v->off[0] = 24;
            v->len[0] = n-24U;
        } else if (n != 24U) return 0;
        return view_rect(a,b) && view_rect(c,u[3]) && read_floats(p+16,f,2) &&
            f[0] >= 0 && f[0] <= f[1] && f[1] <= 1;
    case FE_CMD_GPU_IMAGE:
        if (n != 16U && n != 24U) return 0;
        u[4] = n == 24U ? fb_rd_u32(p+16) : 1U;
        u[5] = n == 24U ? fb_rd_u32(p+20) : 0U;
        return sampled_image_valid(a,b,c,u[3],u[4],u[5]);
    case FE_CMD_GPU_SCENE:
        return n == 16U;
    case FE_CMD_GPU_COPY:
        if (n == 28U || n == 40U) {
            if (n == 28U && !fb_rd_u32(p+24)) return 0;
            if (n == 40U && (!a || (fb_rd_u32(p+28)&0xc000c000U) ||
                (!b && ((fb_rd_u32(p+28)>>16) || fb_rd_u32(p+36))) ||
                !box_valid(fb_rd_u32(p+16),fb_rd_u32(p+20),fb_rd_u32(p+32),fb_rd_u32(p+36)))) return 0;
            v->off[0] = 24;
            v->len[0] = n-24U;
        } else if (n != 24U) return 0;
        u[4] = fb_rd_u32(p+16);
        u[5] = fb_rd_u32(p+20);
        return copy_shape(a,b,c,u[3],u[4],u[5],n >= 28U ? fb_rd_u32(p+24) : 0);
    case FE_CMD_GPU_BUFFER:
        if (n < 16U || u[3] != n-16U || !gpu_range(a,b,c,u[3])) return 0;
        v->off[0] = 16U;
        v->len[0] = u[3];
        return 1;
    case FE_CMD_GPU_RUN:
        if (n == 56U || n == 68U) {
            if (b || (c & FE_GPU_INDIRECT)) return 0;
            n -= 16U;
            v->off[2] = n;
            v->len[2] = 16U;
            if (!geometry_ok(p+n,u[3],c,n == 52U ? fb_rd_u32(p+48) : 0U)) return 0;
        }
        if ((n != FE_GPU_RUN_BYTES && n != FE_GPU_RUN_BYTES+12U) || !read_floats(p+24,f,4)) return 0;
        u[4] = fb_rd_u32(p+16);
        u[5] = fb_rd_u32(p+20);
        if (!program_valid(a,u[4],u[5])) return 0;
        v->off[0] = 24;
        v->len[0] = 16;
        if (n != FE_GPU_RUN_BYTES) {
            if (!arg_shape(fb_rd_u32(p+40),fb_rd_u32(p+44),fb_rd_u32(p+48),b)) return 0;
            v->off[1] = 40;
            v->len[1] = 12;
        }
        if (u[3] & FE_GPU_GRID) {
            if (v->len[2] || !grid_shape(b,u[3],u[4],u[5],v->len[1] ? fb_rd_u32(p+48) : 0U))
                return 0;
            v->off[2] = 8;
            v->len[2] = 8;
            return 1;
        }
        if (c & FE_GPU_INDIRECT) {
            if (!v->len[1] || u[3] || c == FE_GPU_INDIRECT) return 0;
            u[2] = c & ~FE_GPU_INDIRECT;
            v->off[2] = 8;
            v->len[2] = 4;
        }
        return run_shape(b,u[2],v->len[2] == 16U ? 0U : u[3],u[4],u[5]);
    case FE_CMD_GPU_TARGET:
        if (n == 32U || n == 36U || n == 40U || n == 44U) {
            u[4] = n >= 36U ? fb_rd_u32(p+32) : 0;
            if ((n == 36U && !u[4]) ||
                (u[4] > FE_LAB_MAX_COMMANDS && u[4] != FE_TARGET_MORE)) return 0;
            u[5] = u[3] >> 8;
            u[3] &= 255U;
            if (!a || u[3] > FE_TARGET_LOAD || !read_floats(p+16,f,4)) return 0;
            if ((u[5]&255U) == FE_FORMAT_DEPTH_ONLY &&
                ((n != 36U && n != 40U) || !u[4] || u[4] == FE_TARGET_MORE ||
                 f[0] || f[1] || f[2] || f[3])) return 0;
            if (n == 40U) {
                if (!slice_valid(u[5],b,c,fb_rd_u32(p+36))) return 0;
                v->off[0] = 36;
                v->len[0] = 4;
            } else if (!target_valid(u[5],b,c)) return 0;
            if (n == 44U) {
                if ((u[5]>>8) != 4U || !store_valid(a,fb_rd_u32(p+36),fb_rd_u32(p+40))) return 0;
                v->off[0] = 36;
                v->len[0] = 8;
            }
            for (i=0; i<4U; ++i) {
                if (u[3] && f[i] != 0.0f) return 0;
                if ((u[5]&255U)!=FE_FORMAT_RGBA32F && (f[i] < -65504.0f || f[i] > 65504.0f)) return 0;
            }
            return 1;
        }
        if (n != 20 || u[3] > FE_TARGET_LOAD) return 0;
        for (i=0; i<4U; ++i) f[i] = (float)p[16+i]/255.0f;
        u[4] = fb_rd_u32(p+16);
        if (u[3] == FE_TARGET_LOAD && u[4]) return 0;
        return a ? (b && c && b <= FE_MAX_TEXTURE_EDGE && c <= FE_MAX_TEXTURE_EDGE)
                 : (!b && !c);
    case FE_CMD_GPU_WORK:
        v->len[0] = n;
        u[5] = 0;
        if (a == FE_GPU_PROJECT) {
            if (n < FE_GPU_PROJECT_BYTES + FE_GPU_WORK_BYTES ||
                !b || b > FE_MAX_TEXTURE_EDGE || !c ||
                !read_floats(p+16, tmp, 8) || !read_floats(p+48, tmp, 8)) return 0;
            u[5] = b;
            p += FE_GPU_PROJECT_BYTES;
            n -= FE_GPU_PROJECT_BYTES;
            u[0] = fb_rd_u32(p);
            b = u[1] = fb_rd_u32(p+4);
            c = u[2] = fb_rd_u32(p+8);
            u[3] = fb_rd_u32(p+12);
        }
        if (p[0] != FE_GPU_LINEAR || !b) return 0;
        if (p[3] == FE_GPU_RESOLVE) at = FE_GPU_WORK_BYTES;
        else if (p[3] == FE_GPU_RESOLVE_DEPTH) at = FE_GPU_WORK_DEPTH_BYTES;
        else return 0;
        if (n != at && n != at + 4) return 0;
        u[4] = n == at ? 0 : fb_rd_u32(p+at);
        if (n != at && !u[4]) return 0;
        if (!read_floats(p+16, f, 8)) return 0;
        if (at == FE_GPU_WORK_DEPTH_BYTES) {
            if (!read_floats(p+48, tmp, 8)) return 0;
            if (tmp[0] < 0.0001f || tmp[1] <= tmp[0] || tmp[1] > 1e7f ||
                tmp[2] < 0.001f || tmp[2] > 100) return 0;
            for (i = 3; i < 8; ++i)
                if (tmp[i] < 0 || tmp[i] > 64) return 0;
        }
        if (f[1] > 0) {
            if (p[1] != FE_GPU_METER || p[2] != FE_GPU_ADAPT) return 0;
        } else if (p[1] || p[2] || c) return 0;
        return (f[0] == 0 || f[0] == 2 || f[0] == 3 || f[0] == 4) &&
            f[1] >= 0 && f[2] >= f[1] &&
            f[2] <= 1000000 && f[3] >= 0 && f[3] <= 1000000 &&
            f[4] >= 5 && f[4] <= 95 && f[5] >= 0.2f && f[5] <= 50 &&
            f[6] >= 0.5f && f[6] <= 45 && f[7] > 0 && f[7] <= 1;
    case FE_CMD_SET_CAMERA:
        return n == 40 && read_floats(p, f, 9) && f[6] > 0 && f[6] < 180 &&
            f[7] > 0 && f[8] > f[7] && !fb_rd_u32(p+36);
    case FE_CMD_SET_UI_PROP:
        if (!a || n < 12 || c != n-12) return 0;
        if (b == 1) return c == 4 && read_floats(p+12, f, 1);
        v->off[0] = 12;
        v->len[0] = c;
        return b == 2 && c <= 1024 && utf8(p+12, c);
    case FE_CMD_NET_UPSERT:
    case FE_CMD_NET_DESPAWN:
        u[0] = fb_rd_u16(p);
        if (!u[0] || u[0] > 3 || !b) return 0;
        if (v->op == FE_CMD_NET_DESPAWN) return n == 8 && !fb_rd_u16(p+2);
        return n == 24 && fb_rd_u16(p+2) == 1 && p[8] == 1 && p[9] == 3 &&
            fb_rd_u16(p+10) == 12 && read_floats(p+12, f, 3);
    case FE_CMD_PORTAL_WARP:
        at = 0;
        for (i = 0; i < 3; ++i) if (!string_field(p, n, &at, v, i)) return 0;
        return at == n;
    case FE_CMD_WORLD_EVENT:
        v->off[0] = 12;
        v->len[0] = c;
        /* The command ring bounds the span. Its receiver validates the payload. */
        return a && n >= 12 && c == n-12;
    case FE_CMD_HOST_INTENT:
        if (n < 8U || b != n - 8U) return 0;
        switch (a) {
        case FE_INTENT_CLIPBOARD_SET:
            if (b > 262144U || !utf8(p + 8U, b)) return 0;
            v->off[0] = 8U;
            v->len[0] = b;
            return 1;
        case FE_INTENT_ROUTE_SET:
            at = 8U;
            if (!string_field(p, n, &at, v, 0) || !string_field(p, n, &at, v, 1) || at != n)
                return 0;
            return valid_route_path(p + v->off[0], v->len[0]) && v->len[1] <= 128U;
        case FE_INTENT_OPEN_BOARD_PRESET:
            at = 8U;
            if (!string_field(p, n, &at, v, 0) || at != n) return 0;
            return valid_preset_id(p + v->off[0], v->len[0]);
        case FE_INTENT_PRINT_FGS1:
            if (!b || b > 2097152U) return 0;
            v->off[0] = 8U;
            v->len[0] = b;
            return 1;
        default:
            return 0;
        }
    default: return 0;
    }
    v->off[0] = at;
    v->len[0] = 36*count;
    /* Admission already checked every vertex of this immutable record. */
    if (!validated) {
        for (i = 0; i < count; ++i) if (!read_floats(p+at+36*i, tmp, 8)) return 0;
    }
    return 1;
}

static fb_i32 next_record(const fb_u8 *p, fb_u32 n, fb_u32 features, fb_u32 caps, fb_u32 *cursor,
                          fe_view_t *v, int validated) {
    fb_u32 at, size, pad, i;
    if (!p || !cursor || !v || n > FE_LAB_MAX_TX || *cursor > n || (*cursor & 15U) ||
        n-*cursor < 8 || fb_rd_u16(p+*cursor+2)) return FE_ERR_INVALID;
    at = *cursor+8;
    size = fb_rd_u32(p+*cursor+4);
    pad = padding(size);
    if (size > n-at || pad > n-at-size) return FE_ERR_INVALID;
    for (i = 0; i < pad; ++i) if (p[at+size+i]) return FE_ERR_INVALID;
    fb_mem_zero(v, sizeof(*v));
    v->op = fb_rd_u16(p+*cursor);
    if (!command(p+at, size, features, caps, v, validated)) return FE_ERR_INVALID;
    for (i = 0; i < 3; ++i) v->off[i] += at;
    *cursor = at+size+pad;
    return FE_OK;
}

fb_i32 fe_tx_next(const fb_u8 *p, fb_u32 n, fb_u32 caps, fb_u32 *cursor, fe_view_t *v) {
    return next_record(p, n, FE_FEATURE_KNOWN, caps, cursor, v, 0);
}

fb_i32 fe_tx_next_validated(const fb_u8 *p, fb_u32 n, fb_u32 caps, fb_u32 *cursor, fe_view_t *v) {
    return next_record(p, n, FE_FEATURE_KNOWN, caps, cursor, v, 1);
}

fb_i32 fe_tx_validate_features(const fb_u8 *p, fb_u32 n, fb_u32 features, fb_u32 caps,
                               const fe_budget_t *b, fb_u32 abi) {
    fb_u32 at = 0, count = 0, remaining, cameras = 0, work = 0, repeat = 0;
    fb_u32 targets[FE_COLOR_TARGETS], subresources[FE_COLOR_TARGETS];
    fb_u32 resolves[FE_COLOR_TARGETS], locations[FE_COLOR_TARGETS];
    fb_u32 colors = 0, cost = 0, width = 0, height = 0;
    fb_u32 batches = 0, target_samples = 0, retained = 0;
    fb_u32 mesh_samples = 0, depth_read = 0, expanded = 0, first_instance = 0;
    const fb_u8 *state = 0, *attachment = 0;
    int span = 0, plain = 0;
    int draw_view = 0, mesh_program = 0, uploads = 0, composites = 0, programmable = 0, image_pass = 0;
    fe_view_t view;
    if (abi != FE_POSIX_ABI_V0 && abi != FE_POSIX_ABI_VERSION) return FE_ERR_UNSUPPORTED;
    if (!budget_ok(b) || (!p && n) || (n & 15U) || (features & ~FE_FEATURE_KNOWN)) return FE_ERR_INVALID;
    if (n > b->max_tx_bytes || n > b->max_decoded_bytes) return FE_ERR_OVERFLOW;
    remaining = b->max_frame_instances;
    while (at < n) {
        if (++count > b->max_commands || count > (b->max_decoded_bytes-n)/256U)
            return FE_ERR_OVERFLOW;
        if (next_record(p, n, features, caps, &at, &view, 0)) return FE_ERR_INVALID;
        if (((view.op >= FE_CMD_INST_BUF_CREATE && view.op <= FE_CMD_SURFACE) ||
             view.op == FE_CMD_HOST_INTENT || view.op == FE_CMD_GPU_WORK ||
             view.op == FE_CMD_GPU_TARGET || view.op == FE_CMD_GPU_RUN || view.op == FE_CMD_GPU_BUFFER ||
             view.op == FE_CMD_GPU_IMAGE || view.op == FE_CMD_GPU_SCENE || view.op == FE_CMD_GPU_COPY || view.op == FE_CMD_GPU_VIEW || view.op == FE_CMD_GPU_QUERY) &&
            abi == FE_POSIX_ABI_V0) return FE_ERR_UNSUPPORTED;
        if (mesh_program && view.op != FE_CMD_DRAW_INSTANCES) return FE_ERR_INVALID;
        if (batches) {
            if (view.op != FE_CMD_GPU_VIEW && !(view.op == FE_CMD_GPU_RUN && !view.u[1]) &&
                !(view.op == FE_CMD_DRAW_INSTANCES && mesh_program)) return FE_ERR_INVALID;
            if (view.op == FE_CMD_GPU_RUN) {
                fb_u32 i;
                for (i=0; i<colors; ++i)
                    if (view.u[4] == targets[i] || view.u[5] == targets[i] ||
                        (resolves[i] && (view.u[4] == resolves[i] || view.u[5] == resolves[i])))
                        return FE_ERR_INVALID;
            }
        } else if (view.op == FE_CMD_GPU_TARGET && view.u[5] && view.u[4]) {
            /* Device colour cost includes component alignment. Normalised
             * RGBA8 and RGB10A2 each cost eight bytes per sample. */
            static const fb_u8 bytes[FE_FORMAT_COLOR_COUNT] = {8,8,1,2,2,4,8,8,16};
            static const fb_u8 align[FE_FORMAT_COLOR_COUNT] = {1,2,1,1,2,2,1,4,4};
            fb_u32 i, fmt = view.u[5]&255U, level = (view.u[5]>>16)&15U;
            const fb_u8 *tail = p+view.off[0];
            fb_u32 sub = (view.len[0] == 4U ? fb_rd_u16(tail)*16U : 0U) + level;
            fb_u32 dst = view.len[0] == 8U ? fb_rd_u32(tail) : 0U;
            fb_u32 location = dst ? fb_rd_u32(tail+4)>>8 : 0U;
            fb_u32 samples = (view.u[5]>>8)&63U, depth = (view.u[5]>>14)&3U;
            fb_u32 w = mip_size(view.u[1],level), h = mip_size(view.u[2],level);
            if (mesh_samples || colors >= FE_COLOR_TARGETS ||
                (fmt == FE_FORMAT_DEPTH_ONLY ? colors != 0U : fmt >= FE_FORMAT_COLOR_COUNT))
                return FE_ERR_INVALID;
            if (!colors) {
                width = w; height = h; target_samples = samples; retained = depth;
                cost = 0;
            } else if (width != w || height != h || target_samples != samples || depth)
                return FE_ERR_INVALID;
            for (i=0; i<colors; ++i) {
                if (targets[i] == view.u[0] && subresources[i] == sub) return FE_ERR_INVALID;
                if (resolves[i] == view.u[0] || dst == targets[i] ||
                    (dst && resolves[i] == dst && locations[i] == location)) return FE_ERR_INVALID;
            }
            resolves[colors] = dst;
            locations[colors] = location;
            subresources[colors] = sub;
            if (fmt != FE_FORMAT_DEPTH_ONLY)
                cost = ((cost+align[fmt]-1U) & ~(align[fmt]-1U)) + bytes[fmt];
            if (cost > 32U) return FE_ERR_INVALID;
            targets[colors++] = view.u[0];
            if (view.u[4] != FE_TARGET_MORE) {
                if (view.u[4] > (b->max_commands-count)/2U) return FE_ERR_INVALID;
                batches = view.u[4];
            }
        } else if (colors) return FE_ERR_INVALID;
        if (draw_view) {
            if (view.op == FE_CMD_DRAW_INSTANCES ||
                (view.op == FE_CMD_DRAW_DYNAMIC_TRIS && (view.u[1] & FE_TRI_CLIP))) draw_view = 0;
            else if (view.op != FE_CMD_GPU_RUN || view.u[1]) return FE_ERR_INVALID;
        }
        if (view.op == FE_CMD_GPU_QUERY && at != n) return FE_ERR_INVALID;
        if (view.op == FE_CMD_GPU_VIEW) {
            if (view.len[0] > FE_GPU_STATE_BYTES &&
                (view.len[0]-FE_GPU_STATE_BYTES)/4U+1U != colors) return FE_ERR_INVALID;
            draw_view = 1;
            state = view.len[0] ? p+view.off[0] : 0;
        }
        if (state && view.op == FE_CMD_DRAW_DYNAMIC_TRIS) return FE_ERR_INVALID;
        if (view.op == FE_CMD_GPU_RUN && !view.u[1]) {
            repeat = view.u[2];
            mesh_program = 1;
            first_instance = 0;
            span = view.len[2] == 16U;
            plain = (view.u[3] & FE_PRIM_PLAIN) != 0;
            if (span) {
                const fb_u8 *suffix = p+view.off[2];
                if (view.u[3] & FE_PRIM_LIST) {
                    fb_u32 draws = fb_rd_u32(suffix+4);
                    if (draws > remaining/repeat || draws-1U > b->max_commands-expanded)
                        return FE_ERR_OVERFLOW;
                    expanded += draws-1U;
                    repeat *= draws;
                } else first_instance = fb_rd_u32(suffix+12);
            }
        }
        if (view.op == FE_CMD_DRAW_INSTANCES && (view.u[2] & FE_DRAW_WRITE_DEPTH) && !mesh_program)
            return FE_ERR_INVALID;
        if (view.op == FE_CMD_SET_CAMERA) cameras++;
        if (view.op == FE_CMD_DRAW_INSTANCES &&
            (view.u[2] & (FE_DRAW_PROGRAM_1 | FE_DRAW_BLEND_MASK))) {
            if ((view.u[2] & FE_DRAW_PROGRAM_1) && !view.u[1]) return FE_ERR_INVALID;
            if (!mesh_program) programmable = 1;
        }
        if (view.op == FE_CMD_GPU_RUN || view.op == FE_CMD_GPU_TARGET ||
            view.op == FE_CMD_GPU_COPY) image_pass = 1;
        if ((view.op == FE_CMD_TEX_UPLOAD_RGBA8 && !view.u[3]) || view.op == FE_CMD_TEX_UPLOAD_INDEXED)
            uploads = 1;
        if (view.op == FE_CMD_SURFACE && view.u[0] == FE_SURF_ACT_COMPOSITE)
            composites = 1;
        if (view.op == FE_CMD_GPU_WORK) {
            if (++work > 1) return FE_ERR_INVALID;
            depth_read = (view.u[0] >> 24) == FE_GPU_RESOLVE_DEPTH;
        }
        if (view.op >= FE_CMD_INST_BUF_CREATE && view.op <= FE_CMD_INST_BUF_DESTROY) {
            fb_u32 limit = b->max_live_instance_bytes/48U;
            if (FE_ALLOC_INDEX(view.u[0]) > b->max_instance_buffers ||
                (view.op == FE_CMD_INST_BUF_CREATE && view.u[1] > limit) ||
                (view.op == FE_CMD_INST_BUF_UPDATE && !valid_range(view.u[1],view.u[2],limit)) ||
                (view.op == FE_CMD_INST_BUF_DRAW && !valid_range(view.u[5],view.u[4],limit)))
                return FE_ERR_OVERFLOW;
        }
        if (view.op == FE_CMD_DRAW_INSTANCES || view.op == FE_CMD_INST_BUF_DRAW) {
            fb_u32 instances = repeat ? repeat : view.u[4];
            fb_u32 samples = view.op == FE_CMD_DRAW_INSTANCES &&
                (view.u[2] & FE_DRAW_SAMPLE4) ? 4U : 1U;
            if (batches) {
                /* A borrowed input cannot alias a local attachment. */
                fb_u32 texture = view.op == FE_CMD_INST_BUF_DRAW ? view.u[2] :
                    (view.u[2] & FE_DRAW_INPUT) ? 0 : view.u[1];
                fb_u32 i;
                if (samples != target_samples || (retained && state && state[0]+1U != retained))
                    return FE_ERR_INVALID;
                for (i=0; i<colors; ++i)
                    if (texture && (texture == targets[i] || texture == resolves[i]))
                        return FE_ERR_INVALID;
            }
            if (!mesh_samples) attachment = state;
            /* A depth prepass can mix explicit and implicit raster state only
               when both name identical default scene attachments and clears. */
            if ((state == 0) != (attachment == 0)) {
                const fb_u8 *explicit_state = state ? state : attachment;
                if (batches || colors || explicit_state[0] != FE_DEPTH_D32 || explicit_state[21] ||
                    fb_rd_u32(explicit_state+24) != 0x3f800000U || fb_rd_u32(explicit_state+44) != 0xff000000U)
                    return FE_ERR_INVALID;
            }
            if (state) {
                if (!mesh_program || (view.u[2] & (FE_DRAW_BLEND_MASK | FE_DRAW_PROGRAM_1)) ||
                    (attachment && (state[0] != attachment[0] || state[21] != attachment[21] ||
                    fb_rd_u32(state+24) != fb_rd_u32(attachment+24) ||
                    fb_rd_u32(state+44) != fb_rd_u32(attachment+44)))) return FE_ERR_INVALID;
                state = 0;
            }
            /* Fixed pipelines interpolate at pixel centre. Programmable
             * draws can additionally request individual sample shading. */
            if (samples == 4U && !mesh_program && (batches || !(view.u[2] & FE_DRAW_PIXEL_CENTER)))
                return FE_ERR_INVALID;
            if (mesh_samples && mesh_samples != samples) return FE_ERR_INVALID;
            mesh_samples = samples;
            if (batches) --batches;
            if (colors && !batches) {
                colors = 0;
                mesh_samples = 0;
                attachment = 0;
            }
            if (view.op == FE_CMD_DRAW_INSTANCES && !view.len[0]) {
                if (!mesh_program || !span || !repeat || plain != (view.u[0] == 0U))
                    return FE_ERR_INVALID;
            } else if (repeat && view.u[4] != 1U) return FE_ERR_INVALID;
            if (instances > remaining || first_instance > 0xffffffffU-(instances-1U))
                return FE_ERR_OVERFLOW;
            first_instance = 0;
            remaining -= instances;
            repeat = 0U;
            mesh_program = 0;
        }
    }
    if (expanded > b->max_commands-count) return FE_ERR_OVERFLOW;
    if (depth_read && attachment && attachment[0] != FE_DEPTH_D32) return FE_ERR_INVALID;
    if (colors || draw_view || mesh_program || (work && cameras != 1) || (programmable && !work)) return FE_ERR_INVALID;
    /* An explicit view owns its textures. Only implicit fullscreen scanout
     * conflicts with ordered surface composition (RFD 0019). */
    if (uploads && composites && !cameras && !image_pass) return FE_ERR_INVALID;
    return (fb_i32)count;
}

fb_i32 fe_tx_validate_version(const fb_u8 *p, fb_u32 n, fb_u32 caps, const fe_budget_t *b, fb_u32 abi) {
    return fe_tx_validate_features(p, n, FE_FEATURE_KNOWN, caps, b, abi);
}

static int utf8_no_ctrl(const fb_u8 *s, fb_u32 n) {
    fb_u32 i;
    if (!utf8(s, n)) return 0;
    for (i = 0U; i < n; ++i) {
        if (s[i] < 0x20U || s[i] == 0x7FU) return 0;
        /* UTF-8 validation above guarantees a continuation byte after C2. */
        if (s[i] == 0xC2U && s[i+1] <= 0x9FU) return 0;
    }
    return 1;
}

static fb_u32 rx_padding(fb_u32 n) { return (0U - n) & 15U; }

static fb_u32 ump_expected_words(fb_u32 w0) {
    fb_u32 mt = (w0 >> 28) & 15U;
    if (mt <= 2U || mt == 6U || mt == 7U) return 1U;
    if (mt == 3U || mt == 4U || mt == 8U || mt == 9U || mt == 10U) return 2U;
    if (mt == 11U || mt == 12U) return 3U;
    return 4U;
}

fb_i32 fe_rx_next(const fb_u8 *in, fb_u32 in_len, fb_u32 *cursor, fe_rx_event_t *ev) {
    fb_u32 at, end, tag, flags, plen, pad, i, subtick, seq;
    const fb_u8 *pay;
    if (!in || !cursor || !ev || in_len < FE_RX_HEADER_BYTES ||
        in_len > FE_RX_HEADER_BYTES + FE_MAX_RX_BYTES) return FE_ERR_INVALID;
    end = in_len;
    at = *cursor;
    if (at < FE_RX_HEADER_BYTES || at > end || (at & 15U) || end - at < FE_RX_REC_HEADER_BYTES)
        return FE_ERR_INVALID;
    tag = fb_rd_u16(in + at);
    flags = fb_rd_u16(in + at + 2U);
    plen = fb_rd_u32(in + at + 4U);
    subtick = fb_rd_u32(in + at + 8U);
    seq = fb_rd_u32(in + at + 12U);
    if (flags != 0U || seq == 0U || plen > end - (at + FE_RX_REC_HEADER_BYTES)) return FE_ERR_INVALID;
    pad = rx_padding(plen);
    if (pad > end - (at + FE_RX_REC_HEADER_BYTES + plen)) return FE_ERR_INVALID;
    pay = in + at + FE_RX_REC_HEADER_BYTES;
    for (i = 0U; i < pad; ++i) {
        if (pay[plen + i] != 0U) return FE_ERR_INVALID;
    }
    fb_mem_zero(ev, sizeof(*ev));
    ev->tag = tag;
    ev->subtick_us = subtick;
    ev->seq = seq;
    ev->off = at + FE_RX_REC_HEADER_BYTES;
    ev->len = plen;
    switch (tag) {
    case FE_RX_HID_KEY:
        if (plen != 8U) return FE_ERR_INVALID;
        ev->u[0] = fb_rd_u16(pay);
        ev->u[1] = pay[2];
        ev->u[2] = fb_rd_u32(pay + 4U);
        if (!ev->u[0] || ev->u[1] > 2U || pay[3] != 0U || (ev->u[2] & ~15U) != 0U)
            return FE_ERR_INVALID;
        break;
    case FE_RX_HID_TEXT:
        if (!plen || plen > 64U || !utf8_no_ctrl(pay, plen)) return FE_ERR_INVALID;
        break;
    case FE_RX_HID_PTR:
        if (plen != 32U || !read_floats(pay, ev->f, 6U)) return FE_ERR_INVALID;
        ev->u[0] = fb_rd_u32(pay + 24U);
        ev->u[1] = fb_rd_u32(pay + 28U);
        if (ev->u[1] > FE_PTR_KIND_LEAVE) return FE_ERR_INVALID;
        break;
    case FE_RX_MIDI_UMP:
        if (plen != 24U) return FE_ERR_INVALID;
        ev->u[0] = fb_rd_u32(pay);
        ev->u[1] = fb_rd_u32(pay + 4U);
        if (ev->u[1] < 1U || ev->u[1] > 4U) return FE_ERR_INVALID;
        for (i = 0U; i < 4U; ++i) ev->u[2U + i] = fb_rd_u32(pay + 8U + i * 4U);
        if (ump_expected_words(ev->u[2]) != ev->u[1]) return FE_ERR_INVALID;
        for (i = ev->u[1]; i < 4U; ++i) if (ev->u[2U + i] != 0U) return FE_ERR_INVALID;
        break;
    case FE_RX_VIEWPORT:
        if (plen != 16U) return FE_ERR_INVALID;
        ev->u[0] = fb_rd_u32(pay);
        ev->u[1] = fb_rd_u32(pay + 4U);
        ev->u[2] = fb_rd_u32(pay + 8U);
        ev->u[3] = fb_rd_u32(pay + 12U);
        if (!ev->u[0] || ev->u[0] > 16384U || !ev->u[1] || ev->u[1] > 16384U ||
            ev->u[2] < 25U || ev->u[2] > 800U || ev->u[3] != 0U)
            return FE_ERR_INVALID;
        break;
    case FE_RX_GPU_READY:
        if (plen != 16U || !fb_rd_u32(pay) || fb_rd_u32(pay+8) > 1U || fb_rd_u32(pay+12))
            return FE_ERR_INVALID;
        ev->u[0] = fb_rd_u32(pay);
        ev->u[1] = fb_rd_u32(pay+4);
        ev->u[2] = fb_rd_u32(pay+8);
        break;
    case FE_RX_HOST_INTENT:
        if (plen < 4U) return FE_ERR_INVALID;
        ev->u[0] = fb_rd_u32(pay);
        ev->off = at + FE_RX_REC_HEADER_BYTES + 4U;
        ev->len = plen - 4U;
        if (ev->u[0] == FE_RX_INTENT_ROUTE_OPEN) {
            if (ev->len > 1024U || !utf8(pay + 4U, ev->len)) return FE_ERR_INVALID;
        } else if (ev->u[0] == FE_RX_INTENT_PASTE_UTF8) {
            if (ev->len > 14336U || !utf8(pay + 4U, ev->len)) return FE_ERR_INVALID;
        } else if (ev->u[0] == FE_RX_INTENT_FIND_OPEN) {
            if (ev->len > 256U || !utf8(pay + 4U, ev->len)) return FE_ERR_INVALID;
        } else if (ev->u[0] == FE_RX_INTENT_PRINT_REQ) {
            if (ev->len != 0U) return FE_ERR_INVALID;
        } else if (ev->u[0] == FE_RX_INTENT_THEME_CHANGE) {
            if (ev->len != 320U ||
                fb_rd_u32(pay + 4U) != 0x31544246U ||
                fb_rd_u32(pay + 8U) != 1U) {
                return FE_ERR_INVALID;
            }
        } else {
            return FE_ERR_INVALID;
        }
        break;
    default:
        return FE_ERR_INVALID;
    }
    *cursor = at + FE_RX_REC_HEADER_BYTES + plen + pad;
    return FE_OK;
}

fb_i32 fe_rx_validate(const fb_u8 *in, fb_u32 in_len, fe_tick_in_t *tick_out, fb_u32 *dropped_out) {
    fe_tick_in_t t;
    fb_u32 rx_bytes, cursor, dt_max, prev_seq = 0U, count = 0U;
    int have_prev = 0;
    fe_rx_event_t ev;
    if (!in || in_len < FE_RX_HEADER_BYTES || in_len > FE_RX_HEADER_BYTES + FE_MAX_RX_BYTES)
        return FE_ERR_INVALID;
    if (fe_tick_decode(in, FE_TICK_BYTES, &t)) return FE_ERR_INVALID;
    rx_bytes = fb_rd_u32(in + FE_TICK_BYTES);
    if ((rx_bytes & 15U) != 0U || rx_bytes > FE_MAX_RX_BYTES || in_len != FE_RX_HEADER_BYTES + rx_bytes)
        return FE_ERR_INVALID;
    dt_max = (t.dt_units_300 * 1000000U + 299U) / 300U;
    cursor = FE_RX_HEADER_BYTES;
    while (cursor < in_len) {
        if (fe_rx_next(in, in_len, &cursor, &ev)) return FE_ERR_INVALID;
        if (ev.subtick_us > dt_max) return FE_ERR_INVALID;
        if (have_prev && (fb_u32)(ev.seq - prev_seq) == 0U) return FE_ERR_INVALID;
        if (have_prev && (fb_u32)(ev.seq - prev_seq) >= 0x80000000U) return FE_ERR_INVALID;
        prev_seq = ev.seq;
        have_prev = 1;
        ++count;
    }
    if (tick_out) *tick_out = t;
    if (dropped_out) *dropped_out = fb_rd_u32(in + FE_TICK_BYTES + 4U);
    return (fb_i32)count;
}

fb_i32 fe_tx_validate_budget(const fb_u8 *p, fb_u32 n, fb_u32 caps, const fe_budget_t *b) {
    return fe_tx_validate_version(p,n,caps,b,FE_POSIX_ABI_VERSION);
}

fb_i32 fe_tx_validate(const fb_u8 *p, fb_u32 n, fb_u32 caps) {
    fe_budget_t b = fe_budget_standard();
    return fe_tx_validate_budget(p, n, caps, &b);
}

static fb_u32 world_floats(fb_u32 op) {
    switch (op) {
    case FE_SYS_WORLD_RAYCAST: return 7;
    case FE_SYS_WORLD_SWEEP_CAPSULE: return 8;
    case FE_SYS_WORLD_OVERLAP_SPHERE: return 4;
    case FE_SYS_WORLD_QUERY_TRIS:
    case FE_SYS_WORLD_NAV_NEXT: return 6;
    case FE_SYS_WORLD_LIGHT_PROBE: return 3;
    default: return 0;
    }
}

static int array_query(fb_u32 op) {
    return op == FE_SYS_WORLD_QUERY_TRIS || op == FE_SYS_WORLD_OVERLAP_SPHERE;
}

fb_i32 fe_request_decode(fb_u32 op, const fb_u8 *p, fb_u32 n, fe_view_t *v) {
    fb_u32 k = world_floats(op), at = 0, i;
    if (!p || !v || n > FE_MAX_REQUEST) return FE_ERR_INVALID;
    fb_mem_zero(v, sizeof(*v));
    v->op = op;
    if (!k) {
        switch (op) {
        case FE_SYS_HOST_CAPS:
            if (n != 4) return FE_ERR_INVALID;
            v->u[0] = fb_rd_u32(p);
            return (v->u[0] == FE_HOST_CAPS_SCHEMA || v->u[0] == FE_HOST_CAPS_SCHEMA_V2 ||
                    v->u[0] == FE_HOST_CAPS_GPU || v->u[0] == FE_HOST_CAPS_GPU2 ||
                    v->u[0] == FE_HOST_CAPS_GPU3)
                ? FE_OK : FE_ERR_UNSUPPORTED;
        case FE_SYS_GPU_READ:
            if (n != 8U || !fb_rd_u32(p)) return FE_ERR_INVALID;
            v->u[0] = fb_rd_u32(p);
            v->u[1] = fb_rd_u32(p+4);
            return FE_OK;
        case FE_SYS_VFS_STAT: break;
        case FE_SYS_DOCUMENT_SELECT:
            if (!n || n > 64U) return FE_ERR_INVALID;
            v->off[0] = 0;
            v->len[0] = n;
            return FE_OK;
        case FE_SYS_DOCUMENT_REPLACE:
        case FE_SYS_DOCUMENT_PREVIEW:
            if (n <= 8) return FE_ERR_INVALID;
            v->u[0] = fb_rd_u32(p);
            v->u[1] = fb_rd_u32(p+4);
            if (v->u[0] >= v->u[1] || n-8 > v->u[1]-v->u[0]) return FE_ERR_INVALID;
            v->off[0] = 8;
            v->len[0] = n-8;
            return FE_OK;
        case FE_SYS_VFS_TRY_READ:
        case FE_SYS_VFS_READ:
            if (n < 8) return FE_ERR_INVALID;
            v->u[0] = fb_rd_u32(p);
            v->u[1] = fb_rd_u32(p+4);
            if (v->u[1] > FE_MAX_RESPONSE || v->u[0] > 0xffffffffU-v->u[1]) return FE_ERR_INVALID;
            at = 8;
            break;
        case FE_SYS_CVAR_GET_F32:
            if (n < 4 || !read_floats(p, v->f, 1)) return FE_ERR_INVALID;
            at = 4;
            break;
        case FE_SYS_ASSET_FIND:
            if (n < 4) return FE_ERR_INVALID;
            v->u[0] = fb_rd_u32(p);
            at = 4;
            break;
        default: return FE_ERR_UNSUPPORTED;
        }
        return string_field(p, n, &at, v, 0) && at == n ? FE_OK : FE_ERR_INVALID;
    }
    if (n != 4*k + (array_query(op) ? 8U : 4U) || !read_floats(p, v->f, k)) return FE_ERR_INVALID;
    v->u[0] = fb_rd_u32(p+4*k);
    if (array_query(op)) {
        v->u[1] = fb_rd_u32(p+4*k+4);
        if (v->u[1] > FE_MAX_QUERY) return FE_ERR_INVALID;
    }
    if (op == FE_SYS_WORLD_QUERY_TRIS)
        for (i = 0; i < 3; ++i) if (v->f[i] > v->f[i+3]) return FE_ERR_INVALID;
    if ((op == FE_SYS_WORLD_SWEEP_CAPSULE && (v->f[6] <= 0 || v->f[7] < 2*v->f[6])) ||
        (op == FE_SYS_WORLD_RAYCAST && v->f[6] < 0) ||
        (op == FE_SYS_WORLD_OVERLAP_SPHERE && v->f[3] < 0)) return FE_ERR_INVALID;
    return FE_OK;
}

/* Copy the consecutive native words individually, including on unaligned wire input. */
static int caps_ok(const fe_host_caps_t *c, fb_u32 schema, fb_u32 bytes) {
    return c->schema == schema && c->bytes == bytes &&
        c->fe_abi <= FE_POSIX_ABI_VERSION &&
        !(c->feature_bits & ~FE_FEATURE_KNOWN) &&
        !(c->granted_authority & ~(FE_CAP_NET|FE_CAP_WARP|FE_CAP_EVENT|FE_CAP_FILES|FE_CAP_HOST_INTENT));
}

static fb_i32 caps_write(const void *c, fb_u32 n, fb_u8 *p, fb_u32 cap) {
    fb_u32 i, word;
    if (!p) return FE_ERR_INVALID;
    if (cap < n) return FE_ERR_OVERFLOW;
    for (i = 0; i < n; i += 4) {
        fb_mem_copy(&word,(const fb_u8 *)c+i,4);
        fb_wr_u32(p+i,word);
    }
    return (fb_i32)n;
}

static void caps_read(const fb_u8 *p, fb_u32 n, void *out) {
    fb_u32 i, word;
    for (i = 0; i < n; i += 4) {
        word = fb_rd_u32(p+i);
        fb_mem_copy((fb_u8 *)out+i,&word,4);
    }
}

fb_i32 fe_host_caps_encode(const fe_host_caps_t *c, fb_u8 *p, fb_u32 cap) {
    if (!c || !caps_ok(c,FE_HOST_CAPS_SCHEMA,FE_HOST_CAPS_BYTES)) return FE_ERR_INVALID;
    return caps_write(c,FE_HOST_CAPS_BYTES,p,cap);
}

fb_i32 fe_host_caps_decode(const fb_u8 *p, fb_u32 n, fe_host_caps_t *out) {
    fe_host_caps_t c;
    if (!p || !out || n != FE_HOST_CAPS_BYTES) return FE_ERR_INVALID;
    caps_read(p,n,&c);
    if (!caps_ok(&c,FE_HOST_CAPS_SCHEMA,n)) return FE_ERR_INVALID;
    *out = c;
    return FE_OK;
}

static int caps_v2_ok(const fe_host_caps_v2_t *c) {
    return caps_ok(&c->prefix,FE_HOST_CAPS_SCHEMA_V2,FE_HOST_CAPS_V2_BYTES) &&
        !(c->granted_coproc_bits & ~FE_COPROC_ALL) &&
        !c->reserved[0] && !c->reserved[1];
}

fb_i32 fe_host_caps_v2_encode(const fe_host_caps_v2_t *c, fb_u8 *p, fb_u32 cap) {
    if (!c || !caps_v2_ok(c)) return FE_ERR_INVALID;
    return caps_write(c,FE_HOST_CAPS_V2_BYTES,p,cap);
}

fb_i32 fe_host_caps_v2_decode(const fb_u8 *p, fb_u32 n, fe_host_caps_v2_t *out) {
    fe_host_caps_v2_t c;
    if (!p || !out || n != FE_HOST_CAPS_V2_BYTES) return FE_ERR_INVALID;
    caps_read(p,n,&c);
    if (!caps_v2_ok(&c)) return FE_ERR_INVALID;
    *out = c;
    return FE_OK;
}

fb_i32 fe_world_request(const fe_view_t *v, fb_u8 *p, fb_u32 cap) {
    fb_u32 k, n;
    fe_view_t check;
    if (!v || !p || !(k = world_floats(v->op))) return FE_ERR_INVALID;
    n = 4*k + (array_query(v->op) ? 8U : 4U);
    if (cap < n) return FE_ERR_OVERFLOW;
    write_floats(p, v->f, k);
    fb_wr_u32(p+4*k, v->u[0]);
    if (array_query(v->op)) fb_wr_u32(p+4*k+4, v->u[1]);
    return fe_request_decode(v->op, p, n, &check) ? FE_ERR_INVALID : (fb_i32)n;
}

/* Array results carry required and written counts. Never silently truncate. */
fb_i32 fe_reply_encode(const fe_view_t *v, const fb_u32 *ids, const fe_world_tri_t *tris,
                       fb_u8 *p, fb_u32 cap) {
    fb_u32 i, stride, n;
    fb_u8 *dst;
    if (!v || !p || cap < 4) return FE_ERR_INVALID;
    switch (v->op) {
    case FE_SYS_VFS_STAT:
    case FE_SYS_ASSET_FIND:
        fb_wr_u32(p, v->u[0]);
        return 4;
    case FE_SYS_CVAR_GET_F32:
    case FE_SYS_WORLD_LIGHT_PROBE:
        fb_wr_f32(p, v->f[0]);
        return 4;
    case FE_SYS_WORLD_NAV_NEXT:
        if (cap < 16) return FE_ERR_OVERFLOW;
        fb_wr_u32(p, v->u[0]);
        write_floats(p+4, v->f, 3);
        return 16;
    case FE_SYS_WORLD_RAYCAST:
    case FE_SYS_WORLD_SWEEP_CAPSULE:
        if (cap < 40) return FE_ERR_OVERFLOW;
        fb_wr_u32(p, v->u[0]);
        write_floats(p+4, v->f, 7);
        fb_wr_u32(p+32, v->u[1]);
        fb_wr_u32(p+36, v->u[2]);
        return 40;
    case FE_SYS_WORLD_QUERY_TRIS:
    case FE_SYS_WORLD_OVERLAP_SPHERE:
        stride = v->op == FE_SYS_WORLD_QUERY_TRIS ? 44U : 4U;
        n = v->u[1];
        if (cap < 8 || n > v->u[0] || n > FE_MAX_QUERY || n > (cap-8)/stride ||
            (n && (stride == 4 ? !ids : !tris))) return FE_ERR_OVERFLOW;
        fb_wr_u32(p, v->u[0]);
        fb_wr_u32(p+4, n);
        for (i = 0; i < n; ++i) {
            dst = p+8+stride*i;
            if (stride == 4) fb_wr_u32(dst, ids[i]);
            else {
                write_floats(dst, tris[i].v0, 3);
                write_floats(dst+12, tris[i].v1, 3);
                write_floats(dst+24, tris[i].v2, 3);
                fb_wr_u32(dst+36, tris[i].surface_flags);
                fb_wr_u32(dst+40, tris[i].entity_id);
            }
        }
        return (fb_i32)(8+stride*n);
    default: return FE_ERR_UNSUPPORTED;
    }
}

fb_i32 fe_world_result(fb_u32 op, const fb_u8 *p, fb_u32 n, fe_view_t *v) {
    if (!v || !p) return FE_ERR_INVALID;
    fb_mem_zero(v, sizeof(*v));
    v->op = op;
    if (op == FE_SYS_WORLD_NAV_NEXT) {
        if (n != 16 || fb_rd_u32(p) > 1 || !read_floats(p+4, v->f, 3)) return FE_ERR_INVALID;
        v->u[0] = fb_rd_u32(p);
        return FE_OK;
    }
    if (op == FE_SYS_WORLD_LIGHT_PROBE || op == FE_SYS_CVAR_GET_F32)
        return n == 4 && read_floats(p, v->f, 1) ? FE_OK : FE_ERR_INVALID;
    if ((op != FE_SYS_WORLD_RAYCAST && op != FE_SYS_WORLD_SWEEP_CAPSULE) ||
        n != 40 || fb_rd_u32(p) > 1 || !read_floats(p+4, v->f, 7)) return FE_ERR_INVALID;
    v->u[0] = fb_rd_u32(p);
    v->u[1] = fb_rd_u32(p+32);
    v->u[2] = fb_rd_u32(p+36);
    return FE_OK;
}

fb_i32 fe_world_move_slide(fe_host_h h, const fe_move_slide_in_t *in, fe_move_slide_out_t *out) {
    fe_view_t query, hit;
    fb_u8 req[36], rsp[40];
    fb_u32 i, pass;
    float dt, dot;
    if (!in || !out || !(in->dt_sec > 0 && in->dt_sec <= 0.1f)) return FE_ERR_INVALID;
    fb_mem_zero(out, sizeof(*out));
    query.op = FE_SYS_WORLD_SWEEP_CAPSULE;
    query.u[0] = in->layer_mask;
    query.f[6] = in->radius;
    query.f[7] = in->height;
    dt = in->dt_sec;
    for (i = 0; i < 3; ++i) {
        out->pos[i] = in->pos[i];
        out->vel[i] = in->vel[i];
    }
    /* Sweep returns fraction of displacement travelled in f[0]. */
    for (pass = 0; pass < 4 && dt > 0; ++pass) {
        for (i = 0; i < 3; ++i) {
            query.f[i] = out->pos[i];
            query.f[i+3] = out->vel[i]*dt;
        }
        if (fe_world_request(&query, req, 36) != 36 ||
            fe_sys(h, query.op, req, 36, rsp, 40) != 40 ||
            fe_world_result(query.op, rsp, 40, &hit) || hit.f[0] < 0 || hit.f[0] > 1)
            return FE_ERR_INVALID;
        for (i = 0; i < 3; ++i) out->pos[i] += query.f[i+3]*hit.f[0];
        if (!hit.u[0]) break;
        out->collided = 1;
        if (hit.f[5] > 0.7f) out->on_ground = 1;
        dot = 0;
        for (i = 0; i < 3; ++i) {
            out->ground_normal[i] = hit.f[i+4];
            dot += hit.f[i+4]*out->vel[i];
        }
        if (dot >= 0) break;
        for (i = 0; i < 3; ++i) out->vel[i] -= dot*hit.f[i+4];
        dt *= 1.0f-hit.f[0];
    }
    return FE_OK;
}

fb_i32 fe_world_query_tris(fe_host_h h, const float *lo, const float *hi,
                          fb_u32 mask, fb_u8 *rsp, fb_u32 cap) {
    fb_u8 req[32];
    fb_i32 n;
    fb_u32 count, i;
    float check[9];
    if (!lo || !hi || !rsp || cap < 8 || cap > 8 + 44*FE_MAX_QUERY) return FE_ERR_INVALID;
    write_floats(req, lo, 3);
    write_floats(req+12, hi, 3);
    fb_wr_u32(req+24, mask);
    fb_wr_u32(req+28, (cap-8)/44);
    n = fe_sys(h, FE_SYS_WORLD_QUERY_TRIS, req, 32, rsp, cap);
    if (n < 8 || (fb_u32)n > cap) return FE_ERR_INVALID;
    count = fb_rd_u32(rsp+4);
    if (count != fb_rd_u32(rsp) || count > (cap-8)/44 || 8+count*44 != (fb_u32)n)
        return FE_ERR_OVERFLOW;
    for (i = 0; i < count; ++i)
        if (!read_floats(rsp+8+44*i, check, 9)) return FE_ERR_INVALID;
    return (fb_i32)count;
}

fb_i32 fe_frame_rgba8(fb_u8 *tx, fb_u32 cap, fb_u32 texture, fb_u32 w,
                      fb_u32 h, fb_u8 **pixels) {
    fb_u32 end, total;
    if (!pixels) return FE_ERR_INVALID;
    *pixels = 0;
    if (!texture || !w || !h || w > FE_MAX_TEXTURE_EDGE || h > FE_MAX_TEXTURE_EDGE)
        return FE_ERR_INVALID;
    if (w > FE_MAX_TEX_UPLOAD_BYTES / 4U / h) return FE_ERR_OVERFLOW;
    end = 24U + 4U*w*h;
    total = (end + 15U) & ~15U;
    if (!tx || total > cap) return FE_ERR_OVERFLOW;
    fb_wr_u32(tx, FE_CMD_TEX_UPLOAD_RGBA8);
    fb_wr_u32(tx+4, end-8U);
    fb_wr_u32(tx+8, texture);
    fb_wr_u32(tx+12, w);
    fb_wr_u32(tx+16, h);
    fb_wr_u32(tx+20, 0U);
    fb_mem_zero(tx+end, total-end);
    *pixels = tx+24;
    return (fb_i32)total;
}

/* STAT takes the same path suffix as READ. Capture it before the first
 * response so that a destination can reuse the path's storage. */
static fb_u32 read_path(fb_u8 *req, const char *path) {
    fb_u32 len;
    if (!path) return 0;
    len = fb_cstr_len(path);
    if (!len || len > 512) return 0;
    fb_wr_u32(req+8, len);
    fb_mem_copy(req+12, path, len);
    return 12+len;
}

static fb_i32 read_chunk(fe_host_h h, fb_u8 *req, fb_u32 n, fb_u32 offset,
                         fb_u8 *dst, fb_u32 size) {
    fb_i32 got;
    fb_wr_u32(req, offset);
    fb_wr_u32(req+4, size);
    got = fe_sys(h, FE_SYS_VFS_READ, req, n, dst, size);
    return got > (fb_i32)size ? FE_ERR_INVALID : got;
}

fb_i32 fe_read_at(fe_host_h h, const char *path, fb_u32 offset, fb_u8 *dst, fb_u32 size) {
    fb_u8 req[524];
    fb_u32 n = read_path(req, path);
    if (!n || !dst || !size || size > FE_MAX_RESPONSE || offset > 0xffffffffU-size)
        return FE_ERR_INVALID;
    return read_chunk(h, req, n, offset, dst, size);
}

fb_i32 fe_read_file(fe_host_h h, const char *path, fb_u8 *dst, fb_u32 cap) {
    fb_u8 req[524], rsp[4];
    fb_u32 n = read_path(req, path), size, at = 0, chunk;
    if (!n || !dst) return FE_ERR_INVALID;
    if (fe_sys(h, FE_SYS_VFS_STAT, req+8, n-8, rsp, 4) != 4) return FE_ERR_NOT_FOUND;
    size = fb_rd_u32(rsp);
    if (!size || size > cap || size > 0x7fffffffU) return FE_ERR_OVERFLOW;
    while (at < size) {
        chunk = size-at > FE_MAX_RESPONSE ? FE_MAX_RESPONSE : size-at;
        if (read_chunk(h, req, n, at, dst+at, chunk) != (fb_i32)chunk)
            return FE_ERR_INVALID;
        at += chunk;
    }
    return (fb_i32)size;
}

fb_i32 fe_cmd_resource_destroy(fe_cmd_ring_t *r, const fe_resource_destroy_t *desc) {
    fb_u8 p[16];
    if (!r || !desc || !desc->id) return fail_ring(r);
    switch (desc->kind) {
    case FE_RESOURCE_TEXTURE:
        fb_wr_u32(p, desc->id);
        fb_wr_u32(p + 4, 0U);
        fb_wr_u32(p + 8, 0U);
        fb_wr_u32(p + 12, FE_TEX_RELEASE);
        return fe_cmd_ring_push(r, FE_CMD_TEX_UPLOAD_RGBA8, 0U, p, 16U);
    case FE_RESOURCE_BUFFER:
        return fe_cmd_gpu_buffer(r, desc->id, 0U, 0U, 0, 0U);
    case FE_RESOURCE_MESH:
        fb_wr_u32(p, desc->id);
        fb_wr_u32(p + 4, 0U);
        fb_wr_u32(p + 8, 0U);
        return fe_cmd_ring_push(r, FE_CMD_MESH_UPLOAD, 0U, p, 12U);
    default:
        return fail_ring(r);
    }
}
