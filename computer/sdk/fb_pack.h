/*
 * fb_pack.h - Strict ISO C89 Canonical 4-Slot FGS1 Pack & fb_data Provenance Validator (RFD 0021)
 *
 * Shared zero-libc, zero-heap validator and O(log N) binary-search reader for:
 *   - Canonical 4-slot FGS1 archives (DocPackRoot, DocPackEntry, DocPackPaths, DocPackData)
 *   - Prefix-only validation (Slots 1..3 validated without buffering Slot 4)
 *   - Strict disjoint 16-byte aligned entry ranges with mandatory 0x00 slack bytes
 *   - Canonical info/meta.fgs1 (3 types, <= 4 KiB) and info/defs.fgs1 (4 types) provenance slabs
 *
 * Compiles with: -std=c89 -pedantic -Wall -Wextra -Werror -Wcast-align -ffreestanding -nostdinc
 */
#ifndef FB_PACK_H
#define FB_PACK_H

#include "fe_marshal.h"

#define FB_PACK_MAGIC           0x31534746U
#define FB_PACK_VERSION         1U
#define FB_PACK_TYPE_COUNT      4U
#define FB_PACK_SLOTS_OFF       248U
#define FB_PACK_MAX_PATH        256U
#define FB_PACK_ALIGN           16U
#define FB_PACK_META_MAX_BYTES  4096U
#define FB_PACK_META_SCHEMA     1U
#define FB_PACK_DEFS_SCHEMA     1U
#define FB_PACK_DEF_KIND_MAX    5U

typedef struct {
    fb_u32 total_bytes;
    fb_u32 slot_count;
    fb_u32 entry_count;
    fb_u32 entries_off;
    fb_u32 paths_off;
    fb_u32 paths_len;
    fb_u32 data_off;
    fb_u32 data_len;
} fb_pack_view_t;

FB_C_LOCAL int fb_pack_cmp_bytes(const fb_u8 *a, fb_u32 alen, const fb_u8 *b, fb_u32 blen) {
    fb_u32 n = alen < blen ? alen : blen;
    fb_u32 i;
    for (i = 0U; i < n; ++i) {
        if (a[i] != b[i]) {
            return a[i] < b[i] ? -1 : 1;
        }
    }
    if (alen == blen) {
        return 0;
    }
    return alen < blen ? -1 : 1;
}

FB_C_LOCAL int fb_pack_valid_utf8(const fb_u8 *p, fb_u32 n, int forbid_controls) {
    fb_u32 i = 0U;
    while (i < n) {
        fb_u8 b0 = p[i];
        if (b0 < 0x80U) {
            if (forbid_controls && (b0 < 0x20U || b0 == 0x7FU)) {
                return 0;
            }
            i += 1U;
        } else if (b0 >= 0xC2U && b0 <= 0xDFU) {
            fb_u8 b1;
            if (n - i < 2U) {
                return 0;
            }
            b1 = p[i + 1U];
            if ((b1 & 0xC0U) != 0x80U) {
                return 0;
            }
            if (forbid_controls && b0 == 0xC2U && b1 <= 0x9FU) {
                return 0;
            }
            i += 2U;
        } else if (b0 >= 0xE0U && b0 <= 0xEFU) {
            fb_u8 b1, b2;
            if (n - i < 3U) {
                return 0;
            }
            b1 = p[i + 1U];
            b2 = p[i + 2U];
            if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U) {
                return 0;
            }
            if ((b0 == 0xE0U && b1 < 0xA0U) || (b0 == 0xEDU && b1 >= 0xA0U)) {
                return 0;
            }
            i += 3U;
        } else if (b0 >= 0xF0U && b0 <= 0xF4U) {
            fb_u8 b1, b2, b3;
            if (n - i < 4U) {
                return 0;
            }
            b1 = p[i + 1U];
            b2 = p[i + 2U];
            b3 = p[i + 3U];
            if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U || (b3 & 0xC0U) != 0x80U) {
                return 0;
            }
            if ((b0 == 0xF0U && b1 < 0x90U) || (b0 == 0xF4U && b1 >= 0x90U)) {
                return 0;
            }
            i += 4U;
        } else {
            return 0;
        }
    }
    return 1;
}

FB_C_LOCAL fb_u8 fb_pack_ascii_upper(fb_u8 c) {
    return (c >= (fb_u8)'a' && c <= (fb_u8)'z') ? (fb_u8)(c - 32U) : c;
}

