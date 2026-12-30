/*
 * fb_vec.c - Strict ISO C89 FGS1 Marshalled Quadratic-Bezier Slug Vector Library
 *
 * Zero malloc, zero libc headers, zero host libm, zero globals.
 */
#include "fb_vec.h"
#include "fb_font_iso3098.h"
#include "board/fb_bios_font.h"

/* --- IEEE-754 Bit Helpers & Zero-libm Math --- */

static fb_u32 f32_to_bits(float v) {
    fb_u32 bits;
    fb_mem_copy(&bits, &v, 4U);
    return bits;
}

static int f32_is_finite(float v) {
    return (f32_to_bits(v) & 0x7F800000U) != 0x7F800000U;
}

static float f32_canon(float v) {
    /* Eliminate -0.0f so exact IEEE-754 bit equality never splits on signed zero. */
    return (v == 0.0f) ? 0.0f : v;
}

static float f32_abs(float v) {
    return (v < 0.0f) ? -v : v;
}

static float f32_min(float a, float b) {
    return (a < b) ? a : b;
}

static float f32_max(float a, float b) {
    return (a > b) ? a : b;
}

static float f32_clamp(float v, float lo, float hi) {
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

static float fb_vec_sqrtf(float x) {
    if (x <= 0.0f) {
        return 0.0f;
    }
#if defined(__clang__) || defined(__GNUC__)
    return __builtin_sqrtf(x);
#else
    {
        float g = (x > 1.0f) ? (x * 0.5f) : 1.0f;
        int i;
        for (i = 0; i < 12; ++i) {
            g = 0.5f * (g + x / g);
        }
        return g;
    }
#endif
}

/* --- Complete 6 Papers x 8 Pens TX-02 Palette Table (R in low byte, A in high byte) --- */

#define RGBA8(r, g, b, a) \
    ((fb_u32)(r) | ((fb_u32)(g) << 8) | ((fb_u32)(b) << 16) | ((fb_u32)(a) << 24))

static const fb_u32 g_paper_rgba8[6] = {
    RGBA8(0xF4U, 0xF2U, 0xECU, 0xFFU), /* 0 archival_bond (#F4F2EC) */
    RGBA8(0xEAU, 0xECU, 0xE7U, 0xFFU), /* 1 vellum        (#EAECE7) */
    RGBA8(0xF1U, 0xEFU, 0xE7U, 0xFFU), /* 2 fanfold       (#F1EFE7) */
    RGBA8(0xC8U, 0xCDU, 0xD4U, 0xFFU), /* 3 anodized_al   (#C8CDD4) */
    RGBA8(0x10U, 0x26U, 0x1FU, 0xFFU), /* 4 pcb_dark      (#10261F) */
    RGBA8(0x00U, 0x00U, 0x00U, 0x00U)  /* 5 clear         (transparent) */
};

static const fb_u32 g_pen_palette[6][8] = {
    /* 0 archival_bond */
    {
        RGBA8(0x14U, 0x17U, 0x1AU, 0xFFU),
        RGBA8(0x0AU, 0x6BU, 0x6EU, 0xFFU),
        RGBA8(0x2AU, 0x7BU, 0x9BU, 0xFFU),
        RGBA8(0xD9U, 0x16U, 0x32U, 0xFFU),
        RGBA8(0x66U, 0x6AU, 0x70U, 0xFFU),
        RGBA8(0xE0U, 0x52U, 0x18U, 0xFFU),
        RGBA8(0xF4U, 0xF2U, 0xECU, 0xFFU),
        RGBA8(0xF2U, 0xF5U, 0xF7U, 0xFFU)
    },
    /* 1 vellum */
    {
        RGBA8(0x14U, 0x17U, 0x1AU, 0xFFU),
        RGBA8(0x0AU, 0x6BU, 0x6EU, 0xFFU),
        RGBA8(0x2AU, 0x7BU, 0x9BU, 0xFFU),
        RGBA8(0xD9U, 0x16U, 0x32U, 0xFFU),
        RGBA8(0x66U, 0x6AU, 0x70U, 0xFFU),
        RGBA8(0xE0U, 0x52U, 0x18U, 0xFFU),
        RGBA8(0xEAU, 0xECU, 0xE7U, 0xFFU),
        RGBA8(0xF2U, 0xF5U, 0xF7U, 0xFFU)
    },
    /* 2 fanfold */
    {
        RGBA8(0x14U, 0x17U, 0x1AU, 0xFFU),
        RGBA8(0x0AU, 0x6BU, 0x6EU, 0xFFU),
        RGBA8(0x2AU, 0x7BU, 0x9BU, 0xFFU),
        RGBA8(0xD9U, 0x16U, 0x32U, 0xFFU),
        RGBA8(0x66U, 0x6AU, 0x70U, 0xFFU),
        RGBA8(0xE0U, 0x52U, 0x18U, 0xFFU),
        RGBA8(0xF1U, 0xEFU, 0xE7U, 0xFFU),
        RGBA8(0xF2U, 0xF5U, 0xF7U, 0xFFU)
    },
    /* 3 anodized_al */
    {
        RGBA8(0x14U, 0x17U, 0x1AU, 0xFFU),
        RGBA8(0x0AU, 0x6BU, 0x6EU, 0xFFU),
        RGBA8(0x2AU, 0x7BU, 0x9BU, 0xFFU),
        RGBA8(0xD9U, 0x16U, 0x32U, 0xFFU),
        RGBA8(0x66U, 0x6AU, 0x70U, 0xFFU),
        RGBA8(0xE0U, 0x52U, 0x18U, 0xFFU),
        RGBA8(0xC8U, 0xCDU, 0xD4U, 0xFFU),
        RGBA8(0xF2U, 0xF5U, 0xF7U, 0xFFU)
    },
    /* 4 pcb_dark */
    {
        RGBA8(0xF2U, 0xF5U, 0xF7U, 0xFFU),
        RGBA8(0x0AU, 0x6BU, 0x6EU, 0xFFU),
        RGBA8(0x2AU, 0x7BU, 0x9BU, 0xFFU),
        RGBA8(0xD9U, 0x16U, 0x32U, 0xFFU),
        RGBA8(0x8FU, 0xA3U, 0x9EU, 0xFFU),
        RGBA8(0xE0U, 0x52U, 0x18U, 0xFFU),
        RGBA8(0x10U, 0x26U, 0x1FU, 0xFFU),
        RGBA8(0xF2U, 0xF5U, 0xF7U, 0xFFU)
    },
    /* 5 clear */
    {
        RGBA8(0x14U, 0x17U, 0x1AU, 0xFFU),
        RGBA8(0x0AU, 0x6BU, 0x6EU, 0xFFU),
        RGBA8(0x2AU, 0x7BU, 0x9BU, 0xFFU),
        RGBA8(0xD9U, 0x16U, 0x32U, 0xFFU),
        RGBA8(0x66U, 0x6AU, 0x70U, 0xFFU),
        RGBA8(0xE0U, 0x52U, 0x18U, 0xFFU),
        RGBA8(0x00U, 0x00U, 0x00U, 0x00U),
        RGBA8(0xF2U, 0xF5U, 0xF7U, 0xFFU)
    }
};

#undef RGBA8

fb_u32 fb_vec_paper_rgba8(fb_u8 paper_id) {
    return g_paper_rgba8[(paper_id < 6U) ? paper_id : 0U];
}

fb_u32 fb_vec_pen_rgba8(fb_u8 paper_id, fb_u8 pen_id) {
    return g_pen_palette[(paper_id < 6U) ? paper_id : 0U][pen_id & 7U];
}

fb_u32 fb_vec_asset_charge(fb_u32 slab_bytes, fb_u32 curve_count, fb_u32 shape_count) {
    fb_u32 curve_bytes = curve_count * 24U;
    fb_u32 shape_bytes = shape_count * 64U;
    fb_u32 band_est = curve_count * 16U + shape_count * 64U;
    fb_u32 total = slab_bytes + curve_bytes + shape_bytes + band_est;
    return (total < slab_bytes) ? 0xFFFFFFFFU : total;
}

/* --- Canonical 6-Type FGS1 Descriptor Specification --- */

typedef struct {
    fb_u32 id;
    fb_u16 tag;
    fb_u16 arity;
    fb_u32 off;
    fb_u32 ref;
} vec_field_spec_t;

typedef struct {
    fb_u32 id;
    fb_u32 stride;
    fb_u32 field_offset;
    fb_u32 field_count;
} vec_type_spec_t;

static const vec_field_spec_t g_vec_fields[48] = {
    /* Type 1: FB_VEC_SHEET (16 fields, offset 0) */
    {  1U, (fb_u16)FE_FGS_U32,    1U,  0U, 0U },
    {  2U, (fb_u16)FE_FGS_U32,    1U,  4U, 0U },
    {  3U, (fb_u16)FE_FGS_U32,    1U,  8U, 0U },
    {  4U, (fb_u16)FE_FGS_U32,    1U, 12U, 0U },
    {  5U, (fb_u16)FE_FGS_U32,    1U, 16U, 0U },
    {  6U, (fb_u16)FE_FGS_U32,    1U, 20U, 0U },
    {  7U, (fb_u16)FE_FGS_HANDLE, 1U, 24U, 2U },
    {  8U, (fb_u16)FE_FGS_HANDLE, 1U, 28U, 3U },
    {  9U, (fb_u16)FE_FGS_HANDLE, 1U, 32U, 4U },
    { 10U, (fb_u16)FE_FGS_HANDLE, 1U, 36U, 5U },
    { 11U, (fb_u16)FE_FGS_HANDLE, 1U, 40U, 6U },
    { 12U, (fb_u16)FE_FGS_F32,    1U, 44U, 0U },
    { 13U, (fb_u16)FE_FGS_F32,    1U, 48U, 0U },
    { 14U, (fb_u16)FE_FGS_F32,    1U, 52U, 0U },
    { 15U, (fb_u16)FE_FGS_U32,    1U, 56U, 0U },
    { 16U, (fb_u16)FE_FGS_U32,    1U, 60U, 0U },
    /* Type 2: FB_VEC_CURVE (6 fields, offset 16) */
    {  1U, (fb_u16)FE_FGS_F32,    1U,  0U, 0U },
    {  2U, (fb_u16)FE_FGS_F32,    1U,  4U, 0U },
    {  3U, (fb_u16)FE_FGS_F32,    1U,  8U, 0U },
    {  4U, (fb_u16)FE_FGS_F32,    1U, 12U, 0U },
    {  5U, (fb_u16)FE_FGS_F32,    1U, 16U, 0U },
    {  6U, (fb_u16)FE_FGS_F32,    1U, 20U, 0U },
    /* Type 3: FB_VEC_SHAPE (8 fields, offset 22) */
    {  1U, (fb_u16)FE_FGS_U32,    1U,  0U, 0U },
    {  2U, (fb_u16)FE_FGS_U32,    1U,  4U, 0U },
    {  3U, (fb_u16)FE_FGS_F32,    1U,  8U, 0U },
    {  4U, (fb_u16)FE_FGS_F32,    1U, 12U, 0U },
    {  5U, (fb_u16)FE_FGS_F32,    1U, 16U, 0U },
    {  6U, (fb_u16)FE_FGS_F32,    1U, 20U, 0U },
    {  7U, (fb_u16)FE_FGS_U32,    1U, 24U, 0U },
    {  8U, (fb_u16)FE_FGS_U32,    1U, 28U, 0U },
    /* Type 4: FB_VEC_INSTANCE (10 fields, offset 30) */
    {  1U, (fb_u16)FE_FGS_U32,    1U,  0U, 0U },
    {  2U, (fb_u16)FE_FGS_U32,    1U,  4U, 0U },
    {  3U, (fb_u16)FE_FGS_F32,    1U,  8U, 0U },
    {  4U, (fb_u16)FE_FGS_F32,    1U, 12U, 0U },
    {  5U, (fb_u16)FE_FGS_F32,    1U, 16U, 0U },
    {  6U, (fb_u16)FE_FGS_F32,    1U, 20U, 0U },
    {  7U, (fb_u16)FE_FGS_F32,    1U, 24U, 0U },
    {  8U, (fb_u16)FE_FGS_F32,    1U, 28U, 0U },
    {  9U, (fb_u16)FE_FGS_U32,    1U, 32U, 0U },
    { 10U, (fb_u16)FE_FGS_U32,    1U, 36U, 0U },
    /* Type 5: FB_VEC_CLIP (4 fields, offset 40) */
    {  1U, (fb_u16)FE_FGS_F32,    1U,  0U, 0U },
    {  2U, (fb_u16)FE_FGS_F32,    1U,  4U, 0U },
    {  3U, (fb_u16)FE_FGS_F32,    1U,  8U, 0U },
    {  4U, (fb_u16)FE_FGS_F32,    1U, 12U, 0U },
    /* Type 6: FB_VEC_GLYPH_METRIC (4 fields, offset 44) */
    {  1U, (fb_u16)FE_FGS_U32,    1U,  0U, 0U },
    {  2U, (fb_u16)FE_FGS_U32,    1U,  4U, 0U },
    {  3U, (fb_u16)FE_FGS_F32,    1U,  8U, 0U },
    {  4U, (fb_u16)FE_FGS_F32,    1U, 12U, 0U }
};

static const vec_type_spec_t g_vec_types[6] = {
    { 1U, FB_VEC_SHEET_STRIDE,    0U, 16U },
    { 2U, FB_VEC_CURVE_STRIDE,   16U,  6U },
    { 3U, FB_VEC_SHAPE_STRIDE,   22U,  8U },
    { 4U, FB_VEC_INSTANCE_STRIDE, 30U, 10U },
    { 5U, FB_VEC_CLIP_STRIDE,    40U,  4U },
    { 6U, FB_VEC_GLYPH_STRIDE,   44U,  4U }
};

/* 24 header + 6*16 type hdrs + 48*16 fields = 888 bytes before slot table */
#define FB_VEC_SLOTS_OFFSET 888U

/* --- Exact Semantic Validator --- */

static const fb_u8 *vec_slot_by_handle(
    const fb_u8 *slots,
    fb_u32 ns,
    fb_u32 handle,
    fb_u32 expected_type,
    fb_u32 *out_count,
    fb_u32 *out_off
) {
    fb_u32 idx;
    const fb_u8 *s;
    if (handle == 0U) {
        return (const fb_u8 *)0;
    }
    idx = FE_ALLOC_INDEX(handle);
    if (idx == 0U || idx > ns) {
        return (const fb_u8 *)0;
    }
    s = slots + (idx - 1U) * 16U;
    if (fb_rd_u32(s) != handle || fb_rd_u32(s + 4U) != expected_type) {
        return (const fb_u8 *)0;
    }
    if (out_count) *out_count = fb_rd_u32(s + 8U);
    if (out_off) *out_off = fb_rd_u32(s + 12U);
    return s;
}

int fb_vec_validate_ex(
    const fb_u8 *data,
    fb_u32 len,
    int allow_external_slab_refs,
    fb_vec_view_t *out_view
) {
    fe_bytes_t raw;
    fb_u32 nt, ns, root_h, at, ti, fi;
    const fb_u8 *slots;
    fb_u32 root_cnt = 0U, root_off = 0U;
    const fb_u8 *sheet;
    fb_u32 h_curves, h_shapes, h_insts, h_clips, h_glyphs;
    fb_u32 used_slots = 0U;
    fb_u32 ref_cnt = 1U;
    fb_vec_view_t v;
    fb_u32 i, k;

    if (!data || len < FB_VEC_SLOTS_OFFSET + 16U + FB_VEC_SHEET_STRIDE || len > FE_MAX_VEC_SLAB_BYTES) {
        return 0;
    }
    raw.p = data;
    raw.n = len;
    if (fe_marshal_validate(raw) != FE_OK) {
        return 0;
    }

    nt = fb_rd_u32(data + 8U);
    ns = fb_rd_u32(data + 12U);
    root_h = fb_rd_u32(data + 20U);
    if (nt != 6U || ns < 1U || ns > 6U) {
        return 0;
    }

    /* Exact schema verification of all 6 types and 48 fields */
    at = 24U;
    for (ti = 0U; ti < 6U; ++ti) {
        const vec_type_spec_t *ts = &g_vec_types[ti];
        if (at + 16U > len) return 0;
        if (fb_rd_u32(data + at) != ts->id
            || fb_rd_u32(data + at + 4U) != 1U
            || fb_rd_u32(data + at + 8U) != ts->stride
            || fb_rd_u32(data + at + 12U) != ts->field_count) {
            return 0;
        }
        at += 16U;
        for (fi = 0U; fi < ts->field_count; ++fi) {
            const vec_field_spec_t *fs = &g_vec_fields[ts->field_offset + fi];
            if (at + 16U > len) return 0;
            if (fb_rd_u32(data + at) != fs->id
                || fb_rd_u16(data + at + 4U) != fs->tag
                || fb_rd_u16(data + at + 6U) != fs->arity
                || fb_rd_u32(data + at + 8U) != fs->off
                || fb_rd_u32(data + at + 12U) != fs->ref) {
                return 0;
            }
            at += 16U;
        }
    }
    if (at != FB_VEC_SLOTS_OFFSET) {
        return 0;
    }

    slots = data + FB_VEC_SLOTS_OFFSET;
    if (!vec_slot_by_handle(slots, ns, root_h, FB_VEC_TYPE_SHEET, &root_cnt, &root_off)) {
        return 0;
    }
    if (root_cnt != 1U) {
        return 0;
    }
    used_slots |= (1U << (FE_ALLOC_INDEX(root_h) - 1U));

    fb_mem_zero(&v, (fb_u32)sizeof(v));
    v.slab = data;
    v.slab_len = len;
    sheet = data + root_off;

    v.schema_rev = fb_rd_u32(sheet + 0U);
    v.w_mm_x10 = fb_rd_u32(sheet + 4U);
    v.h_mm_x10 = fb_rd_u32(sheet + 8U);
    v.paper_id = fb_rd_u32(sheet + 12U);
    v.medium_id = fb_rd_u32(sheet + 16U);
    v.flags = fb_rd_u32(sheet + 20U);
    h_curves = fb_rd_u32(sheet + 24U);
    h_shapes = fb_rd_u32(sheet + 28U);
    h_insts = fb_rd_u32(sheet + 32U);
    h_clips = fb_rd_u32(sheet + 36U);
    h_glyphs = fb_rd_u32(sheet + 40U);
    v.font_ascender_em = fb_rd_f32(sheet + 44U);
    v.font_descender_em = fb_rd_f32(sheet + 48U);
    v.font_line_gap_em = fb_rd_f32(sheet + 52U);

    if (v.schema_rev != FB_VEC_SCHEMA_REV
        || v.paper_id > 5U
        || v.medium_id > 3U
        || v.flags != 0U
        || fb_rd_u32(sheet + 56U) != 0U
        || fb_rd_u32(sheet + 60U) != 0U) {
        return 0;
    }
    if (!f32_is_finite(v.font_ascender_em)
        || !f32_is_finite(v.font_descender_em)
        || !f32_is_finite(v.font_line_gap_em)) {
        return 0;
    }
    if (h_glyphs == 0U) {
        if (v.font_ascender_em != 0.0f
            || v.font_descender_em != 0.0f
            || v.font_line_gap_em != 0.0f) {
            return 0;
        }
    } else {
        if (v.font_ascender_em < 0.0f
            || v.font_descender_em > 0.0f
            || v.font_line_gap_em < 0.0f) {
            return 0;
        }
    }

    /* curves_slot nullable iff shapes_slot == 0 */
    if ((h_curves == 0U) != (h_shapes == 0U)) {
        return 0;
    }

    if (h_curves != 0U) {
        fb_u32 off = 0U, bit;
        if (!vec_slot_by_handle(slots, ns, h_curves, FB_VEC_TYPE_CURVE, &v.curve_count, &off)) return 0;
        bit = 1U << (FE_ALLOC_INDEX(h_curves) - 1U);
        if ((used_slots & bit) != 0U) return 0;
        used_slots |= bit;
        ref_cnt += 1U;
        v.curves_ptr = data + off;
    }
    if (h_shapes != 0U) {
        fb_u32 off = 0U, bit;
        if (!vec_slot_by_handle(slots, ns, h_shapes, FB_VEC_TYPE_SHAPE, &v.shape_count, &off)) return 0;
        bit = 1U << (FE_ALLOC_INDEX(h_shapes) - 1U);
        if ((used_slots & bit) != 0U) return 0;
        used_slots |= bit;
        ref_cnt += 1U;
        v.shapes_ptr = data + off;
    }
    if (h_insts != 0U) {
        fb_u32 off = 0U, bit;
        if (!vec_slot_by_handle(slots, ns, h_insts, FB_VEC_TYPE_INSTANCE, &v.instance_count, &off)) return 0;
        bit = 1U << (FE_ALLOC_INDEX(h_insts) - 1U);
        if ((used_slots & bit) != 0U) return 0;
        used_slots |= bit;
        ref_cnt += 1U;
        v.instances_ptr = data + off;
    }
    if (h_clips != 0U) {
        fb_u32 off = 0U, bit;
        if (!vec_slot_by_handle(slots, ns, h_clips, FB_VEC_TYPE_CLIP, &v.clip_count, &off)) return 0;
        bit = 1U << (FE_ALLOC_INDEX(h_clips) - 1U);
        if ((used_slots & bit) != 0U) return 0;
        used_slots |= bit;
        ref_cnt += 1U;
        v.clips_ptr = data + off;
    }
    if (h_glyphs != 0U) {
        fb_u32 off = 0U, bit;
        if (!vec_slot_by_handle(slots, ns, h_glyphs, FB_VEC_TYPE_GLYPH_METRIC, &v.glyph_count, &off)) return 0;
        bit = 1U << (FE_ALLOC_INDEX(h_glyphs) - 1U);
        if ((used_slots & bit) != 0U) return 0;
        used_slots |= bit;
        ref_cnt += 1U;
        v.glyphs_ptr = data + off;
    }

    /* Zero dead/unreferenced slots */
    if (ref_cnt != ns) {
        return 0;
    }

    /* Per-slab caps */
    if (v.curve_count > FE_MAX_VEC_CURVES
        || v.shape_count > FE_MAX_VEC_SHAPES
        || v.clip_count > FE_MAX_VEC_CLIPS
        || v.glyph_count > FE_MAX_VEC_GLYPHS) {
        return 0;
    }

    /* Curves: all f32 finite */
    for (i = 0U; i < v.curve_count; ++i) {
        const fb_u8 *c = v.curves_ptr + i * FB_VEC_CURVE_STRIDE;
        if (!f32_is_finite(fb_rd_f32(c + 0U))
            || !f32_is_finite(fb_rd_f32(c + 4U))
            || !f32_is_finite(fb_rd_f32(c + 8U))
            || !f32_is_finite(fb_rd_f32(c + 12U))
            || !f32_is_finite(fb_rd_f32(c + 16U))
            || !f32_is_finite(fb_rd_f32(c + 20U))) {
            return 0;
        }
    }

    /* Shapes: valid ranges, tight control-point hull inside bbox, closed bit-equal chains */
    for (i = 0U; i < v.shape_count; ++i) {
        const fb_u8 *s = v.shapes_ptr + i * FB_VEC_SHAPE_STRIDE;
        fb_u32 first = fb_rd_u32(s + 0U);
        fb_u32 cnt = fb_rd_u32(s + 4U);
        float min_x = fb_rd_f32(s + 8U);
        float min_y = fb_rd_f32(s + 12U);
        float max_x = fb_rd_f32(s + 16U);
        float max_y = fb_rd_f32(s + 20U);
        fb_u32 dpen = fb_rd_u32(s + 24U);
        fb_u32 sflags = fb_rd_u32(s + 28U);
        int in_contour = 0;
        fb_u32 sx_b = 0U, sy_b = 0U, px_b = 0U, py_b = 0U;

        if (cnt == 0U || first > v.curve_count || cnt > v.curve_count - first) {
            return 0;
        }
        if (!f32_is_finite(min_x) || !f32_is_finite(min_y)
            || !f32_is_finite(max_x) || !f32_is_finite(max_y)
            || min_x > max_x || min_y > max_y) {
            return 0;
        }
        if ((dpen > 7U && dpen != FB_VEC_PEN_NONE) || sflags != 0U) {
            return 0;
        }

        for (k = 0U; k < cnt; ++k) {
            const fb_u8 *c = v.curves_ptr + (first + k) * FB_VEC_CURVE_STRIDE;
            fb_u32 p1x_b = fb_rd_u32(c + 0U);
            fb_u32 p1y_b = fb_rd_u32(c + 4U);
            fb_u32 p3x_b = fb_rd_u32(c + 16U);
            fb_u32 p3y_b = fb_rd_u32(c + 20U);
            float p1x = fb_rd_f32(c + 0U);
            float p1y = fb_rd_f32(c + 4U);
            float p2x = fb_rd_f32(c + 8U);
            float p2y = fb_rd_f32(c + 12U);
            float p3x = fb_rd_f32(c + 16U);
            float p3y = fb_rd_f32(c + 20U);

            if (p1x < min_x || p1x > max_x || p1y < min_y || p1y > max_y
                || p2x < min_x || p2x > max_x || p2y < min_y || p2y > max_y
                || p3x < min_x || p3x > max_x || p3y < min_y || p3y > max_y) {
                return 0;
            }
            if (!in_contour) {
                sx_b = p1x_b;
                sy_b = p1y_b;
                px_b = p3x_b;
                py_b = p3y_b;
                in_contour = (p3x_b == sx_b && p3y_b == sy_b) ? 0 : 1;
            } else {
                if (p1x_b != px_b || p1y_b != py_b) {
                    return 0;
                }
                px_b = p3x_b;
                py_b = p3y_b;
                if (p3x_b == sx_b && p3y_b == sy_b) {
                    in_contour = 0;
                }
            }
        }
        if (in_contour) {
            return 0;
        }
    }

    /* Clips: finite and ordered */
    for (i = 0U; i < v.clip_count; ++i) {
        const fb_u8 *cl = v.clips_ptr + i * FB_VEC_CLIP_STRIDE;
        float x0 = fb_rd_f32(cl + 0U);
        float y0 = fb_rd_f32(cl + 4U);
        float x1 = fb_rd_f32(cl + 8U);
        float y1 = fb_rd_f32(cl + 12U);
        if (!f32_is_finite(x0) || !f32_is_finite(y0)
            || !f32_is_finite(x1) || !f32_is_finite(y1)
            || x0 > x1 || y0 > y1) {
            return 0;
        }
    }

    /* Instances: finite, det > 0, valid refs, no sentinel collision */
    for (i = 0U; i < v.instance_count; ++i) {
        const fb_u8 *in = v.instances_ptr + i * FB_VEC_INSTANCE_STRIDE;
        fb_u32 src_slab = fb_rd_u32(in + 0U);
        fb_u32 sid = fb_rd_u32(in + 4U);
        float ix = fb_rd_f32(in + 8U);
        float iy = fb_rd_f32(in + 12U);
        float m00 = fb_rd_f32(in + 16U);
        float m01 = fb_rd_f32(in + 20U);
        float m10 = fb_rd_f32(in + 24U);
        float m11 = fb_rd_f32(in + 28U);
        fb_u32 col = fb_rd_u32(in + 32U);
        fb_u32 caf = fb_rd_u32(in + 36U);
        float det;

        if (!allow_external_slab_refs) {
            if (src_slab != 0U) return 0;
        } else {
            if (src_slab >= FB_VEC_MAX_STATIC_SLABS) return 0;
        }
        if (!f32_is_finite(ix) || !f32_is_finite(iy)
            || !f32_is_finite(m00) || !f32_is_finite(m01)
            || !f32_is_finite(m10) || !f32_is_finite(m11)) {
            return 0;
        }
        det = m00 * m11 - m01 * m10;
        if (!f32_is_finite(det) || det <= 0.0f) {
            return 0;
        }
        if ((caf >> 16) != 0U || (caf & 0xFFFFU) > v.clip_count) {
            return 0;
        }
        if (src_slab == 0U) {
            const fb_u8 *s;
            if (sid >= v.shape_count) return 0;
            s = v.shapes_ptr + sid * FB_VEC_SHAPE_STRIDE;
            if (col == 0U && fb_rd_u32(s + 24U) == FB_VEC_PEN_NONE) {
                return 0;
            }
        }
    }

    /* Glyphs: strictly ascending valid Unicode scalars, valid shape_id, finite metrics */
    {
        fb_u32 prev_cp = 0U;
        for (i = 0U; i < v.glyph_count; ++i) {
            const fb_u8 *g = v.glyphs_ptr + i * FB_VEC_GLYPH_STRIDE;
            fb_u32 cp = fb_rd_u32(g + 0U);
            fb_u32 sid = fb_rd_u32(g + 4U);
            float adv = fb_rd_f32(g + 8U);
            float lsb = fb_rd_f32(g + 12U);
            if (cp > 0x10FFFFU || (cp >= 0xD800U && cp <= 0xDFFFU)) {
                return 0;
            }
            if (i > 0U && cp <= prev_cp) {
                return 0;
            }
            prev_cp = cp;
            if (sid != FB_VEC_GLYPH_WHITESPACE && sid >= v.shape_count) {
                return 0;
            }
            if (!f32_is_finite(adv) || adv < 0.0f || !f32_is_finite(lsb)) {
                return 0;
            }
        }
    }

    if (out_view) {
        *out_view = v;
    }
    return 1;
}

int fb_vec_validate(const fb_u8 *data, fb_u32 len, fb_vec_view_t *out_view) {
    return fb_vec_validate_ex(data, len, 0, out_view);
}

/* --- Builder Lifecycle & Low-Level API --- */

int fb_vec_begin_caps(
    fb_vec_builder_t *b,
    fb_arena_t *arena,
    fb_u32 w_mm_x10,
    fb_u32 h_mm_x10,
    fb_u8 medium_id,
    fb_u8 paper_id,
    fb_u32 max_curves,
    fb_u32 max_shapes,
    fb_u32 max_instances,
    fb_u32 max_clips,
    fb_u32 max_glyphs
) {
    fb_u32 i;
    if (!b || !arena || medium_id > 3U || paper_id > 5U) {
        return 0;
    }
    if (max_curves > FE_MAX_VEC_CURVES) max_curves = FE_MAX_VEC_CURVES;
    if (max_shapes > FE_MAX_VEC_SHAPES) max_shapes = FE_MAX_VEC_SHAPES;
    if (max_clips > FE_MAX_VEC_CLIPS) max_clips = FE_MAX_VEC_CLIPS;
    if (max_glyphs > FE_MAX_VEC_GLYPHS) max_glyphs = FE_MAX_VEC_GLYPHS;

    fb_mem_zero(b, (fb_u32)sizeof(*b));
    b->w_mm_x10 = w_mm_x10;
    b->h_mm_x10 = h_mm_x10;
    b->medium_id = medium_id;
    b->paper_id = paper_id;
    b->unit_rect_shape = 0xFFFFFFFFU;
    b->unit_seg_shape = 0xFFFFFFFFU;
    b->unit_disc_shape = 0xFFFFFFFFU;
    b->cached_ring_shape = 0xFFFFFFFFU;
    for (i = 0U; i < 95U; ++i) {
        b->iso_glyph_shape[i] = 0xFFFFFFFFU;
        b->spleen_glyph_shape[i] = 0xFFFFFFFFU;
    }

    if (max_curves > 0U) {
        b->curves = (fb_vec_curve_t *)fb_arena_alloc_aligned(arena, max_curves * (fb_u32)sizeof(fb_vec_curve_t), 8U);
        if (!b->curves) return 0;
        b->curve_cap = max_curves;
    }
    if (max_shapes > 0U) {
        b->shapes = (fb_vec_shape_t *)fb_arena_alloc_aligned(arena, max_shapes * (fb_u32)sizeof(fb_vec_shape_t), 8U);
        if (!b->shapes) return 0;
        b->shape_cap = max_shapes;
    }
    if (max_instances > 0U) {
        b->instances = (fb_vec_instance_t *)fb_arena_alloc_aligned(arena, max_instances * (fb_u32)sizeof(fb_vec_instance_t), 8U);
        if (!b->instances) return 0;
        b->instance_cap = max_instances;
    }
    if (max_clips > 0U) {
        b->clips = (fb_vec_clip_t *)fb_arena_alloc_aligned(arena, max_clips * (fb_u32)sizeof(fb_vec_clip_t), 8U);
        if (!b->clips) return 0;
        b->clip_cap = max_clips;
    }
    if (max_glyphs > 0U) {
        b->glyphs = (fb_vec_glyph_metric_t *)fb_arena_alloc_aligned(arena, max_glyphs * (fb_u32)sizeof(fb_vec_glyph_metric_t), 8U);
        if (!b->glyphs) return 0;
        b->glyph_cap = max_glyphs;
    }
    return 1;
}

/* A font sheet has no paper bounds, clips, instances or implicit shapes.
 * Keep the opaque builder and its alignment requirements inside the codec. */
fb_vec_builder_t *fb_vec_begin_font(void *work, fb_u32 bytes) {
    fb_arena_t arena;
    fb_vec_builder_t *b;
    if (!work) return 0;
    fb_arena_init(&arena, work, bytes);
    b = (fb_vec_builder_t *)fb_arena_alloc_aligned(&arena, sizeof(*b), 8U);
    if (!b || !fb_vec_begin_caps(b, &arena, 0U, 0U, FB_PLOT_MED_DISPLAY_UI, 0U,
                                 FE_MAX_VEC_CURVES, FE_MAX_VEC_SHAPES, 0U, 0U, FE_MAX_VEC_GLYPHS)) {
        return 0;
    }
    return b;
}

int fb_vec_begin(
    fb_vec_builder_t *b,
    fb_arena_t *arena,
    fb_u32 w_mm_x10,
    fb_u32 h_mm_x10,
    fb_u8 medium_id,
    fb_u8 paper_id
) {
    fb_u32 avail;
    fb_u32 max_c, max_s, max_i, max_cl;
    if (!arena || arena->used >= arena->cap) {
        return 0;
    }
    avail = arena->cap - arena->used;
    if (avail < 4096U) {
        return 0;
    }
    /* Partition ~92% of remaining arena cleanly across curves (50%), instances (40%), shapes (9%), clips (1%). */
    avail = (avail / 100U) * 92U;
    max_c = (avail / 2U) / (fb_u32)sizeof(fb_vec_curve_t);
    max_i = ((avail / 10U) * 4U) / (fb_u32)sizeof(fb_vec_instance_t);
    max_s = ((avail / 100U) * 9U) / (fb_u32)sizeof(fb_vec_shape_t);
    max_cl = 32U;
    if (max_s < 32U) max_s = 32U;
    if (max_c < 64U) max_c = 64U;
    if (max_i < 32U) max_i = 32U;
    if (max_c > FE_MAX_VEC_CURVES) max_c = FE_MAX_VEC_CURVES;
    if (max_s > FE_MAX_VEC_SHAPES) max_s = FE_MAX_VEC_SHAPES;
    if (max_i > 32768U) max_i = 32768U;
    return fb_vec_begin_caps(b, arena, w_mm_x10, h_mm_x10, medium_id, paper_id,
        max_c, max_s, max_i, max_cl, 0U);
}

static void vec_push_curve(fb_vec_builder_t *b, float p1x, float p1y, float p2x, float p2y, float p3x, float p3y) {
    fb_vec_curve_t *c;
    if (!b || b->overflow) return;
    if (b->curve_count >= b->curve_cap) {
        b->overflow = 1;
        return;
    }
    c = &b->curves[b->curve_count++];
    c->p1x = f32_canon(p1x);
    c->p1y = f32_canon(p1y);
    c->p2x = f32_canon(p2x);
    c->p2y = f32_canon(p2y);
    c->p3x = f32_canon(p3x);
    c->p3y = f32_canon(p3y);
}

void fb_vec_shape_begin(fb_vec_builder_t *b, fb_u32 default_pen) {
    if (!b || b->overflow) return;
    b->in_shape = 1;
    b->cur_shape_first = b->curve_count;
    b->cur_shape_pen = default_pen;
    b->in_contour = 0;
}

void fb_vec_contour_move(fb_vec_builder_t *b, float x, float y) {
    if (!b || b->overflow || !b->in_shape) return;
    if (b->in_contour) {
        fb_vec_contour_close(b);
    }
    b->c_start_x = f32_canon(x);
    b->c_start_y = f32_canon(y);
    b->c_cur_x = b->c_start_x;
    b->c_cur_y = b->c_start_y;
    b->in_contour = 1;
}

void fb_vec_contour_line(fb_vec_builder_t *b, float x, float y) {
    float nx, ny;
    if (!b || b->overflow || !b->in_contour) return;
    nx = f32_canon(x);
    ny = f32_canon(y);
    if (f32_to_bits(nx) == f32_to_bits(b->c_cur_x)
        && f32_to_bits(ny) == f32_to_bits(b->c_cur_y)) {
        return;
    }
    vec_push_curve(b,
        b->c_cur_x, b->c_cur_y,
        (b->c_cur_x + nx) * 0.5f, (b->c_cur_y + ny) * 0.5f,
        nx, ny);
    b->c_cur_x = nx;
    b->c_cur_y = ny;
}

void fb_vec_contour_quad(fb_vec_builder_t *b, float cx, float cy, float x, float y) {
    float nx, ny;
    if (!b || b->overflow || !b->in_contour) return;
    nx = f32_canon(x);
    ny = f32_canon(y);
    vec_push_curve(b, b->c_cur_x, b->c_cur_y, f32_canon(cx), f32_canon(cy), nx, ny);
    b->c_cur_x = nx;
    b->c_cur_y = ny;
}

void fb_vec_contour_close(fb_vec_builder_t *b) {
    if (!b || b->overflow || !b->in_contour) return;
    if (f32_to_bits(b->c_cur_x) != f32_to_bits(b->c_start_x)
        || f32_to_bits(b->c_cur_y) != f32_to_bits(b->c_start_y)) {
        vec_push_curve(b,
            b->c_cur_x, b->c_cur_y,
            (b->c_cur_x + b->c_start_x) * 0.5f, (b->c_cur_y + b->c_start_y) * 0.5f,
            b->c_start_x, b->c_start_y);
        b->c_cur_x = b->c_start_x;
        b->c_cur_y = b->c_start_y;
    }
    b->in_contour = 0;
}

fb_u32 fb_vec_shape_end(fb_vec_builder_t *b) {
    fb_u32 first, cnt, i, sid;
    float min_x, min_y, max_x, max_y;
    fb_vec_shape_t *s;
    if (!b || b->overflow || !b->in_shape) {
        return 0xFFFFFFFFU;
    }
    if (b->in_contour) {
        fb_vec_contour_close(b);
    }
    b->in_shape = 0;
    first = b->cur_shape_first;
    cnt = b->curve_count - first;
    if (cnt == 0U) {
        return 0xFFFFFFFFU;
    }
    if (b->shape_count >= b->shape_cap) {
        b->overflow = 1;
        return 0xFFFFFFFFU;
    }
    min_x = max_x = b->curves[first].p1x;
    min_y = max_y = b->curves[first].p1y;
    for (i = 0U; i < cnt; ++i) {
        const fb_vec_curve_t *c = &b->curves[first + i];
        min_x = f32_min(min_x, f32_min(c->p1x, f32_min(c->p2x, c->p3x)));
        max_x = f32_max(max_x, f32_max(c->p1x, f32_max(c->p2x, c->p3x)));
        min_y = f32_min(min_y, f32_min(c->p1y, f32_min(c->p2y, c->p3y)));
        max_y = f32_max(max_y, f32_max(c->p1y, f32_max(c->p2y, c->p3y)));
    }
    sid = b->shape_count++;
    s = &b->shapes[sid];
    s->first_curve = first;
    s->curve_count = cnt;
    s->min_x = f32_canon(min_x);
    s->min_y = f32_canon(min_y);
    s->max_x = f32_canon(max_x);
    s->max_y = f32_canon(max_y);
    s->default_pen = b->cur_shape_pen;
    s->flags = 0U;
    return sid;
}

void fb_vec_add_instance(
    fb_vec_builder_t *b,
    fb_u32 src_slab_id,
    fb_u32 shape_id,
    float x,
    float y,
    float m00,
    float m01,
    float m10,
    float m11,
    fb_u32 color_rgba8
) {
    fb_vec_instance_t *in;
    float det;
    if (!b || b->overflow || shape_id == 0xFFFFFFFFU) return;
    det = m00 * m11 - m01 * m10;
    if (!f32_is_finite(det) || det <= 0.0f) {
        return;
    }
    if (b->instance_count >= b->instance_cap) {
        b->overflow = 1;
        return;
    }
    in = &b->instances[b->instance_count++];
    in->src_slab_id = src_slab_id;
    in->shape_id = shape_id;
    in->x = f32_canon(x);
    in->y = f32_canon(y);
    in->m00 = f32_canon(m00);
    in->m01 = f32_canon(m01);
    in->m10 = f32_canon(m10);
    in->m11 = f32_canon(m11);
    in->color_rgba8 = color_rgba8;
    in->clip_and_flags = b->active_clip_id & 0xFFFFU;
}

fb_u32 fb_vec_add_clip(fb_vec_builder_t *b, float min_x, float min_y, float max_x, float max_y) {
    fb_vec_clip_t *cl;
    if (!b || b->overflow || min_x > max_x || min_y > max_y) return 0U;
    if (b->clip_count >= b->clip_cap) {
        b->overflow = 1;
        return 0U;
    }
    cl = &b->clips[b->clip_count++];
    cl->min_x = f32_canon(min_x);
    cl->min_y = f32_canon(min_y);
    cl->max_x = f32_canon(max_x);
    cl->max_y = f32_canon(max_y);
    return b->clip_count; /* 1-based */
}

void fb_vec_set_clip(fb_vec_builder_t *b, fb_u32 clip_id) {
    if (!b) return;
    b->active_clip_id = (clip_id <= b->clip_count) ? clip_id : 0U;
}

void fb_vec_set_font_metrics(fb_vec_builder_t *b, float asc_em, float desc_em, float line_gap_em) {
    if (!b) return;
    b->font_ascender_em = f32_canon(asc_em);
    b->font_descender_em = f32_canon(desc_em);
    b->font_line_gap_em = f32_canon(line_gap_em);
}

void fb_vec_add_glyph_metric(
    fb_vec_builder_t *b,
    fb_u32 codepoint,
    fb_u32 shape_id,
    float advance_em,
    float lsb_em
) {
    fb_vec_glyph_metric_t *g;
    if (!b || b->overflow) return;
    if (b->glyph_count >= b->glyph_cap) {
        b->overflow = 1;
        return;
    }
    g = &b->glyphs[b->glyph_count++];
    g->codepoint = codepoint;
    g->shape_id = shape_id;
    g->advance_em = f32_canon(advance_em);
    g->lsb_em = f32_canon(lsb_em);
}

/* --- Paper-Aware Pen Instancing Helper (Zero Extra Curves!) --- */

static int pen_is_paper_dependent(fb_u8 pen_id) {
    fb_u8 p = pen_id & 7U;
    return (p == (fb_u8)FB_PLOT_PEN_INK
        || p == (fb_u8)FB_PLOT_PEN_MUTED
        || p == (fb_u8)FB_PLOT_PEN_PAPER);
}

/* Clone a shape's curve slice into a 32-byte shape alias with a different default_pen (0 new curves). */
static fb_u32 vec_shape_for_pen(fb_vec_builder_t *b, fb_u32 base_sid, fb_u8 pen_id, fb_u32 *out_color) {
    fb_u8 p = pen_id & 7U;
    fb_u32 i;
    const fb_vec_shape_t *base;
    if (base_sid == 0xFFFFFFFFU || base_sid >= b->shape_count) {
        *out_color = 0U;
        return 0xFFFFFFFFU;
    }
    if (!pen_is_paper_dependent(p)) {
        *out_color = fb_vec_pen_rgba8(0U, p);
        return base_sid;
    }
    base = &b->shapes[base_sid];
    if (base->default_pen == (fb_u32)p) {
        *out_color = 0U;
        return base_sid;
    }
    /* Reuse existing alias if present */
    for (i = 0U; i < b->shape_count; ++i) {
        const fb_vec_shape_t *s = &b->shapes[i];
        if (s->first_curve == base->first_curve
            && s->curve_count == base->curve_count
            && s->default_pen == (fb_u32)p) {
            *out_color = 0U;
            return i;
        }
    }
    if (b->shape_count >= b->shape_cap) {
        /* Fallback to concrete color if shape table is full */
        *out_color = fb_vec_pen_rgba8(b->paper_id, p);
        return base_sid;
    }
    {
        fb_u32 sid = b->shape_count++;
        b->shapes[sid] = *base;
        b->shapes[sid].default_pen = (fb_u32)p;
        *out_color = 0U;
        return sid;
    }
}

static void vec_place_pen(
    fb_vec_builder_t *b,
    fb_u32 base_sid,
    fb_u8 pen_id,
    float x, float y,
    float m00, float m01, float m10, float m11
) {
    fb_u32 col = 0U;
    fb_u32 sid = vec_shape_for_pen(b, base_sid, pen_id, &col);
    fb_vec_add_instance(b, 0U, sid, x, y, m00, m01, m10, m11, col);
}

/* --- Cached Unit Geometry & Mandatory Glyph Instancing --- */

static void emit_rect_contour(fb_vec_builder_t *b, float x0, float y0, float x1, float y1) {
    fb_vec_contour_move(b, x0, y0);
    fb_vec_contour_line(b, x1, y0);
    fb_vec_contour_line(b, x1, y1);
    fb_vec_contour_line(b, x0, y1);
    fb_vec_contour_close(b);
}

/* Exact 8-segment quadratic Bezier unit circle (max radial error 0.074%, zero libm). */
static const float g_oct_c[8] = {
    1.0f,  0.70710678f,  0.0f, -0.70710678f,
   -1.0f, -0.70710678f,  0.0f,  0.70710678f
};
static const float g_oct_s[8] = {
    0.0f,  0.70710678f,  1.0f,  0.70710678f,
    0.0f, -0.70710678f, -1.0f, -0.70710678f
};
/* Midpoint control points = sec(pi/8) * (cos(k*pi/4 + pi/8), sin(k*pi/4 + pi/8)) */
static const float g_oct_ctrl_x[8] = {
    1.0f,  0.41421356f, -0.41421356f, -1.0f,
   -1.0f, -0.41421356f,  0.41421356f,  1.0f
};
static const float g_oct_ctrl_y[8] = {
    0.41421356f,  1.0f,  1.0f,  0.41421356f,
   -0.41421356f, -1.0f, -1.0f, -0.41421356f
};

static void emit_circle_contour(fb_vec_builder_t *b, float cx, float cy, float r, int ccw) {
    fb_u32 k;
    if (r <= 0.0f) return;
    if (!ccw) {
        fb_vec_contour_move(b, cx + r * g_oct_c[0], cy + r * g_oct_s[0]);
        for (k = 0U; k < 8U; ++k) {
            fb_u32 nxt = (k + 1U) & 7U;
            fb_vec_contour_quad(b,
                cx + r * g_oct_ctrl_x[k], cy + r * g_oct_ctrl_y[k],
                cx + r * g_oct_c[nxt], cy + r * g_oct_s[nxt]);
        }
    } else {
        fb_vec_contour_move(b, cx + r * g_oct_c[0], cy + r * g_oct_s[0]);
        for (k = 8U; k > 0U; --k) {
            fb_u32 prev = k - 1U;
            fb_vec_contour_quad(b,
                cx + r * g_oct_ctrl_x[prev], cy + r * g_oct_ctrl_y[prev],
                cx + r * g_oct_c[prev], cy + r * g_oct_s[prev]);
        }
    }
    fb_vec_contour_close(b);
}

static void emit_rrect_contour(fb_vec_builder_t *b, float x, float y, float w, float h, float rx, int ccw) {
    float x0 = x, y0 = y, x1 = x + w, y1 = y + h;
    float max_r = f32_min(w, h) * 0.5f;
    float r = f32_clamp(rx, 0.0f, max_r);
    if (r <= 0.01f) {
        if (!ccw) {
            emit_rect_contour(b, x0, y0, x1, y1);
        } else {
            fb_vec_contour_move(b, x0, y0);
            fb_vec_contour_line(b, x0, y1);
            fb_vec_contour_line(b, x1, y1);
            fb_vec_contour_line(b, x1, y0);
            fb_vec_contour_close(b);
        }
        return;
    }
    if (!ccw) {
        fb_vec_contour_move(b, x0 + r, y0);
        fb_vec_contour_line(b, x1 - r, y0);
        fb_vec_contour_quad(b, x1, y0, x1, y0 + r);
        fb_vec_contour_line(b, x1, y1 - r);
        fb_vec_contour_quad(b, x1, y1, x1 - r, y1);
        fb_vec_contour_line(b, x0 + r, y1);
        fb_vec_contour_quad(b, x0, y1, x0, y1 - r);
        fb_vec_contour_line(b, x0, y0 + r);
        fb_vec_contour_quad(b, x0, y0, x0 + r, y0);
    } else {
        fb_vec_contour_move(b, x0 + r, y0);
        fb_vec_contour_quad(b, x0, y0, x0, y0 + r);
        fb_vec_contour_line(b, x0, y1 - r);
        fb_vec_contour_quad(b, x0, y1, x0 + r, y1);
        fb_vec_contour_line(b, x1 - r, y1);
        fb_vec_contour_quad(b, x1, y1, x1, y1 - r);
        fb_vec_contour_line(b, x1, y0 + r);
        fb_vec_contour_quad(b, x1, y0, x1 - r, y0);
        fb_vec_contour_line(b, x0 + r, y0);
    }
    fb_vec_contour_close(b);
}

fb_u32 fb_vec_unit_rect(fb_vec_builder_t *b) {
    if (!b || b->overflow) return 0xFFFFFFFFU;
    if (b->unit_rect_shape == 0xFFFFFFFFU) {
        fb_vec_shape_begin(b, FB_PLOT_PEN_INK);
        emit_rect_contour(b, 0.0f, 0.0f, 1.0f, 1.0f);
        b->unit_rect_shape = fb_vec_shape_end(b);
    }
    return b->unit_rect_shape;
}

static fb_u32 get_unit_seg(fb_vec_builder_t *b) {
    if (b->unit_seg_shape == 0xFFFFFFFFU) {
        fb_vec_shape_begin(b, FB_PLOT_PEN_INK);
        emit_rect_contour(b, 0.0f, -0.5f, 1.0f, 0.5f);
        b->unit_seg_shape = fb_vec_shape_end(b);
    }
    return b->unit_seg_shape;
}

static fb_u32 get_unit_disc(fb_vec_builder_t *b) {
    if (b->unit_disc_shape == 0xFFFFFFFFU) {
        fb_vec_shape_begin(b, FB_PLOT_PEN_INK);
        emit_circle_contour(b, 0.0f, 0.0f, 1.0f, 0);
        b->unit_disc_shape = fb_vec_shape_end(b);
    }
    return b->unit_disc_shape;
}

/* Emit a stroked segment contour with positive signed area inside an open shape. */
static void emit_stroke_quad_contour(fb_vec_builder_t *b, float ax, float ay, float bx, float by, float hw) {
    float dx = bx - ax;
    float dy = by - ay;
    float len = fb_vec_sqrtf(dx * dx + dy * dy);
    if (len < 1.0e-5f) {
        emit_rect_contour(b, ax - hw, ay - hw, ax + hw, ay + hw);
        return;
    }
    {
        float tx = dx / len;
        float ty = dy / len;
        /* Outward right-hand normal in Y-down: (-ty, tx); extend endpoints by hw*0.75 for crisp joins */
        float ex = tx * (hw * 0.75f);
        float ey = ty * (hw * 0.75f);
        float nx = -ty * hw;
        float ny = tx * hw;
        float p0x = ax - ex, p0y = ay - ey;
        float p1x = bx + ex, p1y = by + ey;
        fb_vec_contour_move(b, p0x - nx, p0y - ny);
        fb_vec_contour_line(b, p1x - nx, p1y - ny);
        fb_vec_contour_line(b, p1x + nx, p1y + ny);
        fb_vec_contour_line(b, p0x + nx, p0y + ny);
        fb_vec_contour_close(b);
    }
}

static fb_u32 get_iso_glyph_shape(fb_vec_builder_t *b, char ch) {
    fb_u8 u = (fb_u8)ch;
    fb_u32 gi;
    const fb_u8 *g;
    int pen_down = 0;
    float lx = 0.0f, ly = 0.0f;
    float hw = 0.34f; /* Stroke half-width in normalized 6x8 ISO-3098 cell units */

    if (u < 32U || u > 126U) {
        u = (fb_u8)'?';
    }
    gi = (fb_u32)(u - 32U);
    if (gi == 0U) {
        return 0xFFFFFFFFU; /* space */
    }
    if (b->iso_glyph_shape[gi] != 0xFFFFFFFFU) {
        return b->iso_glyph_shape[gi];
    }
    g = fb_iso3098_glyph((char)u);
    fb_vec_shape_begin(b, FB_PLOT_PEN_INK);
    while (*g != FB_ISO_END) {
        if (*g == FB_ISO_PEN_UP) {
            pen_down = 0;
        } else {
            float gx = (float)(*g >> 4);
            float gy = (float)(*g & 0x0FU);
            if (pen_down) {
                emit_stroke_quad_contour(b, lx, ly, gx, gy, hw);
            } else if (g[1] == FB_ISO_PEN_UP || g[1] == FB_ISO_END) {
                emit_stroke_quad_contour(b, gx, gy, gx, gy, hw);
            }
            lx = gx;
            ly = gy;
            pen_down = 1;
        }
        ++g;
    }
    b->iso_glyph_shape[gi] = fb_vec_shape_end(b);
    return b->iso_glyph_shape[gi];
}

/* RLE-merged horizontal+vertical rectangle builder for Spleen 8x16 glyph (emitted ONCE per char). */
static fb_u32 get_spleen_glyph_shape(fb_vec_builder_t *b, char ch) {
    fb_u8 u = (fb_u8)ch;
    fb_u32 gi;
    const fb_u8 *rows;
    fb_u8 rem[16];
    fb_u32 r, c;

    if (u < 32U || u > 126U) {
        u = (fb_u8)'?';
    }
    gi = (fb_u32)(u - 32U);
    if (gi == 0U) {
        return 0xFFFFFFFFU; /* space */
    }
    if (b->spleen_glyph_shape[gi] != 0xFFFFFFFFU) {
        return b->spleen_glyph_shape[gi];
    }
    rows = &fb_spleen_8x16[gi * 16U];
    for (r = 0U; r < 16U; ++r) {
        rem[r] = rows[r];
    }
    fb_vec_shape_begin(b, FB_PLOT_PEN_INK);
    for (r = 0U; r < 16U; ++r) {
        while (rem[r] != 0U) {
            fb_u32 c0 = 0U, c1;
            fb_u8 mask = 0U;
            fb_u32 r1 = r + 1U;
            while (c0 < 8U && (rem[r] & (0x80U >> c0)) == 0U) {
                c0 += 1U;
            }
            c1 = c0;
            while (c1 < 8U && (rem[r] & (0x80U >> c1)) != 0U) {
                mask |= (fb_u8)(0x80U >> c1);
                c1 += 1U;
            }
            /* Merge vertically across consecutive rows containing the same horizontal span */
            while (r1 < 16U && (rem[r1] & mask) == mask) {
                rem[r1] = (fb_u8)(rem[r1] & (fb_u8)(~mask));
                r1 += 1U;
            }
            rem[r] = (fb_u8)(rem[r] & (fb_u8)(~mask));
            emit_rect_contour(b, (float)c0, (float)r, (float)c1, (float)r1);
        }
    }
    (void)c;
    b->spleen_glyph_shape[gi] = fb_vec_shape_end(b);
    return b->spleen_glyph_shape[gi];
}

/* --- High-Level Drafting Primitives --- */

static void emit_solid_seg_instance(
    fb_vec_builder_t *b,
    float x0, float y0, float x1, float y1,
    float width_mm,
    fb_u8 pen_id
) {
    float dx = x1 - x0;
    float dy = y1 - y0;
    float len = fb_vec_sqrtf(dx * dx + dy * dy);
    float sw = (width_mm < 0.08f) ? 0.08f : width_mm;
    if (len < 1.0e-4f) {
        fb_u32 disc = get_unit_disc(b);
        float r = sw * 0.5f;
        vec_place_pen(b, disc, pen_id, x0, y0, r, 0.0f, 0.0f, r);
        return;
    }
    {
        fb_u32 seg = get_unit_seg(b);
        float tx = dx / len;
        float ty = dy / len;
        /* Extend by half width along tangent for clean mitered corners */
        float ext = sw * 0.5f;
        float sx0 = x0 - tx * ext;
        float sy0 = y0 - ty * ext;
        float elen = len + sw;
        float m00 = tx * elen;
        float m10 = ty * elen;
        float m01 = -ty * sw;
        float m11 = tx * sw;
        vec_place_pen(b, seg, pen_id, sx0, sy0, m00, m01, m10, m11);
    }
}

void fb_vec_line(
    fb_vec_builder_t *b,
    float x0,
    float y0,
    float x1,
    float y1,
    float width_mm,
    fb_u8 pen_id,
    fb_u8 dash_mode
) {
    float dx, dy, len, tx, ty, d;
    if (!b || b->overflow) return;
    if (dash_mode == (fb_u8)FB_PLOT_DASH_SOLID) {
        emit_solid_seg_instance(b, x0, y0, x1, y1, width_mm, pen_id);
        return;
    }
    dx = x1 - x0;
    dy = y1 - y0;
    len = fb_vec_sqrtf(dx * dx + dy * dy);
    if (len < 0.2f) {
        emit_solid_seg_instance(b, x0, y0, x1, y1, width_mm, pen_id);
        return;
    }
    tx = dx / len;
    ty = dy / len;
    if (dash_mode == (fb_u8)FB_PLOT_DASH_HIDDEN) {
        /* 2.0 mm dash, 1.2 mm gap */
        for (d = 0.0f; d < len; d += 3.2f) {
            float d1 = f32_min(d + 2.0f, len);
            emit_solid_seg_instance(b, x0 + tx * d, y0 + ty * d, x0 + tx * d1, y0 + ty * d1, width_mm, pen_id);
        }
    } else {
        /* Centerline: 4.0 mm dash, 1.0 mm gap, 0.8 mm dot, 1.0 mm gap (6.8 mm cycle) */
        for (d = 0.0f; d < len; d += 6.8f) {
            float a1 = f32_min(d + 4.0f, len);
            emit_solid_seg_instance(b, x0 + tx * d, y0 + ty * d, x0 + tx * a1, y0 + ty * a1, width_mm, pen_id);
            if (d + 5.0f < len) {
                float b0 = d + 5.0f;
                float b1 = f32_min(d + 5.8f, len);
                emit_solid_seg_instance(b, x0 + tx * b0, y0 + ty * b0, x0 + tx * b1, y0 + ty * b1, width_mm, pen_id);
            }
        }
    }
}

void fb_vec_rect_fill(
    fb_vec_builder_t *b,
    float x,
    float y,
    float w,
    float h,
    float rx,
    fb_u8 pen_id
) {
    if (!b || b->overflow || w <= 0.0f || h <= 0.0f) return;
    if (rx <= 0.05f) {
        fb_u32 rsid = fb_vec_unit_rect(b);
        vec_place_pen(b, rsid, pen_id, x, y, w, 0.0f, 0.0f, h);
    } else {
        fb_u32 sid;
        fb_vec_shape_begin(b, pen_id & 7U);
        emit_rrect_contour(b, 0.0f, 0.0f, w, h, rx, 0);
        sid = fb_vec_shape_end(b);
        fb_vec_add_instance(b, 0U, sid, x, y, 1.0f, 0.0f, 0.0f, 1.0f, 0U);
    }
}

void fb_vec_rect_stroke(
    fb_vec_builder_t *b,
    float x,
    float y,
    float w,
    float h,
    float rx,
    float width_mm,
    fb_u8 pen_id,
    fb_u8 dash_mode
) {
    float sw = (width_mm < 0.08f) ? 0.08f : width_mm;
    float hw = sw * 0.5f;
    if (!b || b->overflow || w <= 0.0f || h <= 0.0f) return;
    if (dash_mode != (fb_u8)FB_PLOT_DASH_SOLID || rx <= 0.05f) {
        fb_vec_line(b, x, y, x + w, y, sw, pen_id, dash_mode);
        fb_vec_line(b, x + w, y, x + w, y + h, sw, pen_id, dash_mode);
        fb_vec_line(b, x + w, y + h, x, y + h, sw, pen_id, dash_mode);
        fb_vec_line(b, x, y + h, x, y, sw, pen_id, dash_mode);
        return;
    }
    /* Solid rounded rectangle frame: outer CW + inner CCW contour */
    {
        fb_u32 sid;
        fb_vec_shape_begin(b, pen_id & 7U);
        emit_rrect_contour(b, -hw, -hw, w + sw, h + sw, rx + hw, 0);
        if (w > sw && h > sw) {
            float irx = (rx > hw) ? (rx - hw) : 0.0f;
            emit_rrect_contour(b, hw, hw, w - sw, h - sw, irx, 1);
        }
        sid = fb_vec_shape_end(b);
        fb_vec_add_instance(b, 0U, sid, x, y, 1.0f, 0.0f, 0.0f, 1.0f, 0U);
    }
}

void fb_vec_circle_fill(fb_vec_builder_t *b, float cx, float cy, float r, fb_u8 pen_id) {
    fb_u32 disc;
    if (!b || b->overflow || r <= 0.0f) return;
    disc = get_unit_disc(b);
    vec_place_pen(b, disc, pen_id, cx, cy, r, 0.0f, 0.0f, r);
}

void fb_vec_circle_stroke(
    fb_vec_builder_t *b,
    float cx,
    float cy,
    float r,
    float width_mm,
    fb_u8 pen_id,
    fb_u8 dash_mode
) {
    float sw = (width_mm < 0.08f) ? 0.08f : width_mm;
    float hw = sw * 0.5f;
    float r_out, r_in;
    if (!b || b->overflow || r <= 0.0f) return;
    if (dash_mode != (fb_u8)FB_PLOT_DASH_SOLID) {
        /* 16-segment dashed approximation around circle perimeter (even segments drawn). */
        static const float C16[17] = {
            1.0f, 0.9238795f, 0.7071068f, 0.3826834f, 0.0f, -0.3826834f, -0.7071068f, -0.9238795f,
           -1.0f, -0.9238795f, -0.7071068f, -0.3826834f, 0.0f, 0.3826834f, 0.7071068f, 0.9238795f, 1.0f
        };
        static const float S16[17] = {
            0.0f, 0.3826834f, 0.7071068f, 0.9238795f, 1.0f, 0.9238795f, 0.7071068f, 0.3826834f,
            0.0f, -0.3826834f, -0.7071068f, -0.9238795f, -1.0f, -0.9238795f, -0.7071068f, -0.3826834f, 0.0f
        };
        fb_u32 k;
        for (k = 0U; k < 16U; k += 2U) {
            emit_solid_seg_instance(b,
                cx + r * C16[k], cy + r * S16[k],
                cx + r * C16[k + 1U], cy + r * S16[k + 1U],
                sw, pen_id);
        }
        return;
    }
    r_out = r + hw;
    r_in = r - hw;
    if (r_in <= 0.05f) {
        fb_vec_circle_fill(b, cx, cy, r_out, pen_id);
        return;
    }
    {
        float ratio = r_in / r_out;
        fb_u32 sid;
        if (b->cached_ring_shape != 0xFFFFFFFFU
            && f32_abs(b->cached_ring_ratio - ratio) < 0.002f) {
            sid = b->cached_ring_shape;
        } else {
            fb_vec_shape_begin(b, FB_PLOT_PEN_INK);
            emit_circle_contour(b, 0.0f, 0.0f, 1.0f, 0);
            emit_circle_contour(b, 0.0f, 0.0f, ratio, 1);
            sid = fb_vec_shape_end(b);
            b->cached_ring_shape = sid;
            b->cached_ring_ratio = ratio;
        }
        vec_place_pen(b, sid, pen_id, cx, cy, r_out, 0.0f, 0.0f, r_out);
    }
}

void fb_vec_poly_fill(fb_vec_builder_t *b, const float *pts_xy, fb_u32 pt_count, fb_u8 pen_id) {
    fb_u32 i, sid;
    if (!b || b->overflow || !pts_xy || pt_count < 3U) return;
    fb_vec_shape_begin(b, pen_id & 7U);
    fb_vec_contour_move(b, pts_xy[0], pts_xy[1]);
    for (i = 1U; i < pt_count; ++i) {
        fb_vec_contour_line(b, pts_xy[i * 2U], pts_xy[i * 2U + 1U]);
    }
    fb_vec_contour_close(b);
    sid = fb_vec_shape_end(b);
    fb_vec_add_instance(b, 0U, sid, 0.0f, 0.0f, 1.0f, 0.0f, 0.0f, 1.0f, 0U);
}

float fb_vec_stroke_text_width(fb_u32 len, float cap_h_mm) {
    float unit_x = (cap_h_mm / 6.0f) * 0.92f;
    return (float)len * (7.0f * unit_x);
}

float fb_vec_dot_text_width(fb_u32 len, fb_u8 scale) {
    float px_mm = 0.28f * (float)(scale == 0U ? 1U : scale);
    return (float)len * (8.0f * px_mm);
}

float fb_vec_dot_text_height(fb_u8 scale) {
    float px_mm = 0.28f * (float)(scale == 0U ? 1U : scale);
    return 16.0f * px_mm;
}

void fb_vec_stroke_text(
    fb_vec_builder_t *b,
    float x,
    float y,
    float cap_h_mm,
    fb_u8 pen_id,
    const char *txt,
    fb_u32 len
) {
    fb_u32 i;
    float unit_y, unit_x, cur_x;
    if (!b || b->overflow || !txt || len == 0U || cap_h_mm <= 0.0f) return;
    unit_y = cap_h_mm / 6.0f;
    unit_x = unit_y * 0.92f;
    cur_x = x;
    for (i = 0U; i < len; ++i) {
        fb_u32 gsid = get_iso_glyph_shape(b, txt[i]);
        if (gsid != 0xFFFFFFFFU) {
            vec_place_pen(b, gsid, pen_id, cur_x, y, unit_x, 0.0f, 0.0f, unit_y);
        }
        cur_x += 7.0f * unit_x;
    }
}

void fb_vec_dot_text(
    fb_vec_builder_t *b,
    float x,
    float y,
    fb_u8 scale,
    fb_u8 pen_id,
    const char *txt,
    fb_u32 len
) {
    fb_u32 i;
    float px_mm;
    float cur_x;
    if (!b || b->overflow || !txt || len == 0U) return;
    px_mm = 0.28f * (float)(scale == 0U ? 1U : scale);
    cur_x = x;
    for (i = 0U; i < len; ++i) {
        fb_u32 gsid = get_spleen_glyph_shape(b, txt[i]);
        if (gsid != 0xFFFFFFFFU) {
            vec_place_pen(b, gsid, pen_id, cur_x, y, px_mm, 0.0f, 0.0f, px_mm);
        }
        cur_x += 8.0f * px_mm;
    }
}

/* --- Canonical FGS1 Serializer --- */

int fb_vec_finish(const fb_vec_builder_t *b, fb_u8 *out_buf, fb_u32 out_cap, fb_u32 *out_len) {
    fb_u32 ns = 1U;
    fb_u32 h_curves = 0U, h_shapes = 0U, h_insts = 0U, h_clips = 0U, h_glyphs = 0U;
    fb_u32 slot_type[6], slot_cnt[6], slot_off[6];
    fb_u32 meta, total, at, ti, fi, i;
    int has_ext = 0;

    if (!b || b->overflow || b->in_shape || !out_buf) {
        return 0;
    }
    if ((b->curve_count == 0U) != (b->shape_count == 0U)) {
        return 0;
    }

    slot_type[0] = FB_VEC_TYPE_SHEET;
    slot_cnt[0] = 1U;

    if (b->curve_count > 0U) {
        h_curves = FE_ALLOC_MAKE(ns + 1U, 1U);
        slot_type[ns] = FB_VEC_TYPE_CURVE;
        slot_cnt[ns] = b->curve_count;
        ns += 1U;
    }
    if (b->shape_count > 0U) {
        h_shapes = FE_ALLOC_MAKE(ns + 1U, 1U);
        slot_type[ns] = FB_VEC_TYPE_SHAPE;
        slot_cnt[ns] = b->shape_count;
        ns += 1U;
    }
    if (b->instance_count > 0U) {
        h_insts = FE_ALLOC_MAKE(ns + 1U, 1U);
        slot_type[ns] = FB_VEC_TYPE_INSTANCE;
        slot_cnt[ns] = b->instance_count;
        ns += 1U;
    }
    if (b->clip_count > 0U) {
        h_clips = FE_ALLOC_MAKE(ns + 1U, 1U);
        slot_type[ns] = FB_VEC_TYPE_CLIP;
        slot_cnt[ns] = b->clip_count;
        ns += 1U;
    }
    if (b->glyph_count > 0U) {
        h_glyphs = FE_ALLOC_MAKE(ns + 1U, 1U);
        slot_type[ns] = FB_VEC_TYPE_GLYPH_METRIC;
        slot_cnt[ns] = b->glyph_count;
        ns += 1U;
    }

    meta = FB_VEC_SLOTS_OFFSET + ns * 16U;
    total = meta;
    for (i = 0U; i < ns; ++i) {
        fb_u32 stride = g_vec_types[slot_type[i] - 1U].stride;
        fb_u32 bytes;
        if (slot_cnt[i] > (FE_MAX_VEC_SLAB_BYTES - total) / stride) {
            return 0;
        }
        slot_off[i] = total;
        bytes = slot_cnt[i] * stride;
        total += bytes;
    }
    if (total > out_cap || total > FE_MAX_VEC_SLAB_BYTES) {
        return 0;
    }

    fb_mem_zero(out_buf, meta);
    /* FGS1 24-byte header */
    fb_wr_u32(out_buf + 0U, 0x31534746U);
    fb_wr_u32(out_buf + 4U, 1U);
    fb_wr_u32(out_buf + 8U, 6U);
    fb_wr_u32(out_buf + 12U, ns);
    fb_wr_u32(out_buf + 16U, total);
    fb_wr_u32(out_buf + 20U, FE_ALLOC_MAKE(1U, 1U));

    /* All 6 canonical type descriptors */
    at = 24U;
    for (ti = 0U; ti < 6U; ++ti) {
        const vec_type_spec_t *ts = &g_vec_types[ti];
        fb_wr_u32(out_buf + at + 0U, ts->id);
        fb_wr_u32(out_buf + at + 4U, 1U);
        fb_wr_u32(out_buf + at + 8U, ts->stride);
        fb_wr_u32(out_buf + at + 12U, ts->field_count);
        at += 16U;
        for (fi = 0U; fi < ts->field_count; ++fi) {
            const vec_field_spec_t *fs = &g_vec_fields[ts->field_offset + fi];
            fb_wr_u32(out_buf + at + 0U, fs->id);
            fb_wr_u16(out_buf + at + 4U, fs->tag);
            fb_wr_u16(out_buf + at + 6U, fs->arity);
            fb_wr_u32(out_buf + at + 8U, fs->off);
            fb_wr_u32(out_buf + at + 12U, fs->ref);
            at += 16U;
        }
    }

    /* Slot directory */
    for (i = 0U; i < ns; ++i) {
        fb_u8 *sp = out_buf + FB_VEC_SLOTS_OFFSET + i * 16U;
        fb_wr_u32(sp + 0U, FE_ALLOC_MAKE(i + 1U, 1U));
        fb_wr_u32(sp + 4U, slot_type[i]);
        fb_wr_u32(sp + 8U, slot_cnt[i]);
        fb_wr_u32(sp + 12U, slot_off[i]);
    }

    /* Slot 0: FB_VEC_SHEET */
    {
        fb_u8 *sh = out_buf + slot_off[0];
        fb_mem_zero(sh, FB_VEC_SHEET_STRIDE);
        fb_wr_u32(sh + 0U, FB_VEC_SCHEMA_REV);
        fb_wr_u32(sh + 4U, b->w_mm_x10);
        fb_wr_u32(sh + 8U, b->h_mm_x10);
        fb_wr_u32(sh + 12U, (fb_u32)b->paper_id);
        fb_wr_u32(sh + 16U, (fb_u32)b->medium_id);
        fb_wr_u32(sh + 20U, 0U);
        fb_wr_u32(sh + 24U, h_curves);
        fb_wr_u32(sh + 28U, h_shapes);
        fb_wr_u32(sh + 32U, h_insts);
        fb_wr_u32(sh + 36U, h_clips);
        fb_wr_u32(sh + 40U, h_glyphs);
        if (h_glyphs != 0U) {
            fb_wr_f32(sh + 44U, b->font_ascender_em);
            fb_wr_f32(sh + 48U, b->font_descender_em);
            fb_wr_f32(sh + 52U, b->font_line_gap_em);
        }
    }

    /* Remaining data slots */
    for (i = 1U; i < ns; ++i) {
        fb_u8 *dst = out_buf + slot_off[i];
        fb_u32 k;
        if (slot_type[i] == FB_VEC_TYPE_CURVE) {
            for (k = 0U; k < b->curve_count; ++k) {
                const fb_vec_curve_t *c = &b->curves[k];
                fb_u8 *p = dst + k * FB_VEC_CURVE_STRIDE;
                fb_wr_f32(p + 0U, c->p1x);
                fb_wr_f32(p + 4U, c->p1y);
                fb_wr_f32(p + 8U, c->p2x);
                fb_wr_f32(p + 12U, c->p2y);
                fb_wr_f32(p + 16U, c->p3x);
                fb_wr_f32(p + 20U, c->p3y);
            }
        } else if (slot_type[i] == FB_VEC_TYPE_SHAPE) {
            for (k = 0U; k < b->shape_count; ++k) {
                const fb_vec_shape_t *s = &b->shapes[k];
                fb_u8 *p = dst + k * FB_VEC_SHAPE_STRIDE;
                fb_wr_u32(p + 0U, s->first_curve);
                fb_wr_u32(p + 4U, s->curve_count);
                fb_wr_f32(p + 8U, s->min_x);
                fb_wr_f32(p + 12U, s->min_y);
                fb_wr_f32(p + 16U, s->max_x);
                fb_wr_f32(p + 20U, s->max_y);
                fb_wr_u32(p + 24U, s->default_pen);
                fb_wr_u32(p + 28U, s->flags);
            }
        } else if (slot_type[i] == FB_VEC_TYPE_INSTANCE) {
            for (k = 0U; k < b->instance_count; ++k) {
                const fb_vec_instance_t *in = &b->instances[k];
                fb_u8 *p = dst + k * FB_VEC_INSTANCE_STRIDE;
                if (in->src_slab_id != 0U) has_ext = 1;
                fb_wr_u32(p + 0U, in->src_slab_id);
                fb_wr_u32(p + 4U, in->shape_id);
                fb_wr_f32(p + 8U, in->x);
                fb_wr_f32(p + 12U, in->y);
                fb_wr_f32(p + 16U, in->m00);
                fb_wr_f32(p + 20U, in->m01);
                fb_wr_f32(p + 24U, in->m10);
                fb_wr_f32(p + 28U, in->m11);
                fb_wr_u32(p + 32U, in->color_rgba8);
                fb_wr_u32(p + 36U, in->clip_and_flags);
            }
        } else if (slot_type[i] == FB_VEC_TYPE_CLIP) {
            for (k = 0U; k < b->clip_count; ++k) {
                const fb_vec_clip_t *cl = &b->clips[k];
                fb_u8 *p = dst + k * FB_VEC_CLIP_STRIDE;
                fb_wr_f32(p + 0U, cl->min_x);
                fb_wr_f32(p + 4U, cl->min_y);
                fb_wr_f32(p + 8U, cl->max_x);
                fb_wr_f32(p + 12U, cl->max_y);
            }
        } else if (slot_type[i] == FB_VEC_TYPE_GLYPH_METRIC) {
            for (k = 0U; k < b->glyph_count; ++k) {
                const fb_vec_glyph_metric_t *g = &b->glyphs[k];
                fb_u8 *p = dst + k * FB_VEC_GLYPH_STRIDE;
                fb_wr_u32(p + 0U, g->codepoint);
                fb_wr_u32(p + 4U, g->shape_id);
                fb_wr_f32(p + 8U, g->advance_em);
                fb_wr_f32(p + 12U, g->lsb_em);
            }
        }
    }

    if (!fb_vec_validate_ex(out_buf, total, has_ext, (fb_vec_view_t *)0)) {
        return 0;
    }
    if (out_len) {
        *out_len = total;
    }
    return 1;
}

/* --- Adaptive u32 Spatial Band GPU Packer --- */

int fb_vec_pack_gpu(const fb_u8 *data, fb_u32 len, fb_vec_gpu_pack_t *pack) {
    fb_vec_view_t v;
    fb_u32 i, s_idx;
    fb_u32 word_cursor = 0U;
    fb_u32 max_pop = 0U;

    if (!pack || !fb_vec_validate_ex(data, len, 1, &v)) {
        return 0;
    }

    pack->curves_floats_written = v.curve_count * 6U;
    pack->shapes_written = v.shape_count;
    pack->band_words_written = 0U;
    pack->max_band_pop = 0U;

    if (pack->curves_f32) {
        if (pack->curves_cap_floats < v.curve_count * 6U) return 0;
        for (i = 0U; i < v.curve_count; ++i) {
            const fb_u8 *c = v.curves_ptr + i * FB_VEC_CURVE_STRIDE;
            pack->curves_f32[i * 6U + 0U] = fb_rd_f32(c + 0U);
            pack->curves_f32[i * 6U + 1U] = fb_rd_f32(c + 4U);
            pack->curves_f32[i * 6U + 2U] = fb_rd_f32(c + 8U);
            pack->curves_f32[i * 6U + 3U] = fb_rd_f32(c + 12U);
            pack->curves_f32[i * 6U + 4U] = fb_rd_f32(c + 16U);
            pack->curves_f32[i * 6U + 5U] = fb_rd_f32(c + 20U);
        }
    }
    if (pack->shapes && pack->shapes_cap < v.shape_count) {
        return 0;
    }

    /* bands[0 .. shape_count) = per-shape directory table: bands[shape_idx] = base */
    if (v.shape_count > FE_MAX_BAND_INDEX_WORDS) return 0;
    if (pack->band_words && pack->band_words_cap < v.shape_count) return 0;
    word_cursor = v.shape_count;

    for (s_idx = 0U; s_idx < v.shape_count; ++s_idx) {
        const fb_u8 *sp = v.shapes_ptr + s_idx * FB_VEC_SHAPE_STRIDE;
        fb_u32 first = fb_rd_u32(sp + 0U);
        fb_u32 cnt = fb_rd_u32(sp + 4U);
        float min_x = fb_rd_f32(sp + 8U);
        float min_y = fb_rd_f32(sp + 12U);
        float max_x = fb_rd_f32(sp + 16U);
        float max_y = fb_rd_f32(sp + 20U);
        fb_u32 dim = (cnt <= 8U) ? 1U : ((cnt <= 64U) ? 4U : 16U);
        fb_u32 hdr_words = 1U + dim * dim * 2U;
        fb_u32 base = word_cursor;
        float span_x = f32_max(max_x - min_x, 1.0e-7f);
        float span_y = f32_max(max_y - min_y, 1.0e-7f);
        float eps_x = span_x * 1.0e-4f + 1.0e-6f;
        float eps_y = span_y * 1.0e-4f + 1.0e-6f;
        fb_u32 cell_y, cell_x;

        if (hdr_words > FE_MAX_BAND_INDEX_WORDS - word_cursor) return 0;
        if (pack->band_words) {
            if (word_cursor + hdr_words > pack->band_words_cap) return 0;
            pack->band_words[s_idx] = base;
            pack->band_words[base] = dim;
        }
        word_cursor += hdr_words;

        /* Row-major dim x dim grid: k = cell_y * dim + cell_x.
         * Cell k lists every curve whose bbox hits horizontal band cell_y OR vertical band cell_x.
         * Strictly-horizontal curves cannot cross horizontal rays; strictly-vertical curves cannot cross vertical rays. */
        for (cell_y = 0U; cell_y < dim; ++cell_y) {
            float y0 = min_y + (span_y * (float)cell_y) / (float)dim - eps_y;
            float y1 = min_y + (span_y * (float)(cell_y + 1U)) / (float)dim + eps_y;
            for (cell_x = 0U; cell_x < dim; ++cell_x) {
                float x0 = min_x + (span_x * (float)cell_x) / (float)dim - eps_x;
                float x1 = min_x + (span_x * (float)(cell_x + 1U)) / (float)dim + eps_x;
                fb_u32 cell_k = cell_y * dim + cell_x;
                fb_u32 b_idxs[FE_MAX_CURVES_PER_BAND];
                fb_u32 b_cnt = 0U;
                fb_u32 k, list_off = 0U;

                for (k = 0U; k < cnt; ++k) {
                    const fb_u8 *c = v.curves_ptr + (first + k) * FB_VEC_CURVE_STRIDE;
                    float p1x = fb_rd_f32(c + 0U);
                    float p1y = fb_rd_f32(c + 4U);
                    float p2x = fb_rd_f32(c + 8U);
                    float p2y = fb_rd_f32(c + 12U);
                    float p3x = fb_rd_f32(c + 16U);
                    float p3y = fb_rd_f32(c + 20U);
                    float cx0 = f32_min(p1x, f32_min(p2x, p3x));
                    float cx1 = f32_max(p1x, f32_max(p2x, p3x));
                    float cy0 = f32_min(p1y, f32_min(p2y, p3y));
                    float cy1 = f32_max(p1y, f32_max(p2y, p3y));
                    int is_horiz = (p1y == p2y && p2y == p3y);
                    int is_vert = (p1x == p2x && p2x == p3x);
                    int hit_h = !is_horiz && (cy1 >= y0 && cy0 <= y1);
                    int hit_v = !is_vert && (cx1 >= x0 && cx0 <= x1);
                    if (!hit_h && !hit_v) continue;
                    if (b_cnt >= FE_MAX_CURVES_PER_BAND) {
                        return 0; /* Anti-overdraw DoS hard ceiling */
                    }
                    b_idxs[b_cnt++] = first + k;
                }
                if (b_cnt > max_pop) max_pop = b_cnt;
                if (b_cnt > 0U) {
                    if (b_cnt > FE_MAX_BAND_INDEX_WORDS - word_cursor) return 0;
                    list_off = word_cursor;
                    if (pack->band_words) {
                        if (word_cursor + b_cnt > pack->band_words_cap) return 0;
                        for (k = 0U; k < b_cnt; ++k) {
                            pack->band_words[list_off + k] = b_idxs[k];
                        }
                    }
                    word_cursor += b_cnt;
                }
                if (pack->band_words) {
                    pack->band_words[base + 1U + 2U * cell_k] = list_off;
                    pack->band_words[base + 2U + 2U * cell_k] = b_cnt;
                }
            }
        }

        if (pack->shapes) {
            pack->shapes[s_idx].min_x = min_x;
            pack->shapes[s_idx].min_y = min_y;
            pack->shapes[s_idx].max_x = max_x;
            pack->shapes[s_idx].max_y = max_y;
            pack->shapes[s_idx].band_x_count = dim;
            pack->shapes[s_idx].band_y_count = dim;
            pack->shapes[s_idx].hband_off = base;
            pack->shapes[s_idx].vband_off = base;
        }
    }

    pack->band_words_written = word_cursor;
    pack->max_band_pop = max_pop;
    return 1;
}

/* --- Standalone SVG 1.1 Exporter (Zero Libc) --- */

static void svg_put_f2(fb_buf_t *out, float v) {
    fb_u32 mag, whole, frac;
    if (v < 0.0f) {
        if (v > -0.0005f) {
            fb_buf_putc(out, '0');
            return;
        }
        fb_buf_putc(out, '-');
        v = -v;
    }
    if (v > 2000000.0f) v = 2000000.0f;
    mag = (fb_u32)(v * 1000.0f + 0.5f);
    whole = mag / 1000U;
    frac = mag % 1000U;
    fb_buf_put_u32(out, whole);
    if (frac != 0U) {
        fb_buf_putc(out, '.');
        fb_buf_putc(out, (char)('0' + (frac / 100U)));
        if ((frac % 100U) != 0U) {
            fb_buf_putc(out, (char)('0' + ((frac / 10U) % 10U)));
            if ((frac % 10U) != 0U) {
                fb_buf_putc(out, (char)('0' + (frac % 10U)));
            }
        }
    }
}

static void svg_put_hex_rgb(fb_buf_t *out, fb_u32 rgba8) {
    static const char H[16] = {
        '0','1','2','3','4','5','6','7','8','9','A','B','C','D','E','F'
    };
    fb_u8 r = (fb_u8)(rgba8 & 0xFFU);
    fb_u8 g = (fb_u8)((rgba8 >> 8) & 0xFFU);
    fb_u8 b = (fb_u8)((rgba8 >> 16) & 0xFFU);
    fb_buf_putc(out, '#');
    fb_buf_putc(out, H[r >> 4]); fb_buf_putc(out, H[r & 0xFU]);
    fb_buf_putc(out, H[g >> 4]); fb_buf_putc(out, H[g & 0xFU]);
    fb_buf_putc(out, H[b >> 4]); fb_buf_putc(out, H[b & 0xFU]);
}

static void svg_put_xml_escaped(fb_buf_t *out, const char *s) {
    fb_u32 i;
    if (!s) return;
    for (i = 0U; s[i] != '\0'; ++i) {
        char ch = s[i];
        if (ch == '&') fb_buf_puts(out, "&amp;");
        else if (ch == '<') fb_buf_puts(out, "&lt;");
        else if (ch == '>') fb_buf_puts(out, "&gt;");
        else if (ch == '"') fb_buf_puts(out, "&quot;");
        else if (ch == '\'') fb_buf_puts(out, "&#39;");
        else if ((fb_u8)ch >= 0x20U) fb_buf_putc(out, ch);
    }
}

int fb_vec_to_svg_ex(
    const fb_u8 *data,
    fb_u32 len,
    fb_u8 paper_override,
    const char *title,
    fb_buf_t *out
) {
    fb_vec_view_t v;
    fb_u8 eff_paper;
    float w_mm, h_mm;
    fb_u32 paper_col, i;

    if (!out || !fb_vec_validate(data, len, &v)) {
        return 0;
    }
    if (v.w_mm_x10 == 0U || v.h_mm_x10 == 0U) {
        return 0;
    }
    eff_paper = (paper_override >= 1U && paper_override <= 6U)
        ? (fb_u8)(paper_override - 1U) : (fb_u8)v.paper_id;
    w_mm = (float)v.w_mm_x10 * 0.1f;
    h_mm = (float)v.h_mm_x10 * 0.1f;

    fb_buf_puts(out, "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 ");
    svg_put_f2(out, w_mm);
    fb_buf_putc(out, ' ');
    svg_put_f2(out, h_mm);
    fb_buf_puts(out, "\" width=\"");
    svg_put_f2(out, w_mm);
    fb_buf_puts(out, "mm\" height=\"");
    svg_put_f2(out, h_mm);
    fb_buf_puts(out, "mm\" preserveAspectRatio=\"xMidYMid meet\">\n");

    if (title && title[0] != '\0') {
        fb_buf_puts(out, "<title>");
        svg_put_xml_escaped(out, title);
        fb_buf_puts(out, "</title>\n");
    }

    if (v.clip_count > 0U) {
        fb_buf_puts(out, "<defs>\n");
        for (i = 0U; i < v.clip_count; ++i) {
            const fb_u8 *cl = v.clips_ptr + i * FB_VEC_CLIP_STRIDE;
            float x0 = fb_rd_f32(cl + 0U);
            float y0 = fb_rd_f32(cl + 4U);
            float x1 = fb_rd_f32(cl + 8U);
            float y1 = fb_rd_f32(cl + 12U);
            fb_buf_puts(out, "<clipPath id=\"c");
            fb_buf_put_u32(out, i + 1U);
            fb_buf_puts(out, "\"><rect x=\"");
            svg_put_f2(out, x0);
            fb_buf_puts(out, "\" y=\"");
            svg_put_f2(out, y0);
            fb_buf_puts(out, "\" width=\"");
            svg_put_f2(out, x1 - x0);
            fb_buf_puts(out, "\" height=\"");
            svg_put_f2(out, y1 - y0);
            fb_buf_puts(out, "\"/></clipPath>\n");
        }
        fb_buf_puts(out, "</defs>\n");
    }

    paper_col = fb_vec_paper_rgba8(eff_paper);
    if ((paper_col >> 24) > 0U) {
        fb_buf_puts(out, "<rect width=\"");
        svg_put_f2(out, w_mm);
        fb_buf_puts(out, "\" height=\"");
        svg_put_f2(out, h_mm);
        fb_buf_puts(out, "\" fill=\"");
        svg_put_hex_rgb(out, paper_col);
        fb_buf_puts(out, "\"/>\n");
    }

    for (i = 0U; i < v.instance_count && !out->overflow; ++i) {
        const fb_u8 *in = v.instances_ptr + i * FB_VEC_INSTANCE_STRIDE;
        fb_u32 sid = fb_rd_u32(in + 4U);
        float ix = fb_rd_f32(in + 8U);
        float iy = fb_rd_f32(in + 12U);
        float m00 = fb_rd_f32(in + 16U);
        float m01 = fb_rd_f32(in + 20U);
        float m10 = fb_rd_f32(in + 24U);
        float m11 = fb_rd_f32(in + 28U);
        fb_u32 col = fb_rd_u32(in + 32U);
        fb_u32 clip_id = fb_rd_u32(in + 36U) & 0xFFFFU;
        const fb_u8 *sh = v.shapes_ptr + sid * FB_VEC_SHAPE_STRIDE;
        fb_u32 first = fb_rd_u32(sh + 0U);
        fb_u32 cnt = fb_rd_u32(sh + 4U);
        fb_u8 alpha;
        fb_u32 k;
        int in_contour = 0;
        fb_u32 sx_b = 0U, sy_b = 0U;

        if (col == 0U) {
            col = fb_vec_pen_rgba8(eff_paper, (fb_u8)fb_rd_u32(sh + 24U));
        }
        alpha = (fb_u8)(col >> 24);
        if (alpha == 0U) continue;

        fb_buf_puts(out, "<path");
        if (clip_id != 0U) {
            fb_buf_puts(out, " clip-path=\"url(#c");
            fb_buf_put_u32(out, clip_id);
            fb_buf_puts(out, ")\"");
        }
        fb_buf_puts(out, " d=\"");
        for (k = 0U; k < cnt; ++k) {
            const fb_u8 *c = v.curves_ptr + (first + k) * FB_VEC_CURVE_STRIDE;
            fb_u32 p1x_b = fb_rd_u32(c + 0U);
            fb_u32 p1y_b = fb_rd_u32(c + 4U);
            fb_u32 p3x_b = fb_rd_u32(c + 16U);
            fb_u32 p3y_b = fb_rd_u32(c + 20U);
            float l1x = fb_rd_f32(c + 0U), l1y = fb_rd_f32(c + 4U);
            float l2x = fb_rd_f32(c + 8U), l2y = fb_rd_f32(c + 12U);
            float l3x = fb_rd_f32(c + 16U), l3y = fb_rd_f32(c + 20U);
            float q1x = m00 * l1x + m01 * l1y + ix;
            float q1y = m10 * l1x + m11 * l1y + iy;
            float q2x = m00 * l2x + m01 * l2y + ix;
            float q2y = m10 * l2x + m11 * l2y + iy;
            float q3x = m00 * l3x + m01 * l3y + ix;
            float q3y = m10 * l3x + m11 * l3y + iy;
            if (!in_contour) {
                sx_b = p1x_b;
                sy_b = p1y_b;
                fb_buf_putc(out, 'M');
                svg_put_f2(out, q1x);
                fb_buf_putc(out, ' ');
                svg_put_f2(out, q1y);
                in_contour = 1;
            }
            fb_buf_puts(out, " Q");
            svg_put_f2(out, q2x);
            fb_buf_putc(out, ' ');
            svg_put_f2(out, q2y);
            fb_buf_putc(out, ' ');
            svg_put_f2(out, q3x);
            fb_buf_putc(out, ' ');
            svg_put_f2(out, q3y);
            if (p3x_b == sx_b && p3y_b == sy_b) {
                fb_buf_puts(out, " Z ");
                in_contour = 0;
            }
        }
        fb_buf_puts(out, "\" fill=\"");
        svg_put_hex_rgb(out, col);
        fb_buf_puts(out, "\" fill-rule=\"nonzero\"");
        if (alpha < 255U) {
            fb_buf_puts(out, " fill-opacity=\"");
            svg_put_f2(out, (float)alpha / 255.0f);
            fb_buf_putc(out, '"');
        }
        fb_buf_puts(out, "/>\n");
    }

    fb_buf_puts(out, "</svg>\n");
    return out->overflow ? 0 : 1;
}

int fb_vec_to_svg(const fb_u8 *data, fb_u32 len, fb_buf_t *out) {
    return fb_vec_to_svg_ex(data, len, 0U, (const char *)0, out);
}

/* --- Cancellation-Free Citardauq MIT Slug Analytic-Winding CPU Rasterizer --- */

static fb_u32 slug_root_code(float y1, float y2, float y3) {
    fb_u32 i1 = (y1 > 0.0f) ? 1U : 0U;
    fb_u32 i2 = (y2 > 0.0f) ? 2U : 0U;
    fb_u32 i3 = (y3 > 0.0f) ? 4U : 0U;
    fb_u32 shift = (i3 | i2 | i1) * 2U;
    return (0x2E74U >> shift) & 3U;
}

/*
 * Solve a*t^2 - 2*b*t + c = 0 from sample-relative coordinates (y1, y2, y3)
 * with exact 2^-80 prescaling (matching shaders/slug_math.bento:9-25),
 * RFD 0018 scale-relative linear check, and Citardauq's cancellation-free root pair.
 * Returns 1 if real root(s) were written to (*out_t1, *out_t2), or 0 if no root
 * should contribute coverage (disc <= 0 on code == 3, or degenerate a == b == 0).
 */
static int slug_solve_roots(
    fb_u32 code,
    float y1, float y2, float y3,
    float *out_t1, float *out_t2
) {
    float peak = f32_max(f32_abs(y1), f32_max(f32_abs(y2), f32_abs(y3)));
    float factor = (peak > 1.0e18f)
        ? (1.0f / (65536.0f * 65536.0f * 65536.0f * 65536.0f * 65536.0f))
        : 1.0f;
    float c = y1 * factor;
    float h = y2 * factor;
    float a = (c - 2.0f * h) + y3 * factor;
    float b = c - h;
    float abs_a = f32_abs(a);
    float abs_b = f32_abs(b);
    float lin_thresh = f32_max(factor * (1.0f / 65536.0f), 1.0e-4f * abs_b);
    if (abs_a <= lin_thresh) {
        float t;
        if (abs_b <= 1.0e-37f) return 0;
        t = (c * 0.5f) / b;
        *out_t1 = t;
        *out_t2 = t;
        return 1;
    }
    {
        float disc = b * b - a * c;
        float d;
        if (disc <= 0.0f) {
            if (code == 3U) return 0;
            *out_t1 = b / a;
            *out_t2 = *out_t1;
            return 1;
        }
        d = fb_vec_sqrtf(disc);
        if (b >= 0.0f) {
            float q = b + d;
            *out_t1 = (q > 1.0e-37f) ? (c / q) : 0.0f;
            *out_t2 = q / a;
        } else {
            float q = b - d;
            *out_t1 = q / a;
            *out_t2 = (q < -1.0e-37f) ? (c / q) : 0.0f;
        }
    }
    return 1;
}

static void slug_accum_curve(
    float q1x, float q1y,
    float q2x, float q2y,
    float q3x, float q3y,
    float *xcov, float *xwgt,
    float *ycov, float *ywgt
) {
    /* Horizontal ray (+X at y = 0) */
    fb_u32 hcode = slug_root_code(q1y, q2y, q3y);
    if (hcode != 0U) {
        float t1, t2;
        if (slug_solve_roots(hcode, q1y, q2y, q3y, &t1, &t2)) {
            float ax = q1x - 2.0f * q2x + q3x;
            float bx = q1x - q2x;
            if ((hcode & 1U) != 0U) {
                float x = (ax * t1 - 2.0f * bx) * t1 + q1x;
                *xcov += f32_clamp(x + 0.5f, 0.0f, 1.0f);
                *xwgt = f32_max(*xwgt, f32_clamp(1.0f - f32_abs(x) * 2.0f, 0.0f, 1.0f));
            }
            if ((hcode & 2U) != 0U) {
                float x = (ax * t2 - 2.0f * bx) * t2 + q1x;
                *xcov -= f32_clamp(x + 0.5f, 0.0f, 1.0f);
                *xwgt = f32_max(*xwgt, f32_clamp(1.0f - f32_abs(x) * 2.0f, 0.0f, 1.0f));
            }
        }
    }

    /* Vertical ray (+Y at x = 0) */
    {
        fb_u32 vcode = slug_root_code(q1x, q2x, q3x);
        if (vcode != 0U) {
            float t1, t2;
            if (slug_solve_roots(vcode, q1x, q2x, q3x, &t1, &t2)) {
                float ay = q1y - 2.0f * q2y + q3y;
                float by = q1y - q2y;
                if ((vcode & 1U) != 0U) {
                    float y = (ay * t1 - 2.0f * by) * t1 + q1y;
                    *ycov -= f32_clamp(y + 0.5f, 0.0f, 1.0f);
                    *ywgt = f32_max(*ywgt, f32_clamp(1.0f - f32_abs(y) * 2.0f, 0.0f, 1.0f));
                }
                if ((vcode & 2U) != 0U) {
                    float y = (ay * t2 - 2.0f * by) * t2 + q1y;
                    *ycov += f32_clamp(y + 0.5f, 0.0f, 1.0f);
                    *ywgt = f32_max(*ywgt, f32_clamp(1.0f - f32_abs(y) * 2.0f, 0.0f, 1.0f));
                }
            }
        }
    }
}

static float slug_combine_cov(float xcov, float xwgt, float ycov, float ywgt) {
    float num = f32_abs(xcov * xwgt + ycov * ywgt);
    float den = f32_max(xwgt + ywgt, 1.0f / 65536.0f);
    float m = f32_min(f32_abs(xcov), f32_abs(ycov));
    return f32_clamp(f32_max(num / den, m), 0.0f, 1.0f);
}

static void blend_rgba8_over(fb_u8 *dst, fb_u32 src_rgba8, float cov) {
    float sa_f = ((float)((src_rgba8 >> 24) & 0xFFU) / 255.0f) * cov;
    fb_u32 sr = src_rgba8 & 0xFFU;
    fb_u32 sg = (src_rgba8 >> 8) & 0xFFU;
    fb_u32 sb = (src_rgba8 >> 16) & 0xFFU;
    fb_u32 da = dst[3];
    if (sa_f <= 0.002f) return;
    if (sa_f >= 0.998f) {
        dst[0] = (fb_u8)sr;
        dst[1] = (fb_u8)sg;
        dst[2] = (fb_u8)sb;
        dst[3] = 255U;
        return;
    }
    if (da == 0U) {
        fb_u32 oa = (fb_u32)(sa_f * 255.0f + 0.5f);
        dst[0] = (fb_u8)sr;
        dst[1] = (fb_u8)sg;
        dst[2] = (fb_u8)sb;
        dst[3] = (fb_u8)(oa > 255U ? 255U : oa);
        return;
    }
    if (da == 255U) {
        float inv = 1.0f - sa_f;
        dst[0] = (fb_u8)((float)sr * sa_f + (float)dst[0] * inv + 0.5f);
        dst[1] = (fb_u8)((float)sg * sa_f + (float)dst[1] * inv + 0.5f);
        dst[2] = (fb_u8)((float)sb * sa_f + (float)dst[2] * inv + 0.5f);
        dst[3] = 255U;
        return;
    }
    {
        float da_f = (float)da / 255.0f;
        float inv = 1.0f - sa_f;
        float oa_f = sa_f + da_f * inv;
        float inv_oa = (oa_f > 1.0e-6f) ? (1.0f / oa_f) : 0.0f;
        fb_u32 oa = (fb_u32)(oa_f * 255.0f + 0.5f);
        dst[0] = (fb_u8)(((float)sr * sa_f + (float)dst[0] * da_f * inv) * inv_oa + 0.5f);
        dst[1] = (fb_u8)(((float)sg * sa_f + (float)dst[1] * da_f * inv) * inv_oa + 0.5f);
        dst[2] = (fb_u8)(((float)sb * sa_f + (float)dst[2] * da_f * inv) * inv_oa + 0.5f);
        dst[3] = (fb_u8)(oa > 255U ? 255U : oa);
    }
}

/* Only the exact path emitted by fb_vec_unit_rect is eligible. A slab can
 * supply its own bounds and shape IDs, so neither proves coverage. */
static int unit_rect_path(const fb_u8 *curves) {
    static const float edge[4][6] = {
        {0,0, .5f,0, 1,0}, {1,0, 1,.5f, 1,1},
        {1,1, .5f,1, 0,1}, {0,1, 0,.5f, 0,0}
    };
    fb_u32 i, j;
    for (i = 0; i < 4; ++i)
        for (j = 0; j < 6; ++j)
            if (fb_rd_f32(curves + i * FB_VEC_CURVE_STRIDE + j * 4) != edge[i][j])
                return 0;
    return 1;
}

#define RAST_STACK_CURVES 128U

int fb_vec_to_rgba_ex(
    const fb_u8 *data,
    fb_u32 len,
    fb_u8 paper_override,
    fb_u8 *rgba_out,
    fb_u32 out_w,
    fb_u32 out_h
) {
    return fb_vec_to_rgba_layers(data, len, paper_override, rgba_out, out_w, out_h, 0, 0);
}

int fb_vec_to_rgba_layers(
    const fb_u8 *data, fb_u32 len, fb_u8 paper_override,
    fb_u8 *rgba_out, fb_u32 out_w, fb_u32 out_h,
    const fb_vec_view_t *slabs, fb_u32 count
) {
    return fb_vec_raster_layer(data, len, paper_override, rgba_out, out_w, out_h, slabs, count, 1);
}

int fb_vec_raster_layer(
    const fb_u8 *data, fb_u32 len, fb_u8 paper_override,
    fb_u8 *rgba_out, fb_u32 out_w, fb_u32 out_h,
    const fb_vec_view_t *slabs, fb_u32 count, int clear
) {
    fb_vec_view_t v;
    fb_u8 eff_paper;
    fb_u32 bg, i, total_px;
    fb_u8 bgr, bgg, bgb, bga;
    float sx, sy;

    if (!rgba_out || out_w == 0U || out_h == 0U) {
        return 0;
    }
    if (count >= FB_VEC_MAX_STATIC_SLABS || (count && !slabs) ||
        !fb_vec_validate_ex(data, len, count != 0U, &v) || !v.w_mm_x10 || !v.h_mm_x10) {
        return 0;
    }
    /* Check external references before writing even the background. */
    for (i = 0; count && i < v.instance_count; ++i) {
        const fb_u8 *in = v.instances_ptr + i * FB_VEC_INSTANCE_STRIDE;
        fb_u32 id = fb_rd_u32(in), sid = fb_rd_u32(in + 4U);
        if (id > count) return 0;
        if (id) {
            const fb_vec_view_t *src = &slabs[id - 1U];
            if (!src->shapes_ptr || !src->curves_ptr || sid >= src->shape_count) return 0;
            if (!fb_rd_u32(in + 32U) &&
                fb_rd_u32(src->shapes_ptr + sid * FB_VEC_SHAPE_STRIDE + 24U) == FB_VEC_PEN_NONE)
                return 0;
        }
    }

    eff_paper = (paper_override >= 1U && paper_override <= 6U)
        ? (fb_u8)(paper_override - 1U) : (fb_u8)v.paper_id;
    if (clear) {
        bg = fb_vec_paper_rgba8(eff_paper);
        bgr = (fb_u8)(bg & 0xFFU);
        bgg = (fb_u8)((bg >> 8) & 0xFFU);
        bgb = (fb_u8)((bg >> 16) & 0xFFU);
        bga = (fb_u8)((bg >> 24) & 0xFFU);
        total_px = out_w * out_h;
        for (i = 0U; i < total_px; ++i) {
            rgba_out[i * 4U + 0U] = bgr;
            rgba_out[i * 4U + 1U] = bgg;
            rgba_out[i * 4U + 2U] = bgb;
            rgba_out[i * 4U + 3U] = bga;
        }
    }

    sx = (float)out_w / ((float)v.w_mm_x10 * 0.1f);
    sy = (float)out_h / ((float)v.h_mm_x10 * 0.1f);

    for (i = 0U; i < v.instance_count; ++i) {
        const fb_u8 *in = v.instances_ptr + i * FB_VEC_INSTANCE_STRIDE;
        fb_u32 sid = fb_rd_u32(in + 4U);
        float ix = fb_rd_f32(in + 8U);
        float iy = fb_rd_f32(in + 12U);
        float m00 = fb_rd_f32(in + 16U);
        float m01 = fb_rd_f32(in + 20U);
        float m10 = fb_rd_f32(in + 24U);
        float m11 = fb_rd_f32(in + 28U);
        fb_u32 col = fb_rd_u32(in + 32U);
        fb_u32 clip_id = fb_rd_u32(in + 36U) & 0xFFFFU;
        fb_u32 id = fb_rd_u32(in);
        const fb_vec_view_t *src = id ? &slabs[id - 1U] : &v;
        const fb_u8 *sh = src->shapes_ptr + sid * FB_VEC_SHAPE_STRIDE;
        fb_u32 first = fb_rd_u32(sh + 0U);
        fb_u32 cnt = fb_rd_u32(sh + 4U);
        float smin_x = fb_rd_f32(sh + 8U);
        float smin_y = fb_rd_f32(sh + 12U);
        float smax_x = fb_rd_f32(sh + 16U);
        float smax_y = fb_rd_f32(sh + 20U);
        float a00 = sx * m00, a01 = sx * m01, tx = sx * ix;
        float a10 = sy * m10, a11 = sy * m11, ty = sy * iy;
        float cx[4], cy[4], bb_x0, bb_y0, bb_x1, bb_y1;
        fb_i32 px0, py0, px1, py1, px, py;

        if (col == 0U) {
            col = fb_vec_pen_rgba8(eff_paper, (fb_u8)fb_rd_u32(sh + 24U));
        }
        if ((col >> 24) == 0U) continue;

        /* Transformed pixel AABB */
        cx[0] = a00 * smin_x + a01 * smin_y + tx; cy[0] = a10 * smin_x + a11 * smin_y + ty;
        cx[1] = a00 * smax_x + a01 * smin_y + tx; cy[1] = a10 * smax_x + a11 * smin_y + ty;
        cx[2] = a00 * smax_x + a01 * smax_y + tx; cy[2] = a10 * smax_x + a11 * smax_y + ty;
        cx[3] = a00 * smin_x + a01 * smax_y + tx; cy[3] = a10 * smin_x + a11 * smax_y + ty;
        bb_x0 = f32_min(f32_min(cx[0], cx[1]), f32_min(cx[2], cx[3])) - 1.0f;
        bb_x1 = f32_max(f32_max(cx[0], cx[1]), f32_max(cx[2], cx[3])) + 1.0f;
        bb_y0 = f32_min(f32_min(cy[0], cy[1]), f32_min(cy[2], cy[3])) - 1.0f;
        bb_y1 = f32_max(f32_max(cy[0], cy[1]), f32_max(cy[2], cy[3])) + 1.0f;

        if (clip_id != 0U) {
            const fb_u8 *cl = v.clips_ptr + (clip_id - 1U) * FB_VEC_CLIP_STRIDE;
            bb_x0 = f32_max(bb_x0, fb_rd_f32(cl + 0U) * sx);
            bb_y0 = f32_max(bb_y0, fb_rd_f32(cl + 4U) * sy);
            bb_x1 = f32_min(bb_x1, fb_rd_f32(cl + 8U) * sx);
            bb_y1 = f32_min(bb_y1, fb_rd_f32(cl + 12U) * sy);
        }

        if (bb_x1 <= 0.0f || bb_y1 <= 0.0f || bb_x0 >= (float)out_w || bb_y0 >= (float)out_h) {
            continue;
        }
        px0 = (bb_x0 < 0.0f) ? 0 : (fb_i32)bb_x0;
        py0 = (bb_y0 < 0.0f) ? 0 : (fb_i32)bb_y0;
        px1 = (bb_x1 >= (float)out_w) ? (fb_i32)out_w : ((fb_i32)bb_x1 + 1);
        py1 = (bb_y1 >= (float)out_h) ? (fb_i32)out_h : ((fb_i32)bb_y1 + 1);
        if (px1 > (fb_i32)out_w) px1 = (fb_i32)out_w;
        if (py1 > (fb_i32)out_h) py1 = (fb_i32)out_h;
        if (px0 >= px1 || py0 >= py1) continue;

        if (cnt <= RAST_STACK_CURVES) {
            /* Fast path: transform all <= 128 curves once into stack arrays with per-curve bounds. */
            float qc[RAST_STACK_CURVES * 6U];
            float qmin_x[RAST_STACK_CURVES], qmax_x[RAST_STACK_CURVES];
            float qmin_y[RAST_STACK_CURVES], qmax_y[RAST_STACK_CURVES];
            fb_u32 k;
            int solid = cnt == 4 && (col >> 24) == 255 && a01 == 0 && a10 == 0 &&
                a00 > 2 && a11 > 2 && a00 <= 65536 && a11 <= 65536 &&
                unit_rect_path(src->curves_ptr + first * FB_VEC_CURVE_STRIDE);
            for (k = 0U; k < cnt; ++k) {
                const fb_u8 *c = src->curves_ptr + (first + k) * FB_VEC_CURVE_STRIDE;
                float l1x = fb_rd_f32(c + 0U), l1y = fb_rd_f32(c + 4U);
                float l2x = fb_rd_f32(c + 8U), l2y = fb_rd_f32(c + 12U);
                float l3x = fb_rd_f32(c + 16U), l3y = fb_rd_f32(c + 20U);
                float p1x = a00 * l1x + a01 * l1y + tx;
                float p1y = a10 * l1x + a11 * l1y + ty;
                float p2x = a00 * l2x + a01 * l2y + tx;
                float p2y = a10 * l2x + a11 * l2y + ty;
                float p3x = a00 * l3x + a01 * l3y + tx;
                float p3y = a10 * l3x + a11 * l3y + ty;
                qc[k * 6U + 0U] = p1x; qc[k * 6U + 1U] = p1y;
                qc[k * 6U + 2U] = p2x; qc[k * 6U + 3U] = p2y;
                qc[k * 6U + 4U] = p3x; qc[k * 6U + 5U] = p3y;
                qmin_x[k] = f32_min(p1x, f32_min(p2x, p3x));
                qmax_x[k] = f32_max(p1x, f32_max(p2x, p3x));
                qmin_y[k] = f32_min(p1y, f32_min(p2y, p3y));
                qmax_y[k] = f32_max(p1y, f32_max(p2y, p3y));
            }
            for (py = py0; py < py1; ++py) {
                float fy = (float)py + 0.5f;
                fb_u8 *row = rgba_out + ((fb_u32)py * out_w) * 4U;
                for (px = px0; px < px1; ++px) {
                    float fx = (float)px + 0.5f;
                    float xcov = 0.0f, xwgt = 0.0f, ycov = 0.0f, ywgt = 0.0f;
                    float cov;
                    /* Both rays have full winding in the opaque interior.
                     * Leave fractional edges and clipped bounds to Slug. */
                    if (solid && fy > ty + 0.5f && fy < ty + a11 - 0.5f &&
                        fx > tx + 0.5f && fx < tx + a00 - 0.5f) {
                        fb_wr_u32(row + (fb_u32)px * 4U, col);
                        continue;
                    }
                    for (k = 0U; k < cnt; ++k) {
                        int h_act = !(qmax_y[k] <= fy || qmin_y[k] > fy);
                        int v_act = !(qmax_x[k] <= fx || qmin_x[k] > fx);
                        if (!h_act && !v_act) continue;
                        slug_accum_curve(
                            qc[k * 6U + 0U] - fx, qc[k * 6U + 1U] - fy,
                            qc[k * 6U + 2U] - fx, qc[k * 6U + 3U] - fy,
                            qc[k * 6U + 4U] - fx, qc[k * 6U + 5U] - fy,
                            &xcov, &xwgt, &ycov, &ywgt);
                    }
                    cov = slug_combine_cov(xcov, xwgt, ycov, ywgt);
                    if (cov > 0.002f) {
                        blend_rgba8_over(row + (fb_u32)px * 4U, col, cov);
                    }
                }
            }
        } else {
            /* General unbounded-curve-count path */
            fb_u32 k;
            for (py = py0; py < py1; ++py) {
                float fy = (float)py + 0.5f;
                fb_u8 *row = rgba_out + ((fb_u32)py * out_w) * 4U;
                for (px = px0; px < px1; ++px) {
                    float fx = (float)px + 0.5f;
                    float xcov = 0.0f, xwgt = 0.0f, ycov = 0.0f, ywgt = 0.0f;
                    float cov;
                    for (k = 0U; k < cnt; ++k) {
                        const fb_u8 *c = src->curves_ptr + (first + k) * FB_VEC_CURVE_STRIDE;
                        float l1x = fb_rd_f32(c + 0U), l1y = fb_rd_f32(c + 4U);
                        float l2x = fb_rd_f32(c + 8U), l2y = fb_rd_f32(c + 12U);
                        float l3x = fb_rd_f32(c + 16U), l3y = fb_rd_f32(c + 20U);
                        slug_accum_curve(
                            a00 * l1x + a01 * l1y + tx - fx, a10 * l1x + a11 * l1y + ty - fy,
                            a00 * l2x + a01 * l2y + tx - fx, a10 * l2x + a11 * l2y + ty - fy,
                            a00 * l3x + a01 * l3y + tx - fx, a10 * l3x + a11 * l3y + ty - fy,
                            &xcov, &xwgt, &ycov, &ywgt);
                    }
                    cov = slug_combine_cov(xcov, xwgt, ycov, ywgt);
                    if (cov > 0.002f) {
                        blend_rgba8_over(row + (fb_u32)px * 4U, col, cov);
                    }
                }
            }
        }
    }

    return 1;
}

int fb_vec_to_rgba(
    const fb_u8 *data,
    fb_u32 len,
    fb_u8 *rgba_out,
    fb_u32 out_w,
    fb_u32 out_h
) {
    return fb_vec_to_rgba_ex(data, len, 0U, rgba_out, out_w, out_h);
}
