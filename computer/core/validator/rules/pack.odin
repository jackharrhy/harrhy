package rules

fb_pack_cmp_bytes :: proc "contextless"(a: [^]u8, alen: u32, b: [^]u8, blen: u32) -> i32 {
    n: u32 = (alen if (alen < blen) else blen)
    i: u32
    for i = 0; i < n; i += 1 {
        if (i32(a[i]) != i32(b[i])) {
            return (-(1) if (i32(a[i]) < i32(b[i])) else 1)
        }
    }
    if alen == blen {
        return 0
    }
    return (-(1) if (alen < blen) else 1)
}

fb_pack_valid_utf8 :: proc "contextless"(p: [^]u8, n: u32, forbid_controls: i32) -> i32 {
    i: u32 = 0
    for (i < n) {
        b0: u8 = p[i]
        if (u32(b0) < 128) {
            if (forbid_controls != 0 && ((u32(b0) < 32) || (u32(b0) == 127))) {
                return 0
            }
            i += 1
        } else if ((u32(b0) >= 194) && (u32(b0) <= 223)) {
            b1: u8
            if ((n - i) < 2) {
                return 0
            }
            b1 = p[(i + 1)]
            if ((u32(b1) & 192) != 128) {
                return 0
            }
            if ((forbid_controls != 0 && (u32(b0) == 194)) && (u32(b1) <= 159)) {
                return 0
            }
            i += 2
        } else if ((u32(b0) >= 224) && (u32(b0) <= 239)) {
            b1: u8
            b2: u8
            if ((n - i) < 3) {
                return 0
            }
            b1 = p[(i + 1)]
            b2 = p[(i + 2)]
            if (((u32(b1) & 192) != 128) || ((u32(b2) & 192) != 128)) {
                return 0
            }
            if (((u32(b0) == 224) && (u32(b1) < 160)) || ((u32(b0) == 237) && (u32(b1) >= 160))) {
                return 0
            }
            i += 3
        } else if ((u32(b0) >= 240) && (u32(b0) <= 244)) {
            b1: u8
            b2: u8
            b3: u8
            if ((n - i) < 4) {
                return 0
            }
            b1 = p[(i + 1)]
            b2 = p[(i + 2)]
            b3 = p[(i + 3)]
            if ((((u32(b1) & 192) != 128) || ((u32(b2) & 192) != 128)) || ((u32(b3) & 192) != 128)) {
                return 0
            }
            if (((u32(b0) == 240) && (u32(b1) < 144)) || ((u32(b0) == 244) && (u32(b1) >= 144))) {
                return 0
            }
            i += 4
        } else {
            return 0
        }
    }
    return 1
}

fb_pack_ascii_upper :: proc "contextless"(c: u8) -> u8 {
    return u8((i32(u8((u32(c) - 32))) if ((i32(c) >= i32(97)) && (i32(c) <= i32(122))) else i32(c)))
}

fb_pack_is_edge_ws :: proc "contextless"(p: [^]u8, n: u32, trailing: i32) -> i32 {
    if n == 0 {
        return 0
    }
    if trailing == 0 {
        b0: u8 = p[0]
        if ((u32(b0) == 32) || ((u32(b0) >= 9) && (u32(b0) <= 13))) {
            return 1
        }
        if (((n >= 2) && (u32(b0) == 194)) && (u32(p[1]) == 160)) {
            return 1
        }
        if (((((n >= 3) && (u32(b0) == 226)) && (u32(p[1]) == 128)) && (u32(p[2]) >= 128)) && (u32(p[2]) <= 138)) {
            return 1
        }
        if ((((n >= 3) && (u32(b0) == 227)) && (u32(p[1]) == 128)) && (u32(p[2]) == 128)) {
            return 1
        }
    } else {
        last: u8 = p[(n - 1)]
        if ((u32(last) == 32) || ((u32(last) >= 9) && (u32(last) <= 13))) {
            return 1
        }
        if (((n >= 2) && (u32(p[(n - 2)]) == 194)) && (u32(last) == 160)) {
            return 1
        }
        if (((((n >= 3) && (u32(p[(n - 3)]) == 226)) && (u32(p[(n - 2)]) == 128)) && (u32(last) >= 128)) && (u32(last) <= 138)) {
            return 1
        }
        if ((((n >= 3) && (u32(p[(n - 3)]) == 227)) && (u32(p[(n - 2)]) == 128)) && (u32(last) == 128)) {
            return 1
        }
    }
    return 0
}