FB_C_LOCAL int fb_pack_is_edge_ws(const fb_u8 *p, fb_u32 n, int trailing) {
    if (n == 0U) {
        return 0;
    }
    if (!trailing) {
        fb_u8 b0 = p[0];
        if (b0 == 0x20U || (b0 >= 0x09U && b0 <= 0x0DU)) {
            return 1;
        }
        if (n >= 2U && b0 == 0xC2U && p[1] == 0xA0U) {
            return 1;
        }
        if (n >= 3U && b0 == 0xE2U && p[1] == 0x80U && p[2] >= 0x80U && p[2] <= 0x8AU) {
            return 1;
        }
        if (n >= 3U && b0 == 0xE3U && p[1] == 0x80U && p[2] == 0x80U) {
            return 1;
        }
    } else {
        fb_u8 last = p[n - 1U];
        if (last == 0x20U || (last >= 0x09U && last <= 0x0DU)) {
            return 1;
        }
        if (n >= 2U && p[n - 2U] == 0xC2U && last == 0xA0U) {
            return 1;
        }
        if (n >= 3U && p[n - 3U] == 0xE2U && p[n - 2U] == 0x80U && last >= 0x80U && last <= 0x8AU) {
            return 1;
        }
        if (n >= 3U && p[n - 3U] == 0xE3U && p[n - 2U] == 0x80U && last == 0x80U) {
            return 1;
        }
    }
    return 0;
}

FB_C_LOCAL int fb_pack_is_reserved_stem(const fb_u8 *seg, fb_u32 seg_len) {
    fb_u32 stem_len = 0U;
    fb_u8 s[8];
    fb_u32 i;
    while (stem_len < seg_len && seg[stem_len] != (fb_u8)'.') {
        stem_len += 1U;
    }
    if (stem_len < 3U || stem_len > 7U) {
        return 0;
    }
    for (i = 0U; i < stem_len; ++i) {
        s[i] = fb_pack_ascii_upper(seg[i]);
    }
    if (stem_len == 3U) {
        if ((s[0] == 'C' && s[1] == 'O' && s[2] == 'N') ||
            (s[0] == 'P' && s[1] == 'R' && s[2] == 'N') ||
            (s[0] == 'A' && s[1] == 'U' && s[2] == 'X') ||
            (s[0] == 'N' && s[1] == 'U' && s[2] == 'L')) {
            return 1;
        }
    } else if (stem_len == 4U) {
        if (s[3] >= (fb_u8)'0' && s[3] <= (fb_u8)'9') {
            if ((s[0] == 'C' && s[1] == 'O' && s[2] == 'M') ||
                (s[0] == 'L' && s[1] == 'P' && s[2] == 'T')) {
                return 1;
            }
        }
    } else if (stem_len == 6U) {
        if (s[0] == 'C' && s[1] == 'O' && s[2] == 'N' && s[3] == 'I' && s[4] == 'N' && s[5] == '$') {
            return 1;
        }
    } else if (stem_len == 7U) {
        if (s[0] == 'C' && s[1] == 'O' && s[2] == 'N' && s[3] == 'O' && s[4] == 'U' && s[5] == 'T' &&
            s[6] == '$') {
            return 1;
        }
    }
    return 0;
}

FB_C_LOCAL int fb_pack_valid_path(const fb_u8 *p, fb_u32 n) {
    fb_u32 i;
    fb_u32 seg_start = 0U;
    if (!p || n == 0U || n > FB_PACK_MAX_PATH) {
        return 0;
    }
    if (p[0] == (fb_u8)'/' || p[0] == (fb_u8)'\\') {
        return 0;
    }
    if (!fb_pack_valid_utf8(p, n, 1)) {
        return 0;
    }
    for (i = 0U; i <= n; ++i) {
        if (i < n && (p[i] == (fb_u8)'\\' || p[i] == (fb_u8)':')) {
            return 0;
        }
        if (i == n || p[i] == (fb_u8)'/') {
            fb_u32 seg_len = i - seg_start;
            const fb_u8 *seg = p + seg_start;
            if (seg_len == 0U || seg[seg_len - 1U] == (fb_u8)'.') {
                return 0;
            }
            if (fb_pack_is_edge_ws(seg, seg_len, 0) || fb_pack_is_edge_ws(seg, seg_len, 1)) {
                return 0;
            }
            if (fb_pack_is_reserved_stem(seg, seg_len)) {
                return 0;
            }
            seg_start = i + 1U;
        }
    }
    return 1;
}

FB_C_LOCAL int fb_pack_zero_range(const fb_u8 *p, fb_u32 start, fb_u32 end) {
    fb_u32 i;
    for (i = start; i < end; ++i) {
        if (p[i] != 0U) {
            return 0;
        }
    }
    return 1;
}

