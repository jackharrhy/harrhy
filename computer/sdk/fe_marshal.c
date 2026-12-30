#include "fe_marshal.h"

#define TYPES 64U
#define FIELDS 128U
#define SLOTS 512U
#define COPY 1U
#define ZERO 2U
#define REMAP 3U

typedef struct {
    const fb_u8 *base, *types[TYPES], *slots;
    fb_u32 nt, ns, meta, size;
} layout_t;

static const fb_u8 *type_of(const layout_t *s, fb_u32 id) {
    fb_u32 i;
    for (i = 0; i < s->nt; ++i) if (fb_rd_u32(s->types[i]) == id) return s->types[i];
    return 0;
}

static const fb_u8 *slot_of(const layout_t *s, fb_u32 handle) {
    fb_u32 idx = FE_ALLOC_INDEX(handle);
    const fb_u8 *p;
    if (!idx || idx > s->ns) return 0;
    p = s->slots + 16*(idx-1);
    return fb_rd_u32(p) == handle ? p : 0;
}

static fb_u32 width(const fb_u8 *f) {
    return fb_rd_u16(f+6) * (fb_rd_u16(f+4) == FE_FGS_BYTES ? 1U : 4U);
}

static int same(const fb_u8 *a, const fb_u8 *b, fb_u32 n) {
    fb_u32 i;
    for (i = 0; i < n; ++i) if (a[i] != b[i]) return 0;
    return 1;
}

static int parse(layout_t *s, const fb_u8 *p, fb_u32 n, int metadata_only) {
    fb_u32 i, j, k, at = 24, prev = 0, stride, nf, end, tag, off, count;
    const fb_u8 *t, *f, *slot;
    if (!p || n < 24 || fb_rd_u32(p) != 0x31534746U || fb_rd_u32(p+4) != 1U) return 0;
    s->base = p;
    s->nt = fb_rd_u32(p+8);
    s->ns = fb_rd_u32(p+12);
    s->size = fb_rd_u32(p+16);
    if (!s->nt || s->nt > TYPES || !s->ns || s->ns > SLOTS || s->size > FE_FGS_MAX) return 0;
    for (i = 0; i < s->nt; ++i) {
        if (n-at < 16) return 0;
        t = s->types[i] = p+at;
        at += 16;
        stride = fb_rd_u32(t+8);
        nf = fb_rd_u32(t+12);
        if (fb_rd_u32(t) <= prev || !fb_rd_u32(t+4) || !stride || stride > FE_FGS_MAX ||
            nf > FIELDS || nf > (n-at)/16) return 0;
        prev = fb_rd_u32(t);
        end = 0;
        for (j = 0; j < nf; ++j) {
            f = p+at;
            at += 16;
            tag = fb_rd_u16(f+4);
            off = fb_rd_u32(f+8);
            if (!fb_rd_u32(f) || tag < FE_FGS_BYTES || tag > FE_FGS_HANDLE ||
                !width(f) || off < end || off > stride || width(f) > stride-off ||
                ((tag == FE_FGS_HANDLE) != (fb_rd_u32(f+12) != 0))) return 0;
            for (k = 0; k < j; ++k) if (fb_rd_u32(t+16+k*16) == fb_rd_u32(f)) return 0;
            end = off + width(f);
        }
    }
    for (i = 0; i < s->nt; ++i) {
        t = s->types[i];
        for (j = 0; j < fb_rd_u32(t+12); ++j) {
            f = t+16+16*j;
            if (fb_rd_u32(f+12) && !type_of(s, fb_rd_u32(f+12))) return 0;
        }
    }
    if (s->ns > (n-at)/16) return 0;
    s->slots = p+at;
    s->meta = at += 16*s->ns;
    if (at > s->size || n != (metadata_only ? at : s->size)) return 0;
    for (i = 0; i < s->ns; ++i) {
        slot = s->slots+16*i;
        t = type_of(s, fb_rd_u32(slot+4));
        count = fb_rd_u32(slot+8);
        if (!t || FE_ALLOC_INDEX(fb_rd_u32(slot)) != i+1 || !FE_ALLOC_GEN(fb_rd_u32(slot)) ||
            fb_rd_u32(slot+12) != at || !count || count > (s->size-at)/fb_rd_u32(t+8)) return 0;
        at += count * fb_rd_u32(t+8);
    }
    return at == s->size && slot_of(s, fb_rd_u32(p+20)) != 0;
}