fb_pack_is_reserved_stem :: proc "contextless"(seg: [^]u8, seg_len: u32) -> i32 {
    stem_len: u32 = 0
    s: [8]u8
    i: u32
    for ((stem_len < seg_len) && (i32(seg[stem_len]) != i32(46))) {
        stem_len += 1
    }
    if ((stem_len < 3) || (stem_len > 7)) {
        return 0
    }
    for i = 0; i < stem_len; i += 1 {
        s[i] = fb_pack_ascii_upper(seg[i])
    }
    if stem_len == 3 {
        if ((((((i32(s[0]) == 67) && (i32(s[1]) == 79)) && (i32(s[2]) == 78)) || (((i32(s[0]) == 80) && (i32(s[1]) == 82)) && (i32(s[2]) == 78))) || (((i32(s[0]) == 65) && (i32(s[1]) == 85)) && (i32(s[2]) == 88))) || (((i32(s[0]) == 78) && (i32(s[1]) == 85)) && (i32(s[2]) == 76))) {
            return 1
        }
    } else if stem_len == 4 {
        if ((i32(s[3]) >= i32(48)) && (i32(s[3]) <= i32(57))) {
            if ((((i32(s[0]) == 67) && (i32(s[1]) == 79)) && (i32(s[2]) == 77)) || (((i32(s[0]) == 76) && (i32(s[1]) == 80)) && (i32(s[2]) == 84))) {
                return 1
            }
        }
    } else if stem_len == 6 {
        if ((((((i32(s[0]) == 67) && (i32(s[1]) == 79)) && (i32(s[2]) == 78)) && (i32(s[3]) == 73)) && (i32(s[4]) == 78)) && (i32(s[5]) == 36)) {
            return 1
        }
    } else if stem_len == 7 {
        if (((((((i32(s[0]) == 67) && (i32(s[1]) == 79)) && (i32(s[2]) == 78)) && (i32(s[3]) == 79)) && (i32(s[4]) == 85)) && (i32(s[5]) == 84)) && (i32(s[6]) == 36)) {
            return 1
        }
    }
    return 0
}

fb_pack_valid_path :: proc "contextless"(p: [^]u8, n: u32) -> i32 {
    i: u32
    seg_start: u32 = 0
    if (((p == nil) || (n == 0)) || (n > 256)) {
        return 0
    }
    if ((i32(p[0]) == i32(47)) || (i32(p[0]) == i32(92))) {
        return 0
    }
    if !(fb_pack_valid_utf8(p, n, 1) != 0) {
        return 0
    }
    for i = 0; (i <= n); i += 1 {
        if ((i < n) && ((i32(p[i]) == i32(92)) || (i32(p[i]) == i32(58)))) {
            return 0
        }
        if ((i == n) || (i32(p[i]) == i32(47))) {
            seg_len: u32 = (i - seg_start)
            seg: [^]u8 = p[seg_start:]
            if ((seg_len == 0) || (i32(seg[(seg_len - 1)]) == i32(46))) {
                return 0
            }
            if (fb_pack_is_edge_ws(seg, seg_len, 0) != 0 || fb_pack_is_edge_ws(seg, seg_len, 1) != 0) {
                return 0
            }
            if fb_pack_is_reserved_stem(seg, seg_len) != 0 {
                return 0
            }
            seg_start = (i + 1)
        }
    }
    return 1
}