FB_C_LOCAL int fb_pack_check_type(
    const fb_u8 *buf,
    fb_u32 *io_at,
    fb_u32 tid,
    fb_u32 stride,
    fb_u32 nf,
    const fb_u32 *fields
) {
    fb_u32 at = *io_at;
    fb_u32 i;
    if (fb_rd_u32(buf + at) != tid || fb_rd_u32(buf + at + 4U) != 1U ||
        fb_rd_u32(buf + at + 8U) != stride || fb_rd_u32(buf + at + 12U) != nf) {
        return 0;
    }
    at += 16U;
    for (i = 0U; i < nf; ++i) {
        fb_u32 fid = fields[i * 5U];
        fb_u32 tag = fields[i * 5U + 1U];
        fb_u32 arity = fields[i * 5U + 2U];
        fb_u32 off = fields[i * 5U + 3U];
        fb_u32 rty = fields[i * 5U + 4U];
        fb_u32 ta = fb_rd_u32(buf + at + 4U);
        if (fb_rd_u32(buf + at) != fid || (ta & 0xFFFFU) != tag || (ta >> 16U) != arity ||
            fb_rd_u32(buf + at + 8U) != off || fb_rd_u32(buf + at + 12U) != rty) {
            return 0;
        }
        at += 16U;
    }
    *io_at = at;
    return 1;
}

/*
 * Validate canonical 4-slot FGS1 pack prefix (header, types, slot table, Slots 1..3).
 * Does NOT require Slot 4 (DocPackData) to be copied into prefix memory.
 * When prefix_len == total_bytes, also validates mandatory 0x00 slack bytes inside Slot 4.
 */
