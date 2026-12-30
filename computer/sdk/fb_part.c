/*
 * fb_part.c - Strict ISO C89 `.fpart` 2-View ASME Y14.3 Orthographic Blueprint Plotter
 *
 * Emits canonical FGS1 quadratic-Bezier vector slabs via `sdk/fb_vec.h`.
 * Zero malloc, zero globals, caller-supplied `fb_arena_t`.
 */
#include "fb_part.h"

static fb_u32 umm10(float mm) {
    float s = mm * 10.0f;
    if (s < 10.0f) s = 10.0f;
    if (s > 65000.0f) s = 65000.0f;
    return (fb_u32)(s + 0.5f);
}

static void fmt_mm1(fb_buf_t *b, float v) {
    fb_u32 scaled;
    if (v < 0.0f) {
        fb_buf_putc(b, '-');
        v = -v;
    }
    scaled = (fb_u32)(v * 10.0f + 0.5f);
    fb_buf_put_u32(b, scaled / 10U);
    if ((scaled % 10U) != 0U) {
        fb_buf_putc(b, '.');
        fb_buf_putc(b, (char)('0' + (scaled % 10U)));
    }
}

static void draw_dim_h(fb_vec_builder_t *b, float x0, float x1, float y_obj, float y_dim, const char *label) {
    fb_u32 llen = fb_cstr_len(label);
    float mid = 0.5f * (x0 + x1);
    float tw = fb_vec_stroke_text_width(llen, 3.0f);
    fb_vec_line(b, x0, y_obj, x0, y_dim, 0.18f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_vec_line(b, x1, y_obj, x1, y_dim, 0.18f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_vec_line(b, x0, y_dim, x1, y_dim, 0.18f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_vec_line(b, x0, y_dim, x0 + 2.5f, y_dim - 1.0f, 0.18f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_vec_line(b, x0, y_dim, x0 + 2.5f, y_dim + 1.0f, 0.18f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_vec_line(b, x1, y_dim, x1 - 2.5f, y_dim - 1.0f, 0.18f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_vec_line(b, x1, y_dim, x1 - 2.5f, y_dim + 1.0f, 0.18f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_vec_stroke_text(b, mid - tw * 0.5f, y_dim - 4.2f, 3.0f, (fb_u8)FB_PLOT_PEN_INK, label, llen);
}

static void draw_dim_v(fb_vec_builder_t *b, float x_obj, float x_dim, float y0, float y1, const char *label) {
    fb_u32 llen = fb_cstr_len(label);
    float mid = 0.5f * (y0 + y1);
    fb_vec_line(b, x_obj, y0, x_dim, y0, 0.18f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_vec_line(b, x_obj, y1, x_dim, y1, 0.18f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_vec_line(b, x_dim, y0, x_dim, y1, 0.18f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_vec_line(b, x_dim, y0, x_dim - 1.0f, y0 + 2.5f, 0.18f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_vec_line(b, x_dim, y0, x_dim + 1.0f, y0 + 2.5f, 0.18f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_vec_line(b, x_dim, y1, x_dim - 1.0f, y1 - 2.5f, 0.18f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_vec_line(b, x_dim, y1, x_dim + 1.0f, y1 - 2.5f, 0.18f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_vec_stroke_text(b, x_dim + 2.2f, mid - 1.5f, 2.8f, (fb_u8)FB_PLOT_PEN_INK, label, llen);
}

static float pick_scale(float w_mm, float d_mm, float h_mm) {
    static const float SCALES[6] = { 2.0f, 1.0f, 0.5f, 0.25f, 0.2f, 0.1f };
    fb_u32 i;
    for (i = 0U; i < 6U; ++i) {
        float sc = SCALES[i];
        if (w_mm * sc <= 245.0f && (d_mm + h_mm) * sc <= 190.0f) {
            return sc;
        }
    }
    return 0.1f;
}

int fb_part_plot_blueprint(
    const fb_part_desc_t *part,
    fb_u8 medium,
    fb_u8 paper,
    fb_u8 *arena_mem,
    fb_u32 arena_cap,
    fb_u8 *out_fplot,
    fb_u32 out_cap,
    fb_u32 *out_len
) {
    fb_arena_t arena;
    fb_vec_builder_t b;
    float pw, ph, pd, sc;
    float top_cx, top_cy;
    float top_x0, top_y0, top_w, top_h;
    float fr_y0, fr_h;
    float ch_eff;
    fb_u32 i, j;
    char tmp[128];
    fb_buf_t tb;

    if (!part || !arena_mem || arena_cap < 8192U || !out_fplot || out_cap < 1024U) {
        return 0;
    }
    pw = (part->stock_w > 1.0f) ? part->stock_w : 100.0f;
    ph = (part->stock_h > 1.0f) ? part->stock_h : 20.0f;
    pd = (part->stock_d > 1.0f) ? part->stock_d : 100.0f;
    sc = pick_scale(pw, pd, ph);

    fb_arena_init(&arena, arena_mem, arena_cap);
    if (!fb_vec_begin(&b, &arena, 4200U, 2970U, medium, paper)) {
        return 0;
    }

    /* Outer ASME A3 drafting border + inner hairline */
    fb_vec_rect_stroke(&b, 8.0f, 8.0f, 404.0f, 281.0f, 0.0f, 0.50f, (fb_u8)FB_PLOT_PEN_INK, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_vec_rect_stroke(&b, 10.0f, 10.0f, 400.0f, 277.0f, 0.0f, 0.18f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);

    /* Top header strip */
    fb_vec_line(&b, 10.0f, 22.0f, 410.0f, 22.0f, 0.40f, (fb_u8)FB_PLOT_PEN_TEAL, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_buf_init(&tb, tmp, (fb_u32)sizeof(tmp));
    fb_buf_puts(&tb, "FTBG SEMI // PART BLUEPRINT // ");
    fb_buf_puts(&tb, part->code ? part->code : "PART");
    fb_buf_puts(&tb, " - ");
    fb_buf_puts(&tb, part->model ? part->model : "CNC BILLET");
    fb_vec_stroke_text(&b, 14.0f, 13.2f, 4.6f, (fb_u8)FB_PLOT_PEN_INK, tb.data, tb.len);

    /* View anchors: Top View (upper-left) and Front View (directly below, X-aligned) */
    top_w = pw * sc;
    top_h = pd * sc;
    fr_h = ph * sc;
    if (fr_h < 14.0f) fr_h = 14.0f;
    top_cx = 152.0f;
    top_cy = 34.0f + top_h * 0.5f + 16.0f;
    top_x0 = top_cx - top_w * 0.5f;
    top_y0 = top_cy - top_h * 0.5f;
    fr_y0 = top_y0 + top_h + 24.0f;

    /* View captions */
    fb_vec_stroke_text(&b, top_x0, top_y0 - 16.5f, 2.8f, (fb_u8)FB_PLOT_PEN_TEAL, "TOP VIEW (PLAN X-Z)", 19U);
    fb_vec_stroke_text(&b, top_x0, fr_y0 - 5.5f, 2.8f, (fb_u8)FB_PLOT_PEN_TEAL, "FRONT VIEW (ELEVATION X-Y)", 26U);

    /* Centerlines across Top View */
    fb_vec_line(&b, top_x0 - 5.0f, top_cy, top_x0 + top_w + 5.0f, top_cy, 0.16f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_CENTER);
    fb_vec_line(&b, top_cx, top_y0 - 4.0f, top_cx, fr_y0 + fr_h + 4.0f, 0.16f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_CENTER);

    /* TOP VIEW outer billet + inner chamfer break line */
    fb_vec_rect_stroke(&b, top_x0, top_y0, top_w, top_h, part->corner_r_mm * sc, 0.48f, (fb_u8)FB_PLOT_PEN_INK, (fb_u8)FB_PLOT_DASH_SOLID);
    ch_eff = part->chamfer_mm * sc;
    if (ch_eff > 0.4f && ch_eff * 2.0f < top_w && ch_eff * 2.0f < top_h) {
        float cr_in = (part->corner_r_mm > part->chamfer_mm) ? (part->corner_r_mm - part->chamfer_mm) * sc : 0.0f;
        fb_vec_rect_stroke(&b, top_x0 + ch_eff, top_y0 + ch_eff,
            top_w - 2.0f * ch_eff, top_h - 2.0f * ch_eff, cr_in,
            0.18f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
    }

    /* FRONT VIEW billet silhouette */
    fb_vec_rect_stroke(&b, top_x0, fr_y0, top_w, fr_h, 0.0f, 0.48f, (fb_u8)FB_PLOT_PEN_INK, (fb_u8)FB_PLOT_DASH_SOLID);

    /* Features projected into BOTH Top View (solid) and Front View (hidden dashed depth) */
    for (i = 0U; i < part->feature_count; ++i) {
        const fb_part_feature_t *f = &part->features[i];
        float fx = top_cx + f->pos_x * sc;
        float fz = top_cy + f->pos_z * sc;
        float depth_ratio = (ph > 0.1f) ? (f->depth_mm / ph) : 1.0f;
        float d_draw;
        float x_lo = fx, x_hi = fx;
        if (depth_ratio > 1.0f) depth_ratio = 1.0f;
        d_draw = fr_h * depth_ratio;

        if (f->op == FB_PART_OP_POCKET || f->op == FB_PART_OP_SLOT) {
            float fw = f->size_w * sc;
            float fd = f->size_d * sc;
            fb_vec_rect_stroke(&b, fx - fw * 0.5f, fz - fd * 0.5f, fw, fd,
                part->endmill_r_mm * sc, 0.30f, (fb_u8)FB_PLOT_PEN_TEAL, (fb_u8)FB_PLOT_DASH_SOLID);
            x_lo = fx - fw * 0.5f;
            x_hi = fx + fw * 0.5f;
        } else if (f->op == FB_PART_OP_BORE || f->op == FB_PART_OP_DRILL) {
            float rr = f->r_mm * sc;
            if (rr < 0.6f) rr = 0.6f;
            fb_vec_circle_stroke(&b, fx, fz, rr, 0.30f, (fb_u8)FB_PLOT_PEN_TEAL, (fb_u8)FB_PLOT_DASH_SOLID);
            fb_vec_line(&b, fx - rr - 1.2f, fz, fx + rr + 1.2f, fz, 0.14f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
            fb_vec_line(&b, fx, fz - rr - 1.2f, fx, fz + rr + 1.2f, 0.14f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
            x_lo = fx - rr;
            x_hi = fx + rr;
        } else if (f->op == FB_PART_OP_CROSS) {
            float sp = f->span_mm * sc;
            float am = f->arm_mm * sc;
            fb_vec_rect_stroke(&b, fx - sp * 0.5f, fz - am * 0.5f, sp, am, 0.0f, 0.30f, (fb_u8)FB_PLOT_PEN_TEAL, (fb_u8)FB_PLOT_DASH_SOLID);
            fb_vec_rect_stroke(&b, fx - am * 0.5f, fz - sp * 0.5f, am, sp, 0.0f, 0.30f, (fb_u8)FB_PLOT_PEN_TEAL, (fb_u8)FB_PLOT_DASH_SOLID);
            x_lo = fx - sp * 0.5f;
            x_hi = fx + sp * 0.5f;
        }

        if (f->label && f->label[0] != '\0') {
            fb_u32 llen = fb_cstr_len(f->label);
            float lw = fb_vec_stroke_text_width(llen, 2.2f);
            fb_vec_stroke_text(&b, fx - lw * 0.5f, fz - 1.1f, 2.2f, (fb_u8)FB_PLOT_PEN_INK, f->label, llen);
        }

        /* Hidden dashed depth projection in Front View */
        fb_vec_line(&b, x_lo, fr_y0, x_lo, fr_y0 + d_draw, 0.20f, (fb_u8)FB_PLOT_PEN_BLUE, (fb_u8)FB_PLOT_DASH_HIDDEN);
        fb_vec_line(&b, x_hi, fr_y0, x_hi, fr_y0 + d_draw, 0.20f, (fb_u8)FB_PLOT_PEN_BLUE, (fb_u8)FB_PLOT_DASH_HIDDEN);
        if (depth_ratio < 0.98f) {
            fb_vec_line(&b, x_lo, fr_y0 + d_draw, x_hi, fr_y0 + d_draw, 0.20f, (fb_u8)FB_PLOT_PEN_BLUE, (fb_u8)FB_PLOT_DASH_HIDDEN);
        }
    }

    /* Overall stock dimensions W, D, H */
    fb_buf_init(&tb, tmp, (fb_u32)sizeof(tmp));
    fmt_mm1(&tb, pw);
    fb_buf_puts(&tb, " mm");
    draw_dim_h(&b, top_x0, top_x0 + top_w, top_y0, top_y0 - 6.5f, tb.data);

    fb_buf_init(&tb, tmp, (fb_u32)sizeof(tmp));
    fmt_mm1(&tb, pd);
    fb_buf_puts(&tb, " mm");
    draw_dim_v(&b, top_x0 + top_w, top_x0 + top_w + 8.0f, top_y0, top_y0 + top_h, tb.data);

    fb_buf_init(&tb, tmp, (fb_u32)sizeof(tmp));
    fmt_mm1(&tb, ph);
    fb_buf_puts(&tb, " mm");
    draw_dim_v(&b, top_x0 + top_w, top_x0 + top_w + 8.0f, fr_y0, fr_y0 + fr_h, tb.data);

    /* Right-hand Feature & Identical-Diameter Drill Schedule + TX-02 Title Block */
    {
        float rx = 296.0f;
        float ry = 28.0f;
        fb_u32 row = 0U;
        fb_vec_rect_stroke(&b, rx, ry, 110.0f, 174.0f, 0.0f, 0.30f, (fb_u8)FB_PLOT_PEN_INK, (fb_u8)FB_PLOT_DASH_SOLID);
        fb_vec_stroke_text(&b, rx + 4.0f, ry + 4.0f, 3.2f, (fb_u8)FB_PLOT_PEN_TEAL, "FEATURE & HOLE SCHEDULE", 23U);
        fb_vec_line(&b, rx, ry + 11.0f, rx + 110.0f, ry + 11.0f, 0.26f, (fb_u8)FB_PLOT_PEN_TEAL, (fb_u8)FB_PLOT_DASH_SOLID);

        for (i = 0U; i < part->feature_count && row < 20U; ++i) {
            const fb_part_feature_t *f = &part->features[i];
            int dup_seen = 0;
            fb_u32 qty = 1U;
            float row_y = ry + 15.0f + (float)row * 7.6f;

            if ((f->op == FB_PART_OP_DRILL || f->op == FB_PART_OP_BORE) && (!f->label || f->label[0] == '\0')) {
                for (j = 0U; j < i; ++j) {
                    const fb_part_feature_t *prev = &part->features[j];
                    if (prev->op == f->op && (!prev->label || prev->label[0] == '\0')
                        && prev->r_mm > f->r_mm - 0.05f && prev->r_mm < f->r_mm + 0.05f
                        && prev->depth_mm > f->depth_mm - 0.05f && prev->depth_mm < f->depth_mm + 0.05f) {
                        dup_seen = 1;
                        break;
                    }
                }
                if (dup_seen) continue;
                for (j = i + 1U; j < part->feature_count; ++j) {
                    const fb_part_feature_t *nxt = &part->features[j];
                    if (nxt->op == f->op && (!nxt->label || nxt->label[0] == '\0')
                        && nxt->r_mm > f->r_mm - 0.05f && nxt->r_mm < f->r_mm + 0.05f
                        && nxt->depth_mm > f->depth_mm - 0.05f && nxt->depth_mm < f->depth_mm + 0.05f) {
                        qty += 1U;
                    }
                }
            }

            fb_buf_init(&tb, tmp, (fb_u32)sizeof(tmp));
            fb_buf_put_u32(&tb, qty);
            fb_buf_puts(&tb, "x ");
            if (f->op == FB_PART_OP_POCKET) {
                fb_buf_puts(&tb, "PKT ");
                fmt_mm1(&tb, f->size_w);
                fb_buf_putc(&tb, 'x');
                fmt_mm1(&tb, f->size_d);
            } else if (f->op == FB_PART_OP_SLOT) {
                fb_buf_puts(&tb, "SLT ");
                fmt_mm1(&tb, f->size_w);
                fb_buf_putc(&tb, 'x');
                fmt_mm1(&tb, f->size_d);
            } else if (f->op == FB_PART_OP_CROSS) {
                fb_buf_puts(&tb, "CRS ");
                fmt_mm1(&tb, f->span_mm);
                fb_buf_putc(&tb, '/');
                fmt_mm1(&tb, f->arm_mm);
            } else {
                fb_buf_puts(&tb, "D");
                fmt_mm1(&tb, f->r_mm * 2.0f);
            }
            fb_buf_puts(&tb, " Z-");
            fmt_mm1(&tb, f->depth_mm);
            if (f->label && f->label[0] != '\0') {
                fb_buf_puts(&tb, " ");
                fb_buf_puts(&tb, f->label);
            }
            fb_vec_dot_text(&b, rx + 3.5f, row_y, 1U, (fb_u8)FB_PLOT_PEN_INK, tb.data, tb.len);
            row += 1U;
        }

        /* Bottom-right TX-02 Title Block */
        fb_vec_rect_stroke(&b, rx, 208.0f, 110.0f, 75.0f, 0.0f, 0.40f, (fb_u8)FB_PLOT_PEN_INK, (fb_u8)FB_PLOT_DASH_SOLID);
        fb_vec_line(&b, rx, 226.0f, rx + 110.0f, 226.0f, 0.30f, (fb_u8)FB_PLOT_PEN_INK, (fb_u8)FB_PLOT_DASH_SOLID);
        fb_vec_line(&b, rx, 248.0f, rx + 110.0f, 248.0f, 0.30f, (fb_u8)FB_PLOT_PEN_INK, (fb_u8)FB_PLOT_DASH_SOLID);
        fb_vec_line(&b, rx, 266.0f, rx + 110.0f, 266.0f, 0.30f, (fb_u8)FB_PLOT_PEN_INK, (fb_u8)FB_PLOT_DASH_SOLID);

        {
            const char *code = part->code ? part->code : "FPART";
            const char *model = part->model ? part->model : "PART";
            fb_vec_stroke_text(&b, rx + 4.0f, 212.5f, 4.4f, (fb_u8)FB_PLOT_PEN_ORANGE, code, fb_cstr_len(code));
            fb_vec_stroke_text(&b, rx + 4.0f, 230.5f, 3.4f, (fb_u8)FB_PLOT_PEN_INK, model, fb_cstr_len(model));
        }
        if (part->subtitle && part->subtitle[0] != '\0') {
            fb_vec_dot_text(&b, rx + 4.0f, 238.5f, 1U, (fb_u8)FB_PLOT_PEN_MUTED, part->subtitle, fb_cstr_len(part->subtitle));
        }

        fb_buf_init(&tb, tmp, (fb_u32)sizeof(tmp));
        fb_buf_puts(&tb, "STOCK: ");
        fmt_mm1(&tb, pw); fb_buf_putc(&tb, 'x');
        fmt_mm1(&tb, pd); fb_buf_putc(&tb, 'x');
        fmt_mm1(&tb, ph); fb_buf_puts(&tb, " mm");
        fb_vec_dot_text(&b, rx + 4.0f, 252.0f, 1U, (fb_u8)FB_PLOT_PEN_INK, tb.data, tb.len);

        fb_buf_init(&tb, tmp, (fb_u32)sizeof(tmp));
        fb_buf_puts(&tb, "ENDMILL R=");
        fmt_mm1(&tb, part->endmill_r_mm);
        fb_buf_puts(&tb, "  CH=");
        fmt_mm1(&tb, part->chamfer_mm);
        fb_buf_puts(&tb, "  N=");
        fb_buf_put_u32(&tb, part->feature_count);
        fb_vec_dot_text(&b, rx + 4.0f, 259.5f, 1U, (fb_u8)FB_PLOT_PEN_INK, tb.data, tb.len);

        fb_vec_dot_text(&b, rx + 4.0f, 271.5f, 1U, (fb_u8)FB_PLOT_PEN_TEAL, "FTBG SEMI // ASME Y14.3 // 3RD ANGLE", 36U);
    }

    return fb_vec_finish(&b, out_fplot, out_cap, out_len);
}

int fb_part_plot_billet_etch(
    const fb_part_desc_t *part,
    int is_dark,
    int is_birch,
    fb_u8 *arena_mem,
    fb_u32 arena_cap,
    fb_u8 *out_fplot,
    fb_u32 out_cap,
    fb_u32 *out_len
) {
    fb_arena_t arena;
    fb_vec_builder_t b;
    float pw, pd, ph;
    fb_u8 ink = is_dark ? (fb_u8)FB_PLOT_PEN_SILK : (fb_u8)FB_PLOT_PEN_INK;
    fb_u8 sub = (fb_u8)FB_PLOT_PEN_MUTED;
    fb_u32 i;
    char tmp[96];
    fb_buf_t tb;

    if (!part || !arena_mem || arena_cap < 8192U || !out_fplot || out_cap < 1024U) {
        return 0;
    }
    pw = (part->stock_w > 1.0f) ? part->stock_w : 100.0f;
    ph = (part->stock_h > 1.0f) ? part->stock_h : 20.0f;
    pd = (part->stock_d > 1.0f) ? part->stock_d : 100.0f;

    fb_arena_init(&arena, arena_mem, arena_cap);
    if (!fb_vec_begin(&b, &arena, umm10(pw), umm10(pd), (fb_u8)FB_PLOT_MED_ETCHED, (fb_u8)FB_PLOT_PAPER_CLEAR)) {
        return 0;
    }

    /* Crisp perimeter hairline */
    fb_vec_rect_stroke(&b, 4.0f, 4.0f, pw - 8.0f, pd - 8.0f, 0.0f, 0.30f, sub, (fb_u8)FB_PLOT_DASH_SOLID);

    /* Orange registration dot top-right */
    fb_vec_circle_fill(&b, pw - 9.0f, 9.0f, 2.4f, (fb_u8)FB_PLOT_PEN_ORANGE);

    /* Model + subtitle */
    if (is_birch) {
        const char *m = part->model ? part->model : "FIELD DESK TOP";
        fb_vec_stroke_text(&b, 8.0f, pd - 18.0f, 6.5f, ink, m, fb_cstr_len(m));
    } else {
        const char *m = part->model ? part->model : "PART";
        fb_vec_stroke_text(&b, 8.0f, 8.0f, 5.5f, ink, m, fb_cstr_len(m));
    }

    fb_buf_init(&tb, tmp, (fb_u32)sizeof(tmp));
    if (part->subtitle && part->subtitle[0] != '\0') {
        fb_buf_puts(&tb, part->subtitle);
    } else {
        fmt_mm1(&tb, pw); fb_buf_putc(&tb, 'x');
        fmt_mm1(&tb, pd); fb_buf_putc(&tb, 'x');
        fmt_mm1(&tb, ph);
        fb_buf_puts(&tb, is_birch ? "mm BIRCH" : "mm AL-6063");
    }
    fb_vec_stroke_text(&b, 8.0f, is_birch ? (pd - 10.0f) : 16.0f, 3.4f, sub, tb.data, tb.len);

    /* Feature rings and labels */
    for (i = 0U; i < part->feature_count; ++i) {
        const fb_part_feature_t *f = &part->features[i];
        float fx = pw * 0.5f + f->pos_x;
        float fz = pd * 0.5f + f->pos_z;
        if (f->op == FB_PART_OP_BORE) {
            float rr = f->r_mm + 2.2f;
            fb_vec_circle_stroke(&b, fx, fz, rr, 0.30f,
                (f->label && f->label[0]) ? sub : (fb_u8)FB_PLOT_PEN_ORANGE, (fb_u8)FB_PLOT_DASH_SOLID);
            if (f->label && f->label[0] != '\0') {
                fb_vec_stroke_text(&b, fx - 2.0f, fz + rr + 2.0f, 4.2f, ink, f->label, fb_cstr_len(f->label));
            }
        } else if (f->op == FB_PART_OP_DRILL && f->r_mm >= 2.8f) {
            fb_vec_circle_stroke(&b, fx, fz, f->r_mm + 1.8f, 0.22f, sub, (fb_u8)FB_PLOT_DASH_SOLID);
        } else if (f->op == FB_PART_OP_POCKET && f->label && f->label[0] != '\0') {
            fb_vec_stroke_text(&b, fx - f->size_w * 0.5f, fz - f->size_d * 0.5f - 5.2f, 3.6f, ink, f->label, fb_cstr_len(f->label));
        }
    }

    return fb_vec_finish(&b, out_fplot, out_cap, out_len);
}