fb_pack_zero_range :: proc "contextless"(p: [^]u8, start: u32, end: u32) -> i32 {
    i: u32
    for i = start; (i < end); i += 1 {
        if (u32(p[i]) != 0) {
            return 0
        }
    }
    return 1
}

fb_pack_check_type :: proc "contextless"(buf: [^]u8, io_at: [^]u32, tid: u32, stride: u32, nf: u32, fields: [^]u32) -> i32 {
    at: u32 = io_at[0]
    i: u32
    if ((((fb_rd_u32(buf[at:]) != tid) || (fb_rd_u32(rawptr_offset(buf[at:], int(4))) != 1)) || (fb_rd_u32(rawptr_offset(buf[at:], int(8))) != stride)) || (fb_rd_u32(rawptr_offset(buf[at:], int(12))) != nf)) {
        return 0
    }
    at += 16
    for i = 0; i < nf; i += 1 {
        fid: u32 = fields[(i * 5)]
        tag: u32 = fields[((i * 5) + 1)]
        arity: u32 = fields[((i * 5) + 2)]
        off: u32 = fields[((i * 5) + 3)]
        rty: u32 = fields[((i * 5) + 4)]
        ta: u32 = fb_rd_u32(rawptr_offset(buf[at:], int(4)))
        if (((((fb_rd_u32(buf[at:]) != fid) || ((ta & 65535) != tag)) || ((ta >> 16) != arity)) || (fb_rd_u32(rawptr_offset(buf[at:], int(8))) != off)) || (fb_rd_u32(rawptr_offset(buf[at:], int(12))) != rty)) {
            return 0
        }
        at += 16
    }
    io_at[0] = at
    return 1
}