FB_C_LOCAL fb_i32 fb_pack_validate_prefix(
    const fb_u8 *prefix,
    fb_u32 prefix_len,
    fb_u32 total_bytes,
    fb_pack_view_t *out
) {
    static const fb_u32 f_t1[20] = {
        1U, FE_FGS_U32, 1U, 0U, 0U,
        2U, FE_FGS_HANDLE, 1U, 4U, 2U,
        3U, FE_FGS_HANDLE, 1U, 8U, 3U,
        4U, FE_FGS_HANDLE, 1U, 12U, 4U
    };
    static const fb_u32 f_t2[20] = {
        1U, FE_FGS_U32, 1U, 0U, 0U,
        2U, FE_FGS_U32, 1U, 4U, 0U,
        3U, FE_FGS_U32, 1U, 8U, 0U,
        4U, FE_FGS_U32, 1U, 12U, 0U
    };
    static const fb_u32 f_t34[5] = { 1U, FE_FGS_BYTES, 1U, 0U, 0U };

    fb_u32 ns, root_h, at, meta, cur, i;
    fb_u32 slot_h[4], slot_ty[4], slot_cnt[4], slot_off[4];
    fb_u32 root_idx, h_entries, h_paths, h_data, ref_slots;
    fb_u32 ecnt = 0U, eoff = 0U, plen = 0U, poff = 0U, dlen = 0U, doff = 0U;

    if (!prefix || total_bytes < FB_PACK_SLOTS_OFF + 32U ||
        prefix_len > total_bytes || prefix_len < FB_PACK_SLOTS_OFF + 32U) {
        return FE_ERR_INVALID;
    }
    if (fb_rd_u32(prefix) != FB_PACK_MAGIC || fb_rd_u32(prefix + 4U) != FB_PACK_VERSION ||
        fb_rd_u32(prefix + 8U) != FB_PACK_TYPE_COUNT || fb_rd_u32(prefix + 16U) != total_bytes) {
        return FE_ERR_INVALID;
    }
    ns = fb_rd_u32(prefix + 12U);
    root_h = fb_rd_u32(prefix + 20U);
    if (ns < 1U || ns > 4U) {
        return FE_ERR_INVALID;
    }
    at = 24U;
    if (!fb_pack_check_type(prefix, &at, 1U, 16U, 4U, f_t1) ||
        !fb_pack_check_type(prefix, &at, 2U, 16U, 4U, f_t2) ||
        !fb_pack_check_type(prefix, &at, 3U, 1U, 1U, f_t34) ||
        !fb_pack_check_type(prefix, &at, 4U, 1U, 1U, f_t34) ||
        at != FB_PACK_SLOTS_OFF) {
        return FE_ERR_INVALID;
    }
    meta = FB_PACK_SLOTS_OFF + ns * 16U;
    if (meta > prefix_len) {
        return FE_ERR_INVALID;
    }
    cur = meta;
    for (i = 0U; i < ns; ++i) {
        fb_u32 sp = FB_PACK_SLOTS_OFF + i * 16U;
        fb_u32 h = fb_rd_u32(prefix + sp);
        fb_u32 ty = fb_rd_u32(prefix + sp + 4U);
        fb_u32 cnt = fb_rd_u32(prefix + sp + 8U);
        fb_u32 off = fb_rd_u32(prefix + sp + 12U);
        fb_u32 stride = (ty == 1U || ty == 2U) ? 16U : ((ty == 3U || ty == 4U) ? 1U : 0U);
        if (stride == 0U || FE_ALLOC_INDEX(h) != i + 1U || FE_ALLOC_GEN(h) == 0U ||
            cnt == 0U || off != cur || cnt > (total_bytes - cur) / stride) {
            return FE_ERR_INVALID;
        }
        cur += cnt * stride;
        slot_h[i] = h;
        slot_ty[i] = ty;
        slot_cnt[i] = cnt;
        slot_off[i] = off;
    }
    if (cur != total_bytes) {
        return FE_ERR_INVALID;
    }

    root_idx = FE_ALLOC_INDEX(root_h);
    if (root_idx == 0U || root_idx > ns || slot_h[root_idx - 1U] != root_h ||
        slot_ty[root_idx - 1U] != 1U || slot_cnt[root_idx - 1U] != 1U) {
        return FE_ERR_INVALID;
    }
    if (slot_off[root_idx - 1U] + 16U > prefix_len) {
        return FE_ERR_INVALID;
    }
    if (fb_rd_u32(prefix + slot_off[root_idx - 1U]) != 1U) {
        return FE_ERR_INVALID;
    }
    h_entries = fb_rd_u32(prefix + slot_off[root_idx - 1U] + 4U);
    h_paths = fb_rd_u32(prefix + slot_off[root_idx - 1U] + 8U);
    h_data = fb_rd_u32(prefix + slot_off[root_idx - 1U] + 12U);
    ref_slots = 1U + (h_entries != 0U ? 1U : 0U) + (h_paths != 0U ? 1U : 0U) + (h_data != 0U ? 1U : 0U);
    if (ref_slots != ns) {
        return FE_ERR_INVALID;
    }

    doff = total_bytes;
    if (h_entries != 0U) {
        fb_u32 ei = FE_ALLOC_INDEX(h_entries);
        fb_u32 pi = FE_ALLOC_INDEX(h_paths);
        fb_u32 prev_p_off = 0U, prev_p_len = 0U, prev_p_end = 0U, prev_d_end = 0U;
        if (ei == 0U || ei > ns || slot_h[ei - 1U] != h_entries || slot_ty[ei - 1U] != 2U ||
            pi == 0U || pi > ns || slot_h[pi - 1U] != h_paths || slot_ty[pi - 1U] != 3U) {
            return FE_ERR_INVALID;
        }
        ecnt = slot_cnt[ei - 1U];
        eoff = slot_off[ei - 1U];
        plen = slot_cnt[pi - 1U];
        poff = slot_off[pi - 1U];
        if (eoff > prefix_len || ecnt > (prefix_len - eoff) / 16U ||
            poff > prefix_len || plen > prefix_len - poff || ecnt > plen) {
            return FE_ERR_INVALID;
        }
        if (h_data != 0U) {
            fb_u32 di = FE_ALLOC_INDEX(h_data);
            if (di == 0U || di > ns || slot_h[di - 1U] != h_data || slot_ty[di - 1U] != 4U) {
                return FE_ERR_INVALID;
            }
            dlen = slot_cnt[di - 1U];
            doff = slot_off[di - 1U];
            if ((plen & 15U) != 8U || (doff & 15U) != 0U) {
                return FE_ERR_INVALID;
            }
        }
        for (i = 0U; i < ecnt; ++i) {
            fb_u32 row = eoff + i * 16U;
            fb_u32 p_off = fb_rd_u32(prefix + row);
            fb_u32 p_len = fb_rd_u32(prefix + row + 4U);
            fb_u32 d_off = fb_rd_u32(prefix + row + 8U);
            fb_u32 d_len = fb_rd_u32(prefix + row + 12U);
            if (p_off != prev_p_end || p_len == 0U || p_len > plen - p_off) {
                return FE_ERR_INVALID;
            }
            if (!fb_pack_valid_path(prefix + poff + p_off, p_len)) {
                return FE_ERR_INVALID;
            }
            if (i > 0U &&
                fb_pack_cmp_bytes(prefix + poff + prev_p_off, prev_p_len, prefix + poff + p_off, p_len) >= 0) {
                return FE_ERR_INVALID;
            }
            prev_p_off = p_off;
            prev_p_len = p_len;
            prev_p_end = p_off + p_len;
            if (d_len == 0U) {
                if (d_off != 0U) {
                    return FE_ERR_INVALID;
                }
            } else {
                if (h_data == 0U || d_off < prev_d_end || (d_off - prev_d_end) >= FB_PACK_ALIGN ||
                    (d_off & (FB_PACK_ALIGN - 1U)) != 0U || d_off > dlen || d_len > dlen - d_off) {
                    return FE_ERR_INVALID;
                }
                if (prefix_len == total_bytes && !fb_pack_zero_range(prefix, doff + prev_d_end, doff + d_off)) {
                    return FE_ERR_INVALID;
                }
                prev_d_end = d_off + d_len;
            }
        }
        if (h_data != 0U) {
            if (plen - prev_p_end >= FB_PACK_ALIGN ||
                !fb_pack_zero_range(prefix, poff + prev_p_end, poff + plen)) {
                return FE_ERR_INVALID;
            }
            if (prev_d_end == 0U || dlen - prev_d_end >= FB_PACK_ALIGN) {
                return FE_ERR_INVALID;
            }
            if (prefix_len == total_bytes && !fb_pack_zero_range(prefix, doff + prev_d_end, doff + dlen)) {
                return FE_ERR_INVALID;
            }
        } else if (prev_p_end != plen) {
            return FE_ERR_INVALID;
        }
    }

    if (out) {
        out->total_bytes = total_bytes;
        out->slot_count = ns;
        out->entry_count = ecnt;
        out->entries_off = eoff;
        out->paths_off = poff;
        out->paths_len = plen;
        out->data_off = doff;
        out->data_len = dlen;
    }
    return FE_OK;
}

