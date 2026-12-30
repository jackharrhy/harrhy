package rules
import "base:intrinsics"

sw_abs :: proc "contextless"(v: f32) -> f32 {
    return (-(v) if (v < 0.0) else v)
}

sw_min :: proc "contextless"(a: f32, b: f32) -> f32 {
    return (a if (a < b) else b)
}

sw_max :: proc "contextless"(a: f32, b: f32) -> f32 {
    return (a if (a > b) else b)
}

sw_clamp :: proc "contextless"(v: f32, lo: f32, hi: f32) -> f32 {
    return (lo if (v < lo) else (hi if (v > hi) else v))
}

sw_root_code :: proc "contextless"(y1: f32, y2: f32, y3: f32) -> u32 {
    i1: u32 = (1 if (y1 > 0.0) else 0)
    i2: u32 = (2 if (y2 > 0.0) else 0)
    i3: u32 = (4 if (y3 > 0.0) else 0)
    return ((11892 >> (((i3 | i2) | i1) * 2)) & 3)
}

sw_solve_roots :: proc "contextless"(a: f32, b: f32, c: f32, t1: [^]f32, t2: [^]f32) {
    abs_a: f32 = sw_abs(a)
    abs_b: f32 = sw_abs(b)
    thresh: f32 = sw_max((1.0 / 65536.0), (9.99999974E-5 * abs_b))
    if abs_a <= thresh {
        t: f32 = (((c * 0.5) / b) if (abs_b > 1.0E-30) else 0.0)
        t1[0] = t
        t2[0] = t
        return
    }

    {
        disc: f32 = ((b * b) - (a * c))
        d: f32 = (intrinsics.sqrt(disc) if (disc > 0.0) else 0.0)
        if b >= 0.0 {
            q: f32 = (b + d)
            t1[0] = ((c / q) if (q > 1.0E-30) else 0.0)
            t2[0] = (q / a)
        } else {
            q: f32 = (b - d)
            t1[0] = (q / a)
            t2[0] = ((c / q) if (q < -(1.0E-30)) else 0.0)
        }
    }
}

sw_accum_curve :: proc "contextless"(q1x: f32, q1y: f32, q2x: f32, q2y: f32, q3x: f32, q3y: f32, xcov: [^]f32, xwgt: [^]f32, ycov: [^]f32, ywgt: [^]f32) {
    hcode: u32 = sw_root_code(q1y, q2y, q3y)
    vcode: u32 = sw_root_code(q1x, q2x, q3x)
    if hcode != 0 {
        ax: f32 = ((q1x - (2.0 * q2x)) + q3x)
        bx: f32 = (q1x - q2x)
        ay: f32 = ((q1y - (2.0 * q2y)) + q3y)
        by: f32 = (q1y - q2y)
        t1: f32
        t2: f32
        sw_solve_roots(ay, by, q1y, cast([^]f32)(&t1), cast([^]f32)(&t2))
        if ((hcode & 1) != 0) {
            x: f32 = ((((ax * t1) - (2.0 * bx)) * t1) + q1x)
            xcov[0] += sw_clamp((x + 0.5), 0.0, 1.0)
            xwgt[0] = sw_max(xwgt[0], sw_clamp((1.0 - (sw_abs(x) * 2.0)), 0.0, 1.0))
        }
        if ((hcode & 2) != 0) {
            x: f32 = ((((ax * t2) - (2.0 * bx)) * t2) + q1x)
            xcov[0] -= sw_clamp((x + 0.5), 0.0, 1.0)
            xwgt[0] = sw_max(xwgt[0], sw_clamp((1.0 - (sw_abs(x) * 2.0)), 0.0, 1.0))
        }
    }
    if vcode != 0 {
        ax: f32 = ((q1x - (2.0 * q2x)) + q3x)
        bx: f32 = (q1x - q2x)
        ay: f32 = ((q1y - (2.0 * q2y)) + q3y)
        by: f32 = (q1y - q2y)
        t1: f32
        t2: f32
        sw_solve_roots(ax, bx, q1x, cast([^]f32)(&t1), cast([^]f32)(&t2))
        if ((vcode & 1) != 0) {
            y: f32 = ((((ay * t1) - (2.0 * by)) * t1) + q1y)
            ycov[0] -= sw_clamp((y + 0.5), 0.0, 1.0)
            ywgt[0] = sw_max(ywgt[0], sw_clamp((1.0 - (sw_abs(y) * 2.0)), 0.0, 1.0))
        }
        if ((vcode & 2) != 0) {
            y: f32 = ((((ay * t2) - (2.0 * by)) * t2) + q1y)
            ycov[0] += sw_clamp((y + 0.5), 0.0, 1.0)
            ywgt[0] = sw_max(ywgt[0], sw_clamp((1.0 - (sw_abs(y) * 2.0)), 0.0, 1.0))
        }
    }
}