static int handles(const layout_t *s) {
    fb_u32 i, j, k, row, id;
    const fb_u8 *slot, *t, *f, *data, *target;
    for (i = 0; i < s->ns; ++i) {
        slot = s->slots + 16*i;
        t = type_of(s, fb_rd_u32(slot+4));
        for (j = 0; j < fb_rd_u32(t+12); ++j) {
            f = t+16+16*j;
            if (fb_rd_u16(f+4) != FE_FGS_HANDLE) continue;
            data = s->base + fb_rd_u32(slot+12) + fb_rd_u32(f+8);
            for (row = 0; row < fb_rd_u32(slot+8); ++row) {
                for (k = 0; k < width(f); k += 4) {
                    id = fb_rd_u32(data + row*fb_rd_u32(t+8) + k);
                    if (!id) continue;
                    target = slot_of(s, id);
                    if (!target || fb_rd_u32(target+4) != fb_rd_u32(f+12)) return 0;
                }
            }
        }
    }
    return 1;
}

fb_i32 fe_marshal_validate(fe_bytes_t bytes) {
    return fe_marshal_validate_bytes(bytes.p, bytes.n);
}

fb_i32 fe_marshal_validate_bytes(const fb_u8 *p, fb_u32 n) {
    layout_t s;
    return parse(&s, p, n, 0) && handles(&s) ? FE_OK : FE_ERR_INVALID;
}

/* Each slot has one row program of (opcode, src, dst, bytes) words.
 * Generation and index remain stable while the slot's byte offset changes.
 * Verify the complete program against both structural layouts before replay. */
typedef struct {
    fb_u8 *p;
    fb_u32 n, at;
    int verify;
} program_t;

static int emit(program_t *b, fb_u32 op, fb_u32 src, fb_u32 dst, fb_u32 len) {
    fb_u8 *p;
    if (b->n-b->at < 16) return 0;
    p = b->p ? b->p+b->at : 0;
    b->at += 16;
    if (!p) return 1;
    if (b->verify) return fb_rd_u32(p) == op && fb_rd_u32(p+4) == src &&
        fb_rd_u32(p+8) == dst && fb_rd_u32(p+12) == len;
    fb_wr_u32(p, op);
    fb_wr_u32(p+4, src);
    fb_wr_u32(p+8, dst);
    fb_wr_u32(p+12, len);
    return 1;
}

static int generate(program_t *b, const layout_t *old, const layout_t *next) {
    fb_u32 i, j, k, end, dst, op, src, len, prev, start;
    const fb_u8 *s, *d, *a, *z, *f, *g;
    if (old->ns != next->ns || !same(old->base+20, next->base+20, 4)) return 0;
    for (i = 0; i < old->ns; ++i) {
        s = old->slots+16*i;
        d = next->slots+16*i;
        if (!same(s, d, 12)) return 0;
        a = type_of(old, fb_rd_u32(s+4));
        z = type_of(next, fb_rd_u32(d+4));
        if (!emit(b, ZERO, 0, 0, fb_rd_u32(z+8))) return 0;
        end = prev = start = len = 0;
        for (j = 0; j < fb_rd_u32(z+12); ++j) {
            f = z+16+16*j;
            for (k = 0; k < fb_rd_u32(a+12); ++k) {
                g = a+16+16*k;
                if (fb_rd_u32(g) != fb_rd_u32(f)) continue;
                if (!same(g+4, f+4, 4) || !same(g+12, f+12, 4)) return 0;
                op = fb_rd_u16(f+4) == FE_FGS_HANDLE ? REMAP : COPY;
                src = fb_rd_u32(g+8);
                dst = fb_rd_u32(f+8);
                if (prev == op && start+len == src && end == dst) len += width(f);
                else {
                    if (prev && !emit(b, prev, start, end-len, len)) return 0;
                    start = src;
                    len = width(f);
                    prev = op;
                }
                end = dst + width(f);
                break;
            }
        }
        if (prev && !emit(b, prev, start, end-len, len)) return 0;
    }
    return 1;
}

fb_i32 fe_marshal_compile(fe_bytes_t src, fe_bytes_t layout, fe_buffer_t plan) {
    layout_t a, b;
    program_t out;
    if (!parse(&a, src.p, src.n, 0) || !handles(&a) ||
        !parse(&b, layout.p, layout.n, 0) || !handles(&b)) return FE_ERR_INVALID;
    out.p = plan.p;
    out.n = plan.p && plan.n < FE_PLAN_MAX ? plan.n : FE_PLAN_MAX;
    out.at = 8 + a.meta + b.meta;
    out.verify = 0;
    if (out.at > out.n || !generate(&out, &a, &b)) return FE_ERR_INVALID;
    if (plan.p) {
        fb_wr_u32(plan.p, a.meta);
        fb_wr_u32(plan.p+4, b.meta);
        fb_mem_copy(plan.p+8, a.base, a.meta);
        fb_mem_copy(plan.p+8+a.meta, b.base, b.meta);
    }
    return (fb_i32)out.at;
}