FB_C_LOCAL fb_i32 fb_pack_validate(const fb_u8 *slab, fb_u32 slab_len, fb_pack_view_t *out) {
    return fb_pack_validate_prefix(slab, slab_len, slab_len, out);
}

/* O(log N) binary search over a validated fb_pack_view_t prefix. Returns 1 if found. */
FB_C_LOCAL int fb_pack_find(
    const fb_u8 *prefix,
    const fb_pack_view_t *v,
    const fb_u8 *path,
    fb_u32 path_len,
    fb_u32 *out_slab_off,
    fb_u32 *out_len
) {
    fb_u32 lo = 0U;
    fb_u32 hi;
    if (!prefix || !v || !path || v->entry_count == 0U) {
        return 0;
    }
    hi = v->entry_count;
    while (lo < hi) {
        fb_u32 mid = lo + (hi - lo) / 2U;
        fb_u32 row = v->entries_off + mid * 16U;
        fb_u32 p_off = fb_rd_u32(prefix + row);
        fb_u32 p_len = fb_rd_u32(prefix + row + 4U);
        int cmp = fb_pack_cmp_bytes(prefix + v->paths_off + p_off, p_len, path, path_len);
        if (cmp == 0) {
            fb_u32 d_off = fb_rd_u32(prefix + row + 8U);
            fb_u32 d_len = fb_rd_u32(prefix + row + 12U);
            if (out_slab_off) {
                *out_slab_off = d_len > 0U ? (v->data_off + d_off) : v->data_off;
            }
            if (out_len) {
                *out_len = d_len;
            }
            return 1;
        }
        if (cmp < 0) {
            lo = mid + 1U;
        } else {
            hi = mid;
        }
    }
    return 0;
}