sw_blend_over :: proc "contextless"(dst: [^]u8, col: u32, cov: f32) {
    sa: f32 = ((f32(((col >> 24) & 255)) / 255.0) * cov)
    sr: u32 = (col & 255)
    sg: u32 = ((col >> 8) & 255)
    sb: u32 = ((col >> 16) & 255)
    if sa <= 0.00200000009 {
        return
    }
    if ((sa >= 0.998000025) || (u32(dst[3]) == 0)) {
        oa: u32 = (255 if (sa >= 0.998000025) else u32(((sa * 255.0) + 0.5)))
        dst[0] = u8(sr)
        dst[1] = u8(sg)
        dst[2] = u8(sb)
        dst[3] = u8((255 if (oa > 255) else oa))
        return
    }

    {
        inv: f32 = (1.0 - sa)
        dst[0] = u8((((f32(sr) * sa) + (f32(dst[0]) * inv)) + 0.5))
        dst[1] = u8((((f32(sg) * sa) + (f32(dst[1]) * inv)) + 0.5))
        dst[2] = u8((((f32(sb) * sa) + (f32(dst[2]) * inv)) + 0.5))
        dst[3] = 255
    }
}

pool_clear_out_rgba :: proc "contextless"(lease: ^Inventory, out_w: u32, out_h: u32, rgba8: u32) -> u32 {
    r: u8
    g: u8
    b: u8
    a: u8
    n: u32
    p: u32
    if (((((out_w == 0) || (out_h == 0)) || (out_w > 1280)) || (out_h > 800)) || ((out_w * out_h) > ((4 << 20) / 4))) {
        return 0
    }
    r = u8((rgba8 & 255))
    g = u8(((rgba8 >> 8) & 255))
    b = u8(((rgba8 >> 16) & 255))
    a = u8(((rgba8 >> 24) & 255))
    n = (out_w * out_h)
    for p = 0; p < n; p += 1 {
        lease.out_buf[((p * 4) + 0)] = r
        lease.out_buf[((p * 4) + 1)] = g
        lease.out_buf[((p * 4) + 2)] = b
        lease.out_buf[((p * 4) + 3)] = a
    }
    return (n * 4)
}