fb_pack_validate_prefix :: proc "contextless"(prefix: [^]u8, prefix_len: u32, total_bytes: u32, out: [^]fb_pack_view_t) -> i32 {
    f_t1: [20]u32 = [20]u32{1, 2, 1, 0, 0, 2, 5, 1, 4, 2, 3, 5, 1, 8, 3, 4, 5, 1, 12, 4}
    f_t2: [20]u32 = [20]u32{1, 2, 1, 0, 0, 2, 2, 1, 4, 0, 3, 2, 1, 8, 0, 4, 2, 1, 12, 0}
    f_t34: [5]u32 = [5]u32{1, 1, 1, 0, 0}
    ns: u32
    root_h: u32
    at: u32
    meta: u32
    cur: u32
    i: u32
    slot_h: [4]u32
    slot_ty: [4]u32
    slot_cnt: [4]u32
    slot_off: [4]u32
    root_idx: u32
    h_entries: u32
    h_paths: u32
    h_data: u32
    ref_slots: u32
    ecnt: u32 = 0
    eoff: u32 = 0
    plen: u32 = 0
    poff: u32 = 0
    dlen: u32 = 0
    doff: u32 = 0
    if ((((prefix == nil) || (total_bytes < (248 + 32))) || (prefix_len > total_bytes)) || (prefix_len < (248 + 32))) {
        return -(1)
    }
    if ((((fb_rd_u32(prefix) != 827541318) || (fb_rd_u32(prefix[4:]) != 1)) || (fb_rd_u32(prefix[8:]) != 4)) || (fb_rd_u32(prefix[16:]) != total_bytes)) {
        return -(1)
    }
    ns = fb_rd_u32(prefix[12:])
    root_h = fb_rd_u32(prefix[20:])
    if ((ns < 1) || (ns > 4)) {
        return -(1)
    }
    at = 24
    if ((((!(fb_pack_check_type(prefix, cast([^]u32)(&at), 1, 16, 4, raw_data(f_t1[:])) != 0) || !(fb_pack_check_type(prefix, cast([^]u32)(&at), 2, 16, 4, raw_data(f_t2[:])) != 0)) || !(fb_pack_check_type(prefix, cast([^]u32)(&at), 3, 1, 1, raw_data(f_t34[:])) != 0)) || !(fb_pack_check_type(prefix, cast([^]u32)(&at), 4, 1, 1, raw_data(f_t34[:])) != 0)) || (at != 248)) {
        return -(1)
    }
    meta = (248 + (ns * 16))
    if meta > prefix_len {
        return -(1)
    }
    cur = meta
    for i = 0; i < ns; i += 1 {
        sp: u32 = (248 + (i * 16))
        h: u32 = fb_rd_u32(prefix[sp:])
        ty: u32 = fb_rd_u32(rawptr_offset(prefix[sp:], int(4)))
        cnt: u32 = fb_rd_u32(rawptr_offset(prefix[sp:], int(8)))
        off: u32 = fb_rd_u32(rawptr_offset(prefix[sp:], int(12)))
        stride: u32 = (16 if ((ty == 1) || (ty == 2)) else (1 if ((ty == 3) || (ty == 4)) else 0))
        if ((((((stride == 0) || ((h & 65535) != (i + 1))) || (((h >> 16) & 65535) == 0)) || (cnt == 0)) || (off != cur)) || (cnt > ((total_bytes - cur) / stride))) {
            return -(1)
        }
        cur += (cnt * stride)
        slot_h[i] = h
        slot_ty[i] = ty
        slot_cnt[i] = cnt
        slot_off[i] = off
    }
    if cur != total_bytes {
        return -(1)
    }
    root_idx = (root_h & 65535)
    if (((((root_idx == 0) || (root_idx > ns)) || (slot_h[(root_idx - 1)] != root_h)) || (slot_ty[(root_idx - 1)] != 1)) || (slot_cnt[(root_idx - 1)] != 1)) {
        return -(1)
    }
    if ((slot_off[(root_idx - 1)] + 16) > prefix_len) {
        return -(1)
    }
    if (fb_rd_u32(rawptr_offset(prefix, int(slot_off[(root_idx - 1)]))) != 1) {
        return -(1)
    }
    h_entries = fb_rd_u32(rawptr_offset(rawptr_offset(prefix, int(slot_off[(root_idx - 1)])), int(4)))
    h_paths = fb_rd_u32(rawptr_offset(rawptr_offset(prefix, int(slot_off[(root_idx - 1)])), int(8)))
    h_data = fb_rd_u32(rawptr_offset(rawptr_offset(prefix, int(slot_off[(root_idx - 1)])), int(12)))
    ref_slots = (((1 + (1 if (h_entries != 0) else 0)) + (1 if (h_paths != 0) else 0)) + (1 if (h_data != 0) else 0))
    if ref_slots != ns {
        return -(1)
    }
    doff = total_bytes
    if h_entries != 0 {
        ei: u32 = (h_entries & 65535)
        pi: u32 = (h_paths & 65535)
        prev_p_off: u32 = 0
        prev_p_len: u32 = 0
        prev_p_end: u32 = 0
        prev_d_end: u32 = 0
        if ((((((((ei == 0) || (ei > ns)) || (slot_h[(ei - 1)] != h_entries)) || (slot_ty[(ei - 1)] != 2)) || (pi == 0)) || (pi > ns)) || (slot_h[(pi - 1)] != h_paths)) || (slot_ty[(pi - 1)] != 3)) {
            return -(1)
        }
        ecnt = slot_cnt[(ei - 1)]
        eoff = slot_off[(ei - 1)]
        plen = slot_cnt[(pi - 1)]
        poff = slot_off[(pi - 1)]
        if (((((eoff > prefix_len) || (ecnt > ((prefix_len - eoff) / 16))) || (poff > prefix_len)) || (plen > (prefix_len - poff))) || (ecnt > plen)) {
            return -(1)
        }
        if h_data != 0 {
            di: u32 = (h_data & 65535)
            if ((((di == 0) || (di > ns)) || (slot_h[(di - 1)] != h_data)) || (slot_ty[(di - 1)] != 4)) {
                return -(1)
            }
            dlen = slot_cnt[(di - 1)]
            doff = slot_off[(di - 1)]
            if (((plen & 15) != 8) || ((doff & 15) != 0)) {
                return -(1)
            }
        }
        for i = 0; i < ecnt; i += 1 {
            row: u32 = (eoff + (i * 16))
            p_off: u32 = fb_rd_u32(prefix[row:])
            p_len: u32 = fb_rd_u32(rawptr_offset(prefix[row:], int(4)))
            d_off: u32 = fb_rd_u32(rawptr_offset(prefix[row:], int(8)))
            d_len: u32 = fb_rd_u32(rawptr_offset(prefix[row:], int(12)))
            if (((p_off != prev_p_end) || (p_len == 0)) || (p_len > (plen - p_off))) {
                return -(1)
            }
            if !(fb_pack_valid_path(rawptr_offset(prefix[poff:], int(p_off)), p_len) != 0) {
                return -(1)
            }
            if ((i > 0) && (fb_pack_cmp_bytes(rawptr_offset(prefix[poff:], int(prev_p_off)), prev_p_len, rawptr_offset(prefix[poff:], int(p_off)), p_len) >= 0)) {
                return -(1)
            }
            prev_p_off = p_off
            prev_p_len = p_len
            prev_p_end = (p_off + p_len)
            if d_len == 0 {
                if d_off != 0 {
                    return -(1)
                }
            } else {
                if ((((((h_data == 0) || (d_off < prev_d_end)) || ((d_off - prev_d_end) >= 16)) || ((d_off & (16 - 1)) != 0)) || (d_off > dlen)) || (d_len > (dlen - d_off))) {
                    return -(1)
                }
                if ((prefix_len == total_bytes) && !(fb_pack_zero_range(prefix, (doff + prev_d_end), (doff + d_off)) != 0)) {
                    return -(1)
                }
                prev_d_end = (d_off + d_len)
            }
        }
        if h_data != 0 {
            if (((plen - prev_p_end) >= 16) || !(fb_pack_zero_range(prefix, (poff + prev_p_end), (poff + plen)) != 0)) {
                return -(1)
            }
            if ((prev_d_end == 0) || ((dlen - prev_d_end) >= 16)) {
                return -(1)
            }
            if ((prefix_len == total_bytes) && !(fb_pack_zero_range(prefix, (doff + prev_d_end), (doff + dlen)) != 0)) {
                return -(1)
            }
        } else if prev_p_end != plen {
            return -(1)
        }
    }
    if out != nil {
        out[0].total_bytes = total_bytes
        out[0].slot_count = ns
        out[0].entry_count = ecnt
        out[0].entries_off = eoff
        out[0].paths_off = poff
        out[0].paths_len = plen
        out[0].data_off = doff
        out[0].data_len = dlen
    }
    return 0
}