/* Validate canonical 3-type info/meta.fgs1 (<= 4 KiB). */
FB_C_LOCAL fb_i32 fb_pack_validate_meta(const fb_u8 *slab, fb_u32 len) {
    static const fb_u32 f_t1[40] = {
        1U, FE_FGS_U32,    1U,  0U, 0U,
        2U, FE_FGS_U32,    1U,  4U, 0U,
        3U, FE_FGS_U32,    2U,  8U, 0U,
        4U, FE_FGS_BYTES, 32U, 16U, 0U,
        5U, FE_FGS_BYTES, 32U, 48U, 0U,
        6U, FE_FGS_HANDLE, 1U, 80U, 2U,
        7U, FE_FGS_HANDLE, 1U, 84U, 3U,
        8U, FE_FGS_U32,    2U, 88U, 0U
    };
    static const fb_u32 f_t2[20] = {
        1U, FE_FGS_U32, 1U,  0U, 0U,
        2U, FE_FGS_U32, 1U,  4U, 0U,
        3U, FE_FGS_U32, 1U,  8U, 0U,
        4U, FE_FGS_U32, 1U, 12U, 0U
    };
    static const fb_u32 f_t3[5] = { 1U, FE_FGS_BYTES, 1U, 0U, 0U };
    fe_bytes_t b;
    fb_u32 ns, root_h, at, i;
    fb_u32 slot_h[3], slot_ty[3], slot_cnt[3], slot_off[3];
    fb_u32 root_idx, roff, h_props, h_strs;

    if (!slab || len < 24U || len > FB_PACK_META_MAX_BYTES) {
        return FE_ERR_INVALID;
    }
    b.p = slab;
    b.n = len;
    if (fe_marshal_validate(b) != FE_OK) {
        return FE_ERR_INVALID;
    }
    if (fb_rd_u32(slab + 8U) != 3U) {
        return FE_ERR_INVALID;
    }
    ns = fb_rd_u32(slab + 12U);
    root_h = fb_rd_u32(slab + 20U);
    if (ns < 1U || ns > 3U) {
        return FE_ERR_INVALID;
    }
    at = 24U;
    if (at + 16U * (3U + 13U) > len) {
        return FE_ERR_INVALID;
    }
    if (!fb_pack_check_type(slab, &at, 1U, 96U, 8U, f_t1) ||
        !fb_pack_check_type(slab, &at, 2U, 16U, 4U, f_t2) ||
        !fb_pack_check_type(slab, &at, 3U, 1U, 1U, f_t3)) {
        return FE_ERR_INVALID;
    }
    for (i = 0U; i < ns; ++i) {
        fb_u32 sp = at + i * 16U;
        slot_h[i] = fb_rd_u32(slab + sp);
        slot_ty[i] = fb_rd_u32(slab + sp + 4U);
        slot_cnt[i] = fb_rd_u32(slab + sp + 8U);
        slot_off[i] = fb_rd_u32(slab + sp + 12U);
    }
    root_idx = FE_ALLOC_INDEX(root_h);
    if (root_idx == 0U || root_idx > ns || slot_ty[root_idx - 1U] != 1U || slot_cnt[root_idx - 1U] != 1U) {
        return FE_ERR_INVALID;
    }
    roff = slot_off[root_idx - 1U];
    if (fb_rd_u32(slab + roff) != FB_PACK_META_SCHEMA ||
        fb_rd_u32(slab + roff + 88U) != 0U || fb_rd_u32(slab + roff + 92U) != 0U) {
        return FE_ERR_INVALID;
    }
    h_props = fb_rd_u32(slab + roff + 80U);
    h_strs = fb_rd_u32(slab + roff + 84U);
    if (1U + (h_props != 0U ? 1U : 0U) + (h_strs != 0U ? 1U : 0U) != ns) {
        return FE_ERR_INVALID;
    }
    if (h_props != 0U) {
        fb_u32 pi = FE_ALLOC_INDEX(h_props);
        fb_u32 si = FE_ALLOC_INDEX(h_strs);
        fb_u32 pcnt, poff, slen, soff;
        fb_u32 prev_koff = 0U, prev_klen = 0U;
        if (pi == 0U || pi > ns || si == 0U || si > ns ||
            slot_h[pi - 1U] != h_props || slot_ty[pi - 1U] != 2U ||
            slot_h[si - 1U] != h_strs || slot_ty[si - 1U] != 3U) {
            return FE_ERR_INVALID;
        }
        pcnt = slot_cnt[pi - 1U];
        poff = slot_off[pi - 1U];
        slen = slot_cnt[si - 1U];
        soff = slot_off[si - 1U];
        for (i = 0U; i < pcnt; ++i) {
            fb_u32 row = poff + i * 16U;
            fb_u32 koff = fb_rd_u32(slab + row);
            fb_u32 klen = fb_rd_u32(slab + row + 4U);
            fb_u32 voff = fb_rd_u32(slab + row + 8U);
            fb_u32 vlen = fb_rd_u32(slab + row + 12U);
            if (klen == 0U || koff > slen || klen > slen - koff || voff > slen || vlen > slen - voff) {
                return FE_ERR_INVALID;
            }
            if (!fb_pack_valid_utf8(slab + soff + koff, klen, 1) ||
                !fb_pack_valid_utf8(slab + soff + voff, vlen, 1)) {
                return FE_ERR_INVALID;
            }
            if (i > 0U &&
                fb_pack_cmp_bytes(slab + soff + prev_koff, prev_klen, slab + soff + koff, klen) >= 0) {
                return FE_ERR_INVALID;
            }
            prev_koff = koff;
            prev_klen = klen;
        }
    }
    return FE_OK;
}