pool_rasterize_batch :: proc "contextless"(lease: ^Inventory, bi: u32, out_w: u32, out_h: u32, initial_dpr: f32) -> u32 {
    dpr := initial_dpr
    bt: [^]vec_draw_batch_t
    sx: f32
    sy: f32
    ii: u32
    if ((((((out_w == 0) || (out_h == 0)) || (out_w > 1280)) || (out_h > 800)) || ((out_w * out_h) > ((4 << 20) / 4))) || (bi >= lease.batch_count)) {
        return 0
    }
    if ((dpr < 0.25) || (dpr > 8.0)) {
        dpr = 1.0
    }
    bt = cast([^]vec_draw_batch_t)(&lease.batches[bi])
    sx = dpr
    sy = dpr
    if ((bt[0].w_mm_x10 > 0) && (bt[0].h_mm_x10 > 0)) {
        sx = (f32(out_w) / (f32(bt[0].w_mm_x10) * 0.100000001))
        sy = (f32(out_h) / (f32(bt[0].h_mm_x10) * 0.100000001))
    }
    for ii = 0; (ii < bt[0].instance_count); ii += 1 {
        in_: [^]u8 = rawptr_offset(raw_data(lease.pool_instances[:]), int(((bt[0].first_instance + ii) * FB_VEC_INSTANCE_STRIDE)))
        sid: u32 = fb_rd_u32(in_[4:])
        ix: f32 = fb_rd_f32(in_[8:])
        iy: f32 = fb_rd_f32(in_[12:])
        m00: f32 = fb_rd_f32(in_[16:])
        m01: f32 = fb_rd_f32(in_[20:])
        m10: f32 = fb_rd_f32(in_[24:])
        m11: f32 = fb_rd_f32(in_[28:])
        col: u32 = fb_rd_u32(in_[32:])
        clip_id: u32 = (fb_rd_u32(in_[36:]) & 65535)
        sh: [^]u8
        first: u32
        cnt: u32
        b_base: u32
        dim: u32
        smin_x: f32
        smin_y: f32
        smax_x: f32
        smax_y: f32
        span_x: f32
        span_y: f32
        a00: f32
        a01: f32
        tx: f32
        a10: f32
        a11: f32
        ty: f32
        det: f32
        inv_det: f32
        cx: [4]f32
        cy: [4]f32
        x0: f32
        y0: f32
        x1: f32
        y1: f32
        px0: i32
        py0: i32
        px1: i32
        py1: i32
        px: i32
        py: i32
        if sid >= lease.total_shapes {
            continue
        }
        sh = rawptr_offset(raw_data(lease.pool_shapes[:]), int((sid * FB_VEC_SHAPE_STRIDE)))
        first = fb_rd_u32(sh)
        cnt = fb_rd_u32(sh[4:])
        smin_x = fb_rd_f32(sh[8:])
        smin_y = fb_rd_f32(sh[12:])
        smax_x = fb_rd_f32(sh[16:])
        smax_y = fb_rd_f32(sh[20:])
        if col == 0 {
            col = fb_vec_pen_rgba8(u8(bt[0].paper_id), u8(fb_rd_u32(sh[24:])))
        }
        if ((col >> 24) == 0) {
            continue
        }
        a00 = (sx * m00)
        a01 = (sx * m01)
        tx = (sx * ix)
        a10 = (sy * m10)
        a11 = (sy * m11)
        ty = (sy * iy)
        det = ((a00 * a11) - (a01 * a10))
        if (det <= 9.99999996E-13) {
            continue
        }
        inv_det = (1.0 / det)
        cx[0] = (((a00 * smin_x) + (a01 * smin_y)) + tx)
        cy[0] = (((a10 * smin_x) + (a11 * smin_y)) + ty)
        cx[1] = (((a00 * smax_x) + (a01 * smin_y)) + tx)
        cy[1] = (((a10 * smax_x) + (a11 * smin_y)) + ty)
        cx[2] = (((a00 * smax_x) + (a01 * smax_y)) + tx)
        cy[2] = (((a10 * smax_x) + (a11 * smax_y)) + ty)
        cx[3] = (((a00 * smin_x) + (a01 * smax_y)) + tx)
        cy[3] = (((a10 * smin_x) + (a11 * smax_y)) + ty)
        x0 = (sw_min(sw_min(cx[0], cx[1]), sw_min(cx[2], cx[3])) - 1.0)
        x1 = (sw_max(sw_max(cx[0], cx[1]), sw_max(cx[2], cx[3])) + 1.0)
        y0 = (sw_min(sw_min(cy[0], cy[1]), sw_min(cy[2], cy[3])) - 1.0)
        y1 = (sw_max(sw_max(cy[0], cy[1]), sw_max(cy[2], cy[3])) + 1.0)
        if ((clip_id != 0) && (clip_id <= lease.total_clips)) {
            cl: [^]u8 = rawptr_offset(raw_data(lease.pool_clips[:]), int(((clip_id - 1) * FB_VEC_CLIP_STRIDE)))
            x0 = sw_max(x0, (fb_rd_f32(cl) * sx))
            y0 = sw_max(y0, (fb_rd_f32(cl[4:]) * sy))
            x1 = sw_min(x1, (fb_rd_f32(cl[8:]) * sx))
            y1 = sw_min(y1, (fb_rd_f32(cl[12:]) * sy))
        }
        if ((((x1 <= 0.0) || (y1 <= 0.0)) || (x0 >= f32(out_w))) || (y0 >= f32(out_h))) {
            continue
        }
        px0 = (0 if (x0 < 0.0) else i32(x0))
        py0 = (0 if (y0 < 0.0) else i32(y0))
        px1 = (i32(out_w) if (x1 >= f32(out_w)) else (i32(x1) + 1))
        py1 = (i32(out_h) if (y1 >= f32(out_h)) else (i32(y1) + 1))
        if (px1 > i32(out_w)) {
            px1 = i32(out_w)
        }
        if (py1 > i32(out_h)) {
            py1 = i32(out_h)
        }
        if ((px0 >= px1) || (py0 >= py1)) {
            continue
        }
        b_base = lease.pool_bands[sid]
        dim = lease.pool_bands[b_base]
        span_x = sw_max((smax_x - smin_x), 1.00000001E-7)
        span_y = sw_max((smax_y - smin_y), 1.00000001E-7)
        for py = py0; (py < py1); py += 1 {
            fy: f32 = (f32(py) + 0.5)
            row: [^]u8 = rawptr_offset(raw_data(lease.out_buf[:]), int(((u32(py) * out_w) * 4)))
            for px = px0; (px < px1); px += 1 {
                fx: f32 = (f32(px) + 0.5)
                rx: f32 = (fx - tx)
                ry: f32 = (fy - ty)
                emx: f32 = (((a11 * rx) - (a01 * ry)) * inv_det)
                emy: f32 = (((-(a10) * rx) + (a00 * ry)) * inv_det)
                u: f32 = sw_clamp(((emx - smin_x) / span_x), 0.0, 1.0)
                vcoord: f32 = sw_clamp(((emy - smin_y) / span_y), 0.0, 1.0)
                cx_i: u32 = u32((u * f32(dim)))
                cy_i: u32 = u32((vcoord * f32(dim)))
                ck: u32
                loff: u32
                bcnt: u32
                k: u32
                xcov: f32 = 0.0
                xwgt: f32 = 0.0
                ycov: f32 = 0.0
                ywgt: f32 = 0.0
                num: f32
                den: f32
                m: f32
                cov: f32
                if cx_i >= dim {
                    cx_i = (dim - 1)
                }
                if cy_i >= dim {
                    cy_i = (dim - 1)
                }
                ck = ((cy_i * dim) + cx_i)
                loff = lease.pool_bands[((b_base + 1) + (2 * ck))]
                bcnt = lease.pool_bands[((b_base + 2) + (2 * ck))]
                if bcnt > FE_MAX_CURVES_PER_BAND {
                    bcnt = FE_MAX_CURVES_PER_BAND
                }
                for k = 0; k < bcnt; k += 1 {
                    cidx: u32 = lease.pool_bands[(loff + k)]
                    cp: [^]f32
                    l1x: f32
                    l1y: f32
                    l2x: f32
                    l2y: f32
                    l3x: f32
                    l3y: f32
                    if ((cidx < first) || ((cidx - first) >= cnt)) {
                        continue
                    }
                    cp = rawptr_offset(raw_data(lease.pool_curves[:]), int((cidx * 6)))
                    l1x = cp[0]
                    l1y = cp[1]
                    l2x = cp[2]
                    l2y = cp[3]
                    l3x = cp[4]
                    l3y = cp[5]
                    sw_accum_curve(((((a00 * l1x) + (a01 * l1y)) + tx) - fx), ((((a10 * l1x) + (a11 * l1y)) + ty) - fy), ((((a00 * l2x) + (a01 * l2y)) + tx) - fx), ((((a10 * l2x) + (a11 * l2y)) + ty) - fy), ((((a00 * l3x) + (a01 * l3y)) + tx) - fx), ((((a10 * l3x) + (a11 * l3y)) + ty) - fy), cast([^]f32)(&xcov), cast([^]f32)(&xwgt), cast([^]f32)(&ycov), cast([^]f32)(&ywgt))
                }
                num = sw_abs(((xcov * xwgt) + (ycov * ywgt)))
                den = sw_max((xwgt + ywgt), (1.0 / 65536.0))
                m = sw_min(sw_abs(xcov), sw_abs(ycov))
                cov = sw_clamp(sw_max((num / den), m), 0.0, 1.0)
                if cov > 0.00200000009 {
                    sw_blend_over(rawptr_offset(row, int((u32(px) * 4))), col, cov)
                }
            }
        }
    }
    return ((out_w * out_h) * 4)
}

pool_rasterize_rgba :: proc "contextless"(lease: ^Inventory, out_w: u32, out_h: u32, dpr: f32) -> u32 {
    bi: u32
    if ((((((out_w == 0) || (out_h == 0)) || (out_w > 1280)) || (out_h > 800)) || ((out_w * out_h) > ((4 << 20) / 4))) || (lease.batch_count == 0)) {
        return 0
    }
    for bi = 0; bi < lease.batch_count; bi += 1 {
        if lease.batches[bi].clear_to_paper != 0 {
            pool_clear_out_rgba(lease, out_w, out_h, fb_vec_paper_rgba8(u8(lease.batches[bi].paper_id)))
        }
        pool_rasterize_batch(lease, bi, out_w, out_h, dpr)
    }
    return ((out_w * out_h) * 4)
}