fb_pack_validate :: proc "contextless"(slab: [^]u8, slab_len: u32, out: [^]fb_pack_view_t) -> i32 {
    return fb_pack_validate_prefix(slab, slab_len, slab_len, out)
}

fb_pack_validate_meta :: proc "contextless"(slab: [^]u8, len: u32) -> i32 {
    f_t1: [40]u32 = [40]u32{1, 2, 1, 0, 0, 2, 2, 1, 4, 0, 3, 2, 2, 8, 0, 4, 1, 32, 16, 0, 5, 1, 32, 48, 0, 6, 5, 1, 80, 2, 7, 5, 1, 84, 3, 8, 2, 2, 88, 0}
    f_t2: [20]u32 = [20]u32{1, 2, 1, 0, 0, 2, 2, 1, 4, 0, 3, 2, 1, 8, 0, 4, 2, 1, 12, 0}
    f_t3: [5]u32 = [5]u32{1, 1, 1, 0, 0}
    b: fe_bytes_t
    ns: u32
    root_h: u32
    at: u32
    i: u32
    slot_h: [3]u32
    slot_ty: [3]u32
    slot_cnt: [3]u32
    slot_off: [3]u32
    root_idx: u32
    roff: u32
    h_props: u32
    h_strs: u32
    if (((slab == nil) || (len < 24)) || (len > 4096)) {
        return -(1)
    }
    b.p = slab
    b.n = len
    if (fe_marshal_validate(b) != 0) {
        return -(1)
    }
    if (fb_rd_u32(slab[8:]) != 3) {
        return -(1)
    }
    ns = fb_rd_u32(slab[12:])
    root_h = fb_rd_u32(slab[20:])
    if ((ns < 1) || (ns > 3)) {
        return -(1)
    }
    at = 24
    if ((at + (16 * (3 + 13))) > len) {
        return -(1)
    }
    if ((!(fb_pack_check_type(slab, cast([^]u32)(&at), 1, 96, 8, raw_data(f_t1[:])) != 0) || !(fb_pack_check_type(slab, cast([^]u32)(&at), 2, 16, 4, raw_data(f_t2[:])) != 0)) || !(fb_pack_check_type(slab, cast([^]u32)(&at), 3, 1, 1, raw_data(f_t3[:])) != 0)) {
        return -(1)
    }
    for i = 0; i < ns; i += 1 {
        sp: u32 = (at + (i * 16))
        slot_h[i] = fb_rd_u32(slab[sp:])
        slot_ty[i] = fb_rd_u32(rawptr_offset(slab[sp:], int(4)))
        slot_cnt[i] = fb_rd_u32(rawptr_offset(slab[sp:], int(8)))
        slot_off[i] = fb_rd_u32(rawptr_offset(slab[sp:], int(12)))
    }
    root_idx = (root_h & 65535)
    if ((((root_idx == 0) || (root_idx > ns)) || (slot_ty[(root_idx - 1)] != 1)) || (slot_cnt[(root_idx - 1)] != 1)) {
        return -(1)
    }
    roff = slot_off[(root_idx - 1)]
    if (((fb_rd_u32(slab[roff:]) != 1) || (fb_rd_u32(rawptr_offset(slab[roff:], int(88))) != 0)) || (fb_rd_u32(rawptr_offset(slab[roff:], int(92))) != 0)) {
        return -(1)
    }
    h_props = fb_rd_u32(rawptr_offset(slab[roff:], int(80)))
    h_strs = fb_rd_u32(rawptr_offset(slab[roff:], int(84)))
    if (((1 + (1 if (h_props != 0) else 0)) + (1 if (h_strs != 0) else 0)) != ns) {
        return -(1)
    }
    if h_props != 0 {
        pi: u32 = (h_props & 65535)
        si: u32 = (h_strs & 65535)
        pcnt: u32
        poff: u32
        slen: u32
        soff: u32
        prev_koff: u32 = 0
        prev_klen: u32 = 0
        if ((((((((pi == 0) || (pi > ns)) || (si == 0)) || (si > ns)) || (slot_h[(pi - 1)] != h_props)) || (slot_ty[(pi - 1)] != 2)) || (slot_h[(si - 1)] != h_strs)) || (slot_ty[(si - 1)] != 3)) {
            return -(1)
        }
        pcnt = slot_cnt[(pi - 1)]
        poff = slot_off[(pi - 1)]
        slen = slot_cnt[(si - 1)]
        soff = slot_off[(si - 1)]
        for i = 0; i < pcnt; i += 1 {
            row: u32 = (poff + (i * 16))
            koff: u32 = fb_rd_u32(slab[row:])
            klen: u32 = fb_rd_u32(rawptr_offset(slab[row:], int(4)))
            voff: u32 = fb_rd_u32(rawptr_offset(slab[row:], int(8)))
            vlen: u32 = fb_rd_u32(rawptr_offset(slab[row:], int(12)))
            if (((((klen == 0) || (koff > slen)) || (klen > (slen - koff))) || (voff > slen)) || (vlen > (slen - voff))) {
                return -(1)
            }
            if (!(fb_pack_valid_utf8(rawptr_offset(slab[soff:], int(koff)), klen, 1) != 0) || !(fb_pack_valid_utf8(rawptr_offset(slab[soff:], int(voff)), vlen, 1) != 0)) {
                return -(1)
            }
            if ((i > 0) && (fb_pack_cmp_bytes(rawptr_offset(slab[soff:], int(prev_koff)), prev_klen, rawptr_offset(slab[soff:], int(koff)), klen) >= 0)) {
                return -(1)
            }
            prev_koff = koff
            prev_klen = klen
        }
    }
    return 0
}