/* Lookup property key inside a validated info/meta.fgs1 slab. Returns 1 if found. */
FB_C_LOCAL int fb_pack_meta_get(
    const fb_u8 *slab,
    fb_u32 len,
    const fb_u8 *key,
    fb_u32 key_len,
    const fb_u8 **out_val,
    fb_u32 *out_val_len
) {
    fb_u32 ns, slots_off, root_h, roff, h_props, h_strs;
    fb_u32 pi, si, pcnt, poff, soff, lo, hi;
    if (fb_pack_validate_meta(slab, len) != FE_OK || !key || key_len == 0U) {
        return 0;
    }
    ns = fb_rd_u32(slab + 12U);
    root_h = fb_rd_u32(slab + 20U);
    slots_off = 24U + 16U * 16U;
    roff = fb_rd_u32(slab + slots_off + (FE_ALLOC_INDEX(root_h) - 1U) * 16U + 12U);
    h_props = fb_rd_u32(slab + roff + 80U);
    h_strs = fb_rd_u32(slab + roff + 84U);
    if (h_props == 0U || h_strs == 0U) {
        return 0;
    }
    pi = FE_ALLOC_INDEX(h_props) - 1U;
    si = FE_ALLOC_INDEX(h_strs) - 1U;
    if (pi >= ns || si >= ns) {
        return 0;
    }
    pcnt = fb_rd_u32(slab + slots_off + pi * 16U + 8U);
    poff = fb_rd_u32(slab + slots_off + pi * 16U + 12U);
    soff = fb_rd_u32(slab + slots_off + si * 16U + 12U);
    lo = 0U;
    hi = pcnt;
    while (lo < hi) {
        fb_u32 mid = lo + (hi - lo) / 2U;
        fb_u32 row = poff + mid * 16U;
        fb_u32 koff = fb_rd_u32(slab + row);
        fb_u32 klen = fb_rd_u32(slab + row + 4U);
        int cmp = fb_pack_cmp_bytes(slab + soff + koff, klen, key, key_len);
        if (cmp == 0) {
            fb_u32 voff = fb_rd_u32(slab + row + 8U);
            fb_u32 vlen = fb_rd_u32(slab + row + 12U);
            if (out_val) {
                *out_val = slab + soff + voff;
            }
            if (out_val_len) {
                *out_val_len = vlen;
            }
            return 1;
        }
        if (cmp < 0) {
            lo = mid + 1U;
        } else {
            hi = mid;
        }
    }
    return 0;
}