fb_i32 fe_marshal_exec(fe_buffer_t arena, fb_u32 n, fb_u32 src, fb_u32 sn, fb_u32 dst, fb_u32 dn) {
    layout_t a, b;
    program_t check;
    fb_u32 am, bm, at, i, j, row, from, to, sa, sb;
    fb_u8 *p = arena.p;
    const fb_u8 *s, *d;
    if (!p || n < 8 || n > arena.n || n > FE_PLAN_MAX || src < n || dst < n ||
        src > arena.n || sn > arena.n-src || dst > arena.n || dn > arena.n-dst ||
        (src < dst+dn && dst < src+sn)) return FE_ERR_INVALID;
    am = fb_rd_u32(p);
    bm = fb_rd_u32(p+4);
    if (am > n-8 || bm > n-8-am || !parse(&a, p+src, sn, 0) || !handles(&a) ||
        a.meta != am || !same(p+8, a.base, am) || !parse(&b, p+8+am, bm, 1) ||
        b.size != dn) return FE_ERR_INVALID;
    check.p = p;
    check.n = n;
    check.verify = 1;
    at = check.at = 8+am+bm;
    if (!generate(&check, &a, &b) || check.at != n) return FE_ERR_INVALID;
    fb_mem_copy(p+dst, b.base, bm);
    for (i = 0; i < a.ns; ++i) {
        s = a.slots+16*i;
        d = b.slots+16*i;
        sa = fb_rd_u32(type_of(&a, fb_rd_u32(s+4))+8);
        sb = fb_rd_u32(p+at+12);
        from = src + fb_rd_u32(s+12);
        to = dst + fb_rd_u32(d+12);
        fb_mem_zero(p+to, sb*fb_rd_u32(s+8));
        at += 16;
        while (at < n && fb_rd_u32(p+at) != ZERO) {
            j = fb_rd_u32(p+at+12);
            for (row = 0; row < fb_rd_u32(s+8); ++row)
                fb_mem_copy(p+to+row*sb+fb_rd_u32(p+at+8), p+from+row*sa+fb_rd_u32(p+at+4), j);
            at += 16;
        }
    }
    return FE_OK;
}

fb_i32 fe_marshal_array(fe_buffer_t out, fb_u32 stride, fb_u32 count,
                        const fe_field_t *fields, fb_u32 nf) {
    fb_u8 *p = out.p, *f;
    fb_u32 i, meta, size;
    fe_bytes_t slab;
    if (!count || !stride || nf > FIELDS || (nf && !fields)) return FE_ERR_INVALID;
    meta = 56+16*nf;
    if (count > (FE_FGS_MAX-meta)/stride) return FE_ERR_OVERFLOW;
    size = meta+stride*count;
    if (!p) return (fb_i32)size;
    if (out.n < size) return FE_ERR_OVERFLOW;
    fb_mem_zero(p, size);
    fb_wr_u32(p, 0x31534746U);
    fb_wr_u32(p+4, 1);
    fb_wr_u32(p+8, 1);
    fb_wr_u32(p+12, 1);
    fb_wr_u32(p+16, size);
    fb_wr_u32(p+20, FE_ALLOC_MAKE(1,1));
    fb_wr_u32(p+24, 1);
    fb_wr_u32(p+28, 1);
    fb_wr_u32(p+32, stride);
    fb_wr_u32(p+36, nf);
    for (i = 0; i < nf; ++i) {
        f = p+40+16*i;
        if (fields[i].tag > FE_FGS_F32 || fields[i].arity > 65535) return FE_ERR_INVALID;
        fb_wr_u32(f, fields[i].id);
        fb_wr_u16(f+4, (fb_u16)fields[i].tag);
        fb_wr_u16(f+6, (fb_u16)fields[i].arity);
        fb_wr_u32(f+8, fields[i].offset);
    }
    fb_wr_u32(p+meta-16, FE_ALLOC_MAKE(1,1));
    fb_wr_u32(p+meta-12, 1);
    fb_wr_u32(p+meta-8, count);
    fb_wr_u32(p+meta-4, meta);
    slab.p = p;
    slab.n = size;
    return fe_marshal_validate(slab) ? FE_ERR_INVALID : (fb_i32)size;
}