fb_pack_validate_defs :: proc "contextless"(slab: [^]u8, len: u32) -> i32 {
    f_t1: [20]u32 = [20]u32{1, 2, 1, 0, 0, 2, 5, 1, 4, 2, 3, 5, 1, 8, 3, 4, 5, 1, 12, 4}
    f_t2: [45]u32 = [45]u32{1, 1, 32, 0, 0, 2, 2, 1, 32, 0, 3, 2, 1, 36, 0, 4, 2, 1, 40, 0, 5, 2, 1, 44, 0, 6, 2, 1, 48, 0, 7, 2, 1, 52, 0, 8, 2, 1, 56, 0, 9, 2, 1, 60, 0}
    f_t3: [20]u32 = [20]u32{1, 2, 1, 0, 0, 2, 2, 1, 4, 0, 3, 2, 1, 8, 0, 4, 2, 1, 12, 0}
    f_t4: [5]u32 = [5]u32{1, 1, 1, 0, 0}
    b: fe_bytes_t
    ns: u32
    root_h: u32
    at: u32
    i: u32
    slot_h: [4]u32
    slot_ty: [4]u32
    slot_cnt: [4]u32
    slot_off: [4]u32
    root_idx: u32
    roff: u32
    h_defs: u32
    h_traps: u32
    h_strs: u32
    dcnt: u32 = 0
    doff: u32 = 0
    slen: u32 = 0
    soff: u32 = 0
    if (((slab == nil) || (len < 24)) || (len > 33554432)) {
        return -(1)
    }
    b.p = slab
    b.n = len
    if (fe_marshal_validate(b) != 0) {
        return -(1)
    }
    if (fb_rd_u32(slab[8:]) != 4) {
        return -(1)
    }
    ns = fb_rd_u32(slab[12:])
    root_h = fb_rd_u32(slab[20:])
    if ((ns < 1) || (ns > 4)) {
        return -(1)
    }
    at = 24
    if ((at + (16 * (4 + 18))) > len) {
        return -(1)
    }
    if (((!(fb_pack_check_type(slab, cast([^]u32)(&at), 1, 16, 4, raw_data(f_t1[:])) != 0) || !(fb_pack_check_type(slab, cast([^]u32)(&at), 2, 64, 9, raw_data(f_t2[:])) != 0)) || !(fb_pack_check_type(slab, cast([^]u32)(&at), 3, 16, 4, raw_data(f_t3[:])) != 0)) || !(fb_pack_check_type(slab, cast([^]u32)(&at), 4, 1, 1, raw_data(f_t4[:])) != 0)) {
        return -(1)
    }
    for i = 0; i < ns; i += 1 {
        sp: u32 = (at + (i * 16))
        slot_h[i] = fb_rd_u32(slab[sp:])
        slot_ty[i] = fb_rd_u32(rawptr_offset(slab[sp:], int(4)))
        slot_cnt[i] = fb_rd_u32(rawptr_offset(slab[sp:], int(8)))
        slot_off[i] = fb_rd_u32(rawptr_offset(slab[sp:], int(12)))
    }
    root_idx = (root_h & 65535)
    if ((((root_idx == 0) || (root_idx > ns)) || (slot_ty[(root_idx - 1)] != 1)) || (slot_cnt[(root_idx - 1)] != 1)) {
        return -(1)
    }
    roff = slot_off[(root_idx - 1)]
    if (fb_rd_u32(slab[roff:]) != 1) {
        return -(1)
    }
    h_defs = fb_rd_u32(rawptr_offset(slab[roff:], int(4)))
    h_traps = fb_rd_u32(rawptr_offset(slab[roff:], int(8)))
    h_strs = fb_rd_u32(rawptr_offset(slab[roff:], int(12)))
    if ((((1 + (1 if (h_defs != 0) else 0)) + (1 if (h_traps != 0) else 0)) + (1 if (h_strs != 0) else 0)) != ns) {
        return -(1)
    }
    if h_strs != 0 {
        si: u32 = (h_strs & 65535)
        if ((((si == 0) || (si > ns)) || (slot_h[(si - 1)] != h_strs)) || (slot_ty[(si - 1)] != 4)) {
            return -(1)
        }
        slen = slot_cnt[(si - 1)]
        soff = slot_off[(si - 1)]
    }
    if h_defs != 0 {
        di: u32 = (h_defs & 65535)
        if ((((di == 0) || (di > ns)) || (slot_h[(di - 1)] != h_defs)) || (slot_ty[(di - 1)] != 2)) {
            return -(1)
        }
        dcnt = slot_cnt[(di - 1)]
        doff = slot_off[(di - 1)]
        for i = 0; i < dcnt; i += 1 {
            row: u32 = (doff + (i * 64))
            kind: u32 = fb_rd_u32(rawptr_offset(slab[row:], int(32)))
            noff: u32 = fb_rd_u32(rawptr_offset(slab[row:], int(40)))
            nlen: u32 = fb_rd_u32(rawptr_offset(slab[row:], int(44)))
            doc_off: u32 = fb_rd_u32(rawptr_offset(slab[row:], int(48)))
            doc_len: u32 = fb_rd_u32(rawptr_offset(slab[row:], int(52)))
            flags: u32 = fb_rd_u32(rawptr_offset(slab[row:], int(60)))
            if (((((((kind == 0) || (kind > 5)) || (flags != 0)) || (nlen == 0)) || (noff > slen)) || (nlen > (slen - noff))) || !(fb_pack_valid_utf8(rawptr_offset(slab[soff:], int(noff)), nlen, 1) != 0)) {
                return -(1)
            }
            if doc_len > 0 {
                if (((doc_off > slen) || (doc_len > (slen - doc_off))) || !(fb_pack_valid_path(rawptr_offset(slab[soff:], int(doc_off)), doc_len) != 0)) {
                    return -(1)
                }
            } else if doc_off != 0 {
                return -(1)
            }
            if ((i > 0) && (fb_pack_cmp_bytes(rawptr_offset(slab[doff:], int(((i - 1) * 64))), 32, slab[row:], 32) >= 0)) {
                return -(1)
            }
        }
    }
    if h_traps != 0 {
        ti: u32 = (h_traps & 65535)
        tcnt: u32
        toff: u32
        prev_fn: u32 = 0
        prev_pc: u32 = 0
        if (((((h_defs == 0) || (ti == 0)) || (ti > ns)) || (slot_h[(ti - 1)] != h_traps)) || (slot_ty[(ti - 1)] != 3)) {
            return -(1)
        }
        tcnt = slot_cnt[(ti - 1)]
        toff = slot_off[(ti - 1)]
        for i = 0; i < tcnt; i += 1 {
            row: u32 = (toff + (i * 16))
            fn: u32 = fb_rd_u32(slab[row:])
            pc: u32 = fb_rd_u32(rawptr_offset(slab[row:], int(4)))
            drow: u32 = fb_rd_u32(rawptr_offset(slab[row:], int(8)))
            if drow >= dcnt {
                return -(1)
            }
            if ((i > 0) && ((fn < prev_fn) || ((fn == prev_fn) && (pc <= prev_pc)))) {
                return -(1)
            }
            prev_fn = fn
            prev_pc = pc
        }
    }
    return 0
}