/* Validate canonical 4-type info/defs.fgs1 provenance/trap table. */
FB_C_LOCAL fb_i32 fb_pack_validate_defs(const fb_u8 *slab, fb_u32 len) {
    static const fb_u32 f_t1[20] = {
        1U, FE_FGS_U32,    1U,  0U, 0U,
        2U, FE_FGS_HANDLE, 1U,  4U, 2U,
        3U, FE_FGS_HANDLE, 1U,  8U, 3U,
        4U, FE_FGS_HANDLE, 1U, 12U, 4U
    };
    static const fb_u32 f_t2[45] = {
        1U, FE_FGS_BYTES, 32U,  0U, 0U,
        2U, FE_FGS_U32,    1U, 32U, 0U,
        3U, FE_FGS_U32,    1U, 36U, 0U,
        4U, FE_FGS_U32,    1U, 40U, 0U,
        5U, FE_FGS_U32,    1U, 44U, 0U,
        6U, FE_FGS_U32,    1U, 48U, 0U,
        7U, FE_FGS_U32,    1U, 52U, 0U,
        8U, FE_FGS_U32,    1U, 56U, 0U,
        9U, FE_FGS_U32,    1U, 60U, 0U
    };
    static const fb_u32 f_t3[20] = {
        1U, FE_FGS_U32, 1U,  0U, 0U,
        2U, FE_FGS_U32, 1U,  4U, 0U,
        3U, FE_FGS_U32, 1U,  8U, 0U,
        4U, FE_FGS_U32, 1U, 12U, 0U
    };
    static const fb_u32 f_t4[5] = { 1U, FE_FGS_BYTES, 1U, 0U, 0U };
    fe_bytes_t b;
    fb_u32 ns, root_h, at, i;
    fb_u32 slot_h[4], slot_ty[4], slot_cnt[4], slot_off[4];
    fb_u32 root_idx, roff, h_defs, h_traps, h_strs;
    fb_u32 dcnt = 0U, doff = 0U, slen = 0U, soff = 0U;

    if (!slab || len < 24U || len > FE_FGS_MAX) {
        return FE_ERR_INVALID;
    }
    b.p = slab;
    b.n = len;
    if (fe_marshal_validate(b) != FE_OK) {
        return FE_ERR_INVALID;
    }
    if (fb_rd_u32(slab + 8U) != 4U) {
        return FE_ERR_INVALID;
    }
    ns = fb_rd_u32(slab + 12U);
    root_h = fb_rd_u32(slab + 20U);
    if (ns < 1U || ns > 4U) {
        return FE_ERR_INVALID;
    }
    at = 24U;
    if (at + 16U * (4U + 18U) > len) {
        return FE_ERR_INVALID;
    }
    if (!fb_pack_check_type(slab, &at, 1U, 16U, 4U, f_t1) ||
        !fb_pack_check_type(slab, &at, 2U, 64U, 9U, f_t2) ||
        !fb_pack_check_type(slab, &at, 3U, 16U, 4U, f_t3) ||
        !fb_pack_check_type(slab, &at, 4U, 1U, 1U, f_t4)) {
        return FE_ERR_INVALID;
    }
    for (i = 0U; i < ns; ++i) {
        fb_u32 sp = at + i * 16U;
        slot_h[i] = fb_rd_u32(slab + sp);
        slot_ty[i] = fb_rd_u32(slab + sp + 4U);
        slot_cnt[i] = fb_rd_u32(slab + sp + 8U);
        slot_off[i] = fb_rd_u32(slab + sp + 12U);
    }
    root_idx = FE_ALLOC_INDEX(root_h);
    if (root_idx == 0U || root_idx > ns || slot_ty[root_idx - 1U] != 1U || slot_cnt[root_idx - 1U] != 1U) {
        return FE_ERR_INVALID;
    }
    roff = slot_off[root_idx - 1U];
    if (fb_rd_u32(slab + roff) != FB_PACK_DEFS_SCHEMA) {
        return FE_ERR_INVALID;
    }
    h_defs = fb_rd_u32(slab + roff + 4U);
    h_traps = fb_rd_u32(slab + roff + 8U);
    h_strs = fb_rd_u32(slab + roff + 12U);
    if (1U + (h_defs != 0U ? 1U : 0U) + (h_traps != 0U ? 1U : 0U) + (h_strs != 0U ? 1U : 0U) != ns) {
        return FE_ERR_INVALID;
    }
    if (h_strs != 0U) {
        fb_u32 si = FE_ALLOC_INDEX(h_strs);
        if (si == 0U || si > ns || slot_h[si - 1U] != h_strs || slot_ty[si - 1U] != 4U) {
            return FE_ERR_INVALID;
        }
        slen = slot_cnt[si - 1U];
        soff = slot_off[si - 1U];
    }
    if (h_defs != 0U) {
        fb_u32 di = FE_ALLOC_INDEX(h_defs);
        if (di == 0U || di > ns || slot_h[di - 1U] != h_defs || slot_ty[di - 1U] != 2U) {
            return FE_ERR_INVALID;
        }
        dcnt = slot_cnt[di - 1U];
        doff = slot_off[di - 1U];
        for (i = 0U; i < dcnt; ++i) {
            fb_u32 row = doff + i * 64U;
            fb_u32 kind = fb_rd_u32(slab + row + 32U);
            fb_u32 noff = fb_rd_u32(slab + row + 40U);
            fb_u32 nlen = fb_rd_u32(slab + row + 44U);
            fb_u32 doc_off = fb_rd_u32(slab + row + 48U);
            fb_u32 doc_len = fb_rd_u32(slab + row + 52U);
            fb_u32 flags = fb_rd_u32(slab + row + 60U);
            if (kind == 0U || kind > FB_PACK_DEF_KIND_MAX || flags != 0U ||
                nlen == 0U || noff > slen || nlen > slen - noff ||
                !fb_pack_valid_utf8(slab + soff + noff, nlen, 1)) {
                return FE_ERR_INVALID;
            }
            if (doc_len > 0U) {
                if (doc_off > slen || doc_len > slen - doc_off ||
                    !fb_pack_valid_path(slab + soff + doc_off, doc_len)) {
                    return FE_ERR_INVALID;
                }
            } else if (doc_off != 0U) {
                return FE_ERR_INVALID;
            }
            if (i > 0U &&
                fb_pack_cmp_bytes(slab + doff + (i - 1U) * 64U, 32U, slab + row, 32U) >= 0) {
                return FE_ERR_INVALID;
            }
        }
    }
    if (h_traps != 0U) {
        fb_u32 ti = FE_ALLOC_INDEX(h_traps);
        fb_u32 tcnt, toff;
        fb_u32 prev_fn = 0U, prev_pc = 0U;
        if (h_defs == 0U || ti == 0U || ti > ns || slot_h[ti - 1U] != h_traps || slot_ty[ti - 1U] != 3U) {
            return FE_ERR_INVALID;
        }
        tcnt = slot_cnt[ti - 1U];
        toff = slot_off[ti - 1U];
        for (i = 0U; i < tcnt; ++i) {
            fb_u32 row = toff + i * 16U;
            fb_u32 fn = fb_rd_u32(slab + row);
            fb_u32 pc = fb_rd_u32(slab + row + 4U);
            fb_u32 drow = fb_rd_u32(slab + row + 8U);
            if (drow >= dcnt) {
                return FE_ERR_INVALID;
            }
            if (i > 0U && (fn < prev_fn || (fn == prev_fn && pc <= prev_pc))) {
                return FE_ERR_INVALID;
            }
            prev_fn = fn;
            prev_pc = pc;
        }
    }
    return FE_OK;
}

#endif
