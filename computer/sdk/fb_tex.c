/*
 * fb_tex.c - Strict ISO C89 Technical Datasheet, PCB Schematic, Plate & Notice Typesetter
 *
 * Replaces C99 `sdk/vendor/clay.h` (5,058 LoC deleted) and Rust `doc_bridge.rs:build_notice_fplot`.
 * Zero malloc, zero globals, caller-supplied `fb_arena_t`, strict `-std=c89 -pedantic -Werror`.
 */
#include "fb_tex.h"

static fb_u32 umm10_f(float mm) {
    float s = mm * 10.0f;
    if (s < 10.0f) s = 10.0f;
    if (s > 65000.0f) s = 65000.0f;
    return (fb_u32)(s + 0.5f);
}

static const char *status_label(fb_std_status_t st) {
    switch (st) {
        case FB_STD_STATUS_DRAFT: return "DRAFT";
        case FB_STD_STATUS_REVIEW: return "REVIEW";
        case FB_STD_STATUS_ACTIVE: return "ACTIVE";
        case FB_STD_STATUS_FROZEN: return "FROZEN";
        case FB_STD_STATUS_DEPRECATED: return "DEPRECATED";
        default: return "UNKNOWN";
    }
}

static const fb_kv_val_t *find_packet_by_id(const fb_kv_val_t *root, fb_str_t pid) {
    const fb_kv_val_t *pkts = fb_kv3_get(root, "packets");
    const fb_kv_item_t *it;
    if (!pkts || pkts->kind != FB_KV_ARRAY) return (const fb_kv_val_t *)0;
    for (it = pkts->arr_head; it; it = it->next) {
        fb_str_t id;
        if (fb_kv3_as_str(fb_kv3_get(it->val, "id"), &id) && fb_str_eq(id, pid)) {
            return it->val;
        }
    }
    return (const fb_kv_val_t *)0;
}

static void draw_stroke_fit(
    fb_vec_builder_t *b,
    float x, float y,
    float max_w, float cap_h,
    fb_u8 pen,
    const char *s, fb_u32 len
) {
    float tw;
    if (!s || len == 0U || max_w <= 1.0f) return;
    tw = fb_vec_stroke_text_width(len, cap_h);
    if (tw > max_w && tw > 0.01f) {
        cap_h = cap_h * (max_w / tw);
        if (cap_h < 1.4f) cap_h = 1.4f;
    }
    fb_vec_stroke_text(b, x, y, cap_h, pen, s, len);
}

/* --- 1. ISO A4 TX-02 Hardware Standard Datasheet (.fstd -> FGS1) --- */

int fb_tex_plot_std(
    const fb_std_registry_t *reg,
    fb_u32 doc_idx,
    fb_u8 medium,
    fb_u8 paper,
    fb_u8 *arena_mem,
    fb_u32 arena_cap,
    fb_u8 *out_fplot,
    fb_u32 out_cap,
    fb_u32 *out_len
) {
    const fb_std_doc_t *doc;
    fb_arena_t arena;
    fb_vec_builder_t b;
    char tmp[160];
    fb_buf_t tb;
    fb_str_t summary = fb_str_make("", 0U);
    const fb_kv_val_t *diagrams;
    const fb_kv_val_t *pkts;
    float x0 = 10.0f, w = 190.0f;
    float y = 10.0f;
    float max_y = 286.0f;
    fb_u32 i;

    if (!reg || doc_idx >= reg->doc_count || !arena_mem || arena_cap < 8192U
        || !out_fplot || out_cap < 1024U) {
        return 0;
    }
    doc = &reg->docs[doc_idx];
    (void)fb_kv3_as_str(fb_kv3_get(doc->root, "summary"), &summary);
    diagrams = fb_kv3_get(doc->root, "diagrams");
    pkts = fb_kv3_get(doc->root, "packets");

    fb_arena_init(&arena, arena_mem, arena_cap);
    if (!fb_vec_begin(&b, &arena, 2100U, 2970U, medium, paper)) {
        return 0;
    }

    /* Outer A4 sheet frame */
    fb_vec_rect_stroke(&b, 6.0f, 6.0f, 198.0f, 285.0f, 0.0f, 0.40f, (fb_u8)FB_PLOT_PEN_INK, (fb_u8)FB_PLOT_DASH_SOLID);

    /* TX-02 Header Box */
    {
        float hdr_h = (doc->c_header.len > 0U) ? 20.0f : 14.5f;
        fb_vec_rect_stroke(&b, x0, y, w, hdr_h, 0.0f, 0.30f, (fb_u8)FB_PLOT_PEN_TEAL, (fb_u8)FB_PLOT_DASH_SOLID);
        fb_buf_init(&tb, tmp, (fb_u32)sizeof(tmp));
        fb_buf_puts(&tb, "FTBG SEMI // ");
        fb_buf_put_str(&tb, doc->id);
        fb_buf_puts(&tb, " // LAYER ");
        fb_buf_put_u32(&tb, doc->layer);
        fb_buf_puts(&tb, " // ");
        fb_buf_puts(&tb, status_label(doc->status));
        fb_buf_puts(&tb, " REV ");
        fb_buf_put_u32(&tb, doc->revision);
        draw_stroke_fit(&b, x0 + 3.5f, y + 2.8f, w - 7.0f, 2.9f, (fb_u8)FB_PLOT_PEN_TEAL, tb.data, tb.len);
        draw_stroke_fit(&b, x0 + 3.5f, y + 8.0f, w - 7.0f, 2.6f, (fb_u8)FB_PLOT_PEN_INK, doc->title.ptr, doc->title.len);
        if (doc->c_header.len > 0U) {
            fb_buf_init(&tb, tmp, (fb_u32)sizeof(tmp));
            fb_buf_puts(&tb, "ABI HEADER: sdk/board/");
            fb_buf_put_str(&tb, doc->c_header);
            fb_vec_dot_text(&b, x0 + 3.5f, y + 13.6f, 1U, (fb_u8)FB_PLOT_PEN_MUTED, tb.data, tb.len);
        }
        y += hdr_h + 4.0f;
    }

    /* Summary Prose Box */
    if (summary.len > 0U) {
        fb_u32 pos = 0U;
        fb_u32 line_no = 0U;
        float box_top = y;
        float ly = y + 2.4f;
        while (pos < summary.len && line_no < 8U) {
            fb_u32 end;
            while (pos < summary.len && (summary.ptr[pos] == ' ' || summary.ptr[pos] == '\r')) {
                pos += 1U;
            }
            if (pos >= summary.len) break;
            end = pos;
            while (end < summary.len && summary.ptr[end] != '\n' && (end - pos) < 80U) {
                end += 1U;
            }
            if (end < summary.len && summary.ptr[end] != '\n' && summary.ptr[end] != ' ') {
                fb_u32 sp = end;
                while (sp > pos && summary.ptr[sp] != ' ') {
                    sp -= 1U;
                }
                if (sp > pos) end = sp;
            }
            if (end > pos) {
                fb_vec_dot_text(&b, x0 + 3.0f, ly, 1U, (fb_u8)FB_PLOT_PEN_INK, summary.ptr + pos, end - pos);
                ly += 5.2f;
                line_no += 1U;
            }
            pos = (end < summary.len && (summary.ptr[end] == '\n' || summary.ptr[end] == ' ')) ? (end + 1U) : end;
        }
        if (line_no > 0U) {
            float bh = (ly - box_top) + 1.8f;
            fb_vec_rect_stroke(&b, x0, box_top, w, bh, 0.0f, 0.20f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
            y = box_top + bh + 4.0f;
        }
    }

    /* Contract Symbols & Wire Values Table */
    {
        float box_top = y;
        float ry = y + 7.2f;
        fb_u32 rows = 0U;
        fb_u32 max_rows = 22U;
        fb_vec_stroke_text(&b, x0 + 3.0f, y + 2.2f, 2.6f, (fb_u8)FB_PLOT_PEN_TEAL, "CONTRACT SYMBOLS & WIRE VALUES", 30U);
        for (i = 0U; i < reg->sym_count && rows < max_rows && ry + 5.2f < max_y - 48.0f; ++i) {
            const fb_std_sym_t *s = &reg->syms[i];
            fb_u32 pad;
            if (s->doc_idx != doc_idx) continue;
            fb_buf_init(&tb, tmp, (fb_u32)sizeof(tmp));
            fb_buf_put_str(&tb, s->name);
            pad = (s->name.len < 24U) ? (24U - s->name.len) : 1U;
            while (pad > 0U) { fb_buf_putc(&tb, ' '); pad -= 1U; }
            if (s->hex) fb_buf_put_hex_u32(&tb, s->value, (fb_u32)s->hex_digits);
            else fb_buf_put_u32(&tb, s->value);
            if (s->doc.len > 0U) {
                fb_u32 dmax = (tb.len < 81U) ? (81U - tb.len) : 0U;
                if (dmax > 4U) {
                    fb_u32 avail = dmax - 3U;
                    fb_buf_puts(&tb, " | ");
                    if (s->doc.len <= avail) {
                        fb_buf_putn(&tb, s->doc.ptr, s->doc.len);
                    } else if (avail > 3U) {
                        fb_buf_putn(&tb, s->doc.ptr, avail - 2U);
                        fb_buf_puts(&tb, "..");
                    }
                }
            }
            fb_vec_dot_text(&b, x0 + 3.0f, ry, 1U, (fb_u8)FB_PLOT_PEN_INK, tb.data, tb.len);
            ry += 5.1f;
            rows += 1U;
        }
        {
            float bh = (ry - box_top) + 2.2f;
            fb_vec_rect_stroke(&b, x0, box_top, w, bh, 0.0f, 0.22f, (fb_u8)FB_PLOT_PEN_INK, (fb_u8)FB_PLOT_DASH_SOLID);
            y = box_top + bh + 4.0f;
        }
    }

    /* Wire .fstd `diagrams` blocks (packet_layout & layer_dag) or fallback to `packets` */
    {
        fb_u32 emitted = 0U;
        if (diagrams && diagrams->kind == FB_KV_ARRAY) {
            const fb_kv_item_t *it;
            for (it = diagrams->arr_head; it && emitted < 3U && y + 22.0f <= max_y; it = it->next) {
                fb_str_t dkind = fb_str_make("", 0U);
                (void)fb_kv3_as_str(fb_kv3_get(it->val, "kind"), &dkind);
                if (fb_str_eq_cstr(dkind, "packet_layout")) {
                    fb_str_t pid;
                    if (fb_kv3_as_str(fb_kv3_get(it->val, "packet"), &pid)) {
                        const fb_kv_val_t *p = find_packet_by_id(doc->root, pid);
                        if (p) {
                            fb_diag_emit_packet_box(&b, x0, y, w, 22.0f, p);
                            y += 25.0f;
                            emitted += 1U;
                        }
                    }
                } else if (fb_str_eq_cstr(dkind, "layer_dag")) {
                    fb_str_t dtitle = fb_str_make("", 0U);
                    float dh = (y + 34.0f <= max_y) ? 32.0f : (max_y - y);
                    (void)fb_kv3_as_str(fb_kv3_get(it->val, "title"), &dtitle);
                    if (dh >= 20.0f) {
                        char tbuf[96];
                        fb_buf_t dtb;
                        fb_buf_init(&dtb, tbuf, (fb_u32)sizeof(tbuf));
                        if (dtitle.len > 0U) fb_buf_put_str(&dtb, dtitle);
                        fb_diag_emit_layer_dag_box(&b, x0, y, w, dh, reg, dtb.len > 0U ? dtb.data : (const char *)0);
                        y += dh + 3.0f;
                        emitted += 1U;
                    }
                }
            }
        }
        if (emitted == 0U && pkts && pkts->kind == FB_KV_ARRAY) {
            const fb_kv_item_t *it;
            for (it = pkts->arr_head; it && emitted < 3U && y + 22.0f <= max_y; it = it->next) {
                fb_diag_emit_packet_box(&b, x0, y, w, 22.0f, it->val);
                y += 25.0f;
                emitted += 1U;
            }
        }
    }

    return fb_vec_finish(&b, out_fplot, out_cap, out_len);
}

/* --- 2. ISO A3 2-Layer PCB Schematic + Component BOM (.fboard -> FGS1) --- */

static void draw_board_pcb(fb_vec_builder_t *b, float bx, float by, float bw_box, float bh_box, const fb_board_geom_t *board) {
    float bw, bh, sc, ox, oy;
    fb_u32 i, p;
    bw = (board->size_w > 1.0f) ? board->size_w : 180.0f;
    bh = (board->size_h > 1.0f) ? board->size_h : 120.0f;
    {
        float sx = (bw_box - 12.0f) / bw;
        float sy = (bh_box - 12.0f) / bh;
        sc = (sx < sy) ? sx : sy;
        if (sc > 2.0f) sc = 2.0f;
    }
    ox = bx + (bw_box - bw * sc) * 0.5f;
    oy = by + (bh_box - bh * sc) * 0.5f;

    /* PCB Edge.Cuts outline */
    fb_vec_rect_stroke(b, ox, oy, bw * sc, bh * sc, 1.5f, 0.48f, (fb_u8)FB_PLOT_PEN_INK, (fb_u8)FB_PLOT_DASH_SOLID);

    /* B.Cu (bottom layer) first, dashed steel blue */
    for (i = 0U; i < board->seg_count; ++i) {
        const fb_board_seg_geom_t *s = &board->segs[i];
        float sw = (s->domain == 3U) ? 0.40f : 0.22f;
        if (!s->is_bot || s->pt_count < 2U) continue;
        for (p = 0U; p + 1U < s->pt_count; ++p) {
            fb_u32 idx0 = (s->pt_offset + p) * 2U;
            fb_u32 idx1 = (s->pt_offset + p + 1U) * 2U;
            if (idx1 + 1U >= board->pt_count * 2U) break;
            fb_vec_line(b,
                ox + board->pts_xy[idx0] * sc, oy + board->pts_xy[idx0 + 1U] * sc,
                ox + board->pts_xy[idx1] * sc, oy + board->pts_xy[idx1 + 1U] * sc,
                sw, (fb_u8)FB_PLOT_PEN_BLUE, (fb_u8)FB_PLOT_DASH_HIDDEN);
        }
    }

    /* F.Cu (top layer) colored by electrical domain */
    for (i = 0U; i < board->seg_count; ++i) {
        const fb_board_seg_geom_t *s = &board->segs[i];
        fb_u8 pen = (fb_u8)FB_PLOT_PEN_TEAL;
        float sw = (s->domain == 3U) ? 0.46f : 0.26f;
        if (s->is_bot || s->pt_count < 2U) continue;
        if (s->domain == 1U) pen = (fb_u8)FB_PLOT_PEN_ORANGE;
        else if (s->domain == 2U) pen = (fb_u8)FB_PLOT_PEN_CRIMSON;
        for (p = 0U; p + 1U < s->pt_count; ++p) {
            fb_u32 idx0 = (s->pt_offset + p) * 2U;
            fb_u32 idx1 = (s->pt_offset + p + 1U) * 2U;
            if (idx1 + 1U >= board->pt_count * 2U) break;
            fb_vec_line(b,
                ox + board->pts_xy[idx0] * sc, oy + board->pts_xy[idx0 + 1U] * sc,
                ox + board->pts_xy[idx1] * sc, oy + board->pts_xy[idx1 + 1U] * sc,
                sw, pen, (fb_u8)FB_PLOT_DASH_SOLID);
        }
    }

    /* Plated through-hole vias */
    for (i = 0U; i < board->via_count; ++i) {
        float vx = ox + board->vias_xy[i * 2U] * sc;
        float vy = oy + board->vias_xy[i * 2U + 1U] * sc;
        float vr = 0.8f * sc;
        fb_vec_circle_fill(b, vx, vy, vr, (fb_u8)FB_PLOT_PEN_PAPER);
        fb_vec_circle_stroke(b, vx, vy, vr, 0.20f, (fb_u8)FB_PLOT_PEN_ORANGE, (fb_u8)FB_PLOT_DASH_SOLID);
    }

    /* Chip packages + pin-1 dots + collision-free silkscreen labels */
    for (i = 0U; i < board->chip_count; ++i) {
        const fb_board_chip_geom_t *c = &board->chips[i];
        float cx = ox + c->pos_x * sc;
        float cy = oy + c->pos_y * sc;
        float cw = c->size_w * sc;
        float ch = c->size_h * sc;
        float lx = ox + c->label_x * sc;
        float ly = oy + c->label_y * sc;

        fb_vec_rect_fill(b, cx - cw * 0.5f, cy - ch * 0.5f, cw, ch, 0.6f, (fb_u8)FB_PLOT_PEN_PAPER);
        fb_vec_rect_stroke(b, cx - cw * 0.5f, cy - ch * 0.5f, cw, ch, 0.6f, 0.34f, (fb_u8)FB_PLOT_PEN_INK, (fb_u8)FB_PLOT_DASH_SOLID);
        fb_vec_circle_fill(b, cx - cw * 0.5f + 1.8f, cy - ch * 0.5f + 1.8f, 0.6f, (fb_u8)FB_PLOT_PEN_CRIMSON);

        if (c->id && c->id[0] != '\0' && cw >= 14.0f && ch >= 8.0f) {
            fb_u32 idlen = fb_cstr_len(c->id);
            float tw = fb_vec_stroke_text_width(idlen, 2.4f);
            fb_vec_stroke_text(b, cx - tw * 0.5f, cy - 1.2f, 2.4f, (fb_u8)FB_PLOT_PEN_INK, c->id, idlen);
        }
        if (c->label && c->label[0] != '\0') {
            fb_u32 llen = fb_cstr_len(c->label);
            float lw = fb_vec_dot_text_width(llen, 1U);
            fb_vec_dot_text(b, lx - lw * 0.5f, ly - 2.2f, 1U, (fb_u8)FB_PLOT_PEN_MUTED, c->label, llen);
        }
    }
}

int fb_tex_plot_board(
    const fb_board_geom_t *board,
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
    char tmp[160];
    fb_buf_t tb;
    fb_u32 i;

    if (!board || !arena_mem || arena_cap < 8192U || !out_fplot || out_cap < 1024U) {
        return 0;
    }
    fb_arena_init(&arena, arena_mem, arena_cap);
    if (!fb_vec_begin(&b, &arena, 4200U, 2970U, medium, paper)) {
        return 0;
    }

    /* Outer A3 border */
    fb_vec_rect_stroke(&b, 8.0f, 8.0f, 404.0f, 281.0f, 0.0f, 0.42f, (fb_u8)FB_PLOT_PEN_INK, (fb_u8)FB_PLOT_DASH_SOLID);

    /* Top header bar */
    fb_vec_rect_stroke(&b, 12.0f, 12.0f, 396.0f, 16.0f, 0.0f, 0.30f, (fb_u8)FB_PLOT_PEN_TEAL, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_buf_init(&tb, tmp, (fb_u32)sizeof(tmp));
    fb_buf_puts(&tb, "FTBG SEMI // 2-LAYER PCB SCHEMATIC // ");
    fb_buf_puts(&tb, board->id ? board->id : "BOARD");
    if (board->title && board->title[0]) {
        fb_buf_puts(&tb, " - ");
        fb_buf_puts(&tb, board->title);
    }
    draw_stroke_fit(&b, 16.0f, 18.2f, 388.0f, 3.2f, (fb_u8)FB_PLOT_PEN_INK, tb.data, tb.len);

    /* Left PCB canvas box */
    fb_vec_rect_stroke(&b, 12.0f, 34.0f, 282.0f, 251.0f, 0.0f, 0.22f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
    draw_board_pcb(&b, 12.0f, 34.0f, 282.0f, 251.0f, board);

    /* Right Component BOM column */
    fb_vec_rect_stroke(&b, 300.0f, 34.0f, 108.0f, 251.0f, 0.0f, 0.30f, (fb_u8)FB_PLOT_PEN_INK, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_vec_stroke_text(&b, 304.0f, 38.0f, 2.8f, (fb_u8)FB_PLOT_PEN_TEAL, "COMPONENT BOM", 13U);
    fb_vec_line(&b, 300.0f, 44.0f, 408.0f, 44.0f, 0.24f, (fb_u8)FB_PLOT_PEN_TEAL, (fb_u8)FB_PLOT_DASH_SOLID);
    for (i = 0U; i < board->chip_count && i < 32U; ++i) {
        const fb_board_chip_geom_t *c = &board->chips[i];
        float ry = 48.0f + (float)i * 6.8f;
        fb_u32 max_c = 44U;
        if (ry + 5.0f > 282.0f) break;
        fb_buf_init(&tb, tmp, (fb_u32)sizeof(tmp));
        fb_buf_puts(&tb, c->id ? c->id : "?");
        fb_buf_puts(&tb, " [");
        fb_buf_puts(&tb, c->package ? c->package : "ic");
        fb_buf_puts(&tb, "] ");
        fb_buf_puts(&tb, c->kind ? c->kind : "");
        fb_vec_dot_text(&b, 304.0f, ry, 1U, (fb_u8)FB_PLOT_PEN_INK, tb.data, (tb.len <= max_c) ? tb.len : max_c);
    }

    return fb_vec_finish(&b, out_fplot, out_cap, out_len);
}

/* --- 3. Etched Shop Nameplate / Actuator Badge (-> FGS1) --- */

int fb_tex_plot_plate(
    const char *line1,
    const char *line2,
    fb_u8 accent_pen,
    fb_u8 paper,
    fb_u16 w_mm_x10,
    fb_u16 h_mm_x10,
    fb_u8 *arena_mem,
    fb_u32 arena_cap,
    fb_u8 *out_fplot,
    fb_u32 out_cap,
    fb_u32 *out_len
) {
    fb_arena_t arena;
    fb_vec_builder_t b;
    float wf = (float)w_mm_x10 * 0.1f;
    float hf = (float)h_mm_x10 * 0.1f;
    int has_l1 = (line1 && line1[0] != '\0');
    int has_l2 = (line2 && line2[0] != '\0');
    fb_u8 fg = (paper == (fb_u8)FB_PLOT_PAPER_PCB_DARK || paper == (fb_u8)FB_PLOT_PAPER_CLEAR)
        ? (fb_u8)FB_PLOT_PEN_SILK : (fb_u8)FB_PLOT_PEN_INK;
    fb_u32 l1len = has_l1 ? fb_cstr_len(line1) : 0U;
    fb_u32 l2len = has_l2 ? fb_cstr_len(line2) : 0U;
    float h1, h2;

    if (!arena_mem || arena_cap < 4096U || !out_fplot || out_cap < 512U
        || w_mm_x10 == 0U || h_mm_x10 == 0U) {
        return 0;
    }

    h1 = hf * (has_l2 ? 0.26f : 0.42f);
    h2 = hf * (has_l1 ? 0.20f : 0.44f);
    if (l1len > 0U) {
        float tw = fb_vec_stroke_text_width(l1len, h1);
        float avail = (wf > 8.0f) ? (wf - 8.0f) : (wf * 0.8f);
        if (tw > avail && tw > 0.01f) h1 = h1 * (avail / tw);
    }
    if (l2len > 0U) {
        float tw = fb_vec_stroke_text_width(l2len, h2);
        float avail = (wf > 8.0f) ? (wf - 8.0f) : (wf * 0.8f);
        if (tw > avail && tw > 0.01f) h2 = h2 * (avail / tw);
    }
    if (h1 < 1.4f) h1 = 1.4f;
    if (h2 < 1.4f) h2 = 1.4f;

    fb_arena_init(&arena, arena_mem, arena_cap);
    if (!fb_vec_begin(&b, &arena, (fb_u32)w_mm_x10, (fb_u32)h_mm_x10, (fb_u8)FB_PLOT_MED_ETCHED, paper)) {
        return 0;
    }

    if (has_l1) {
        float gap = has_l2 ? 2.0f : 0.0f;
        float total_h = h1 + (has_l2 ? (gap + h2) : 0.0f);
        float y0 = (hf - total_h) * 0.5f;
        fb_vec_rect_stroke(&b, 1.0f, 1.0f, wf - 2.0f, hf - 2.0f, 0.0f, 0.24f, fg, (fb_u8)FB_PLOT_DASH_SOLID);
        fb_vec_stroke_text(&b, 4.0f, y0, h1, fg, line1, l1len);
        if (has_l2) {
            fb_vec_stroke_text(&b, 4.0f, y0 + h1 + gap, h2, accent_pen & 7U, line2, l2len);
        }
    } else if (has_l2) {
        float tw = fb_vec_stroke_text_width(l2len, h2);
        fb_vec_stroke_text(&b, (wf - tw) * 0.5f, (hf - h2) * 0.5f, h2, accent_pen & 7U, line2, l2len);
    }

    return fb_vec_finish(&b, out_fplot, out_cap, out_len);
}

/* --- 4. Transparent Bright-White PCB Silkscreen Overlay (-> FGS1) --- */

int fb_tex_plot_pcb_silk(
    const fb_board_geom_t *board,
    fb_u8 *arena_mem,
    fb_u32 arena_cap,
    fb_u8 *out_fplot,
    fb_u32 out_cap,
    fb_u32 *out_len
) {
    fb_arena_t arena;
    fb_vec_builder_t b;
    float bw, bh;
    fb_u32 i;
    char hdr[96];
    fb_buf_t tb;

    if (!board || !arena_mem || arena_cap < 4096U || !out_fplot || out_cap < 512U) {
        return 0;
    }
    bw = (board->size_w > 1.0f) ? board->size_w : 180.0f;
    bh = (board->size_h > 1.0f) ? board->size_h : 120.0f;

    fb_arena_init(&arena, arena_mem, arena_cap);
    if (!fb_vec_begin(&b, &arena, umm10_f(bw), umm10_f(bh),
            (fb_u8)FB_PLOT_MED_ETCHED, (fb_u8)FB_PLOT_PAPER_CLEAR)) {
        return 0;
    }

    fb_vec_rect_stroke(&b, 1.5f, 1.5f, bw - 3.0f, bh - 3.0f, 0.0f, 0.40f, (fb_u8)FB_PLOT_PEN_SILK, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_buf_init(&tb, hdr, (fb_u32)sizeof(hdr));
    fb_buf_puts(&tb, "FTBG SEMI // ");
    fb_buf_puts(&tb, board->id ? board->id : "BOARD");
    fb_vec_stroke_text(&b, 4.0f, 3.5f, 3.6f, (fb_u8)FB_PLOT_PEN_SILK, tb.data, tb.len);

    for (i = 0U; i < board->chip_count; ++i) {
        const fb_board_chip_geom_t *c = &board->chips[i];
        const char *lbl = (c->label && c->label[0]) ? c->label : c->id;
        fb_u32 llen = fb_cstr_len(lbl);
        fb_vec_rect_stroke(&b,
            c->pos_x - c->size_w * 0.5f - 0.6f,
            c->pos_y - c->size_h * 0.5f - 0.6f,
            c->size_w + 1.2f, c->size_h + 1.2f,
            0.0f, 0.26f, (fb_u8)FB_PLOT_PEN_SILK, (fb_u8)FB_PLOT_DASH_SOLID);
        if (llen > 0U) {
            float lw = fb_vec_stroke_text_width(llen, 2.6f);
            fb_vec_stroke_text(&b, c->label_x - lw * 0.5f, c->label_y - 1.3f, 2.6f, (fb_u8)FB_PLOT_PEN_SILK, lbl, llen);
        }
    }

    return fb_vec_finish(&b, out_fplot, out_cap, out_len);
}

/* --- 5. Inline Wall Notice / Signage Emitter (Replaces Rust build_notice_fplot) --- */

static int notice_line_is_rule(const char *s, fb_u32 len) {
    fb_u32 i = 0U, e = len, cnt = 0U;
    while (i < e && (s[i] == ' ' || s[i] == '\t' || s[i] == '\r')) i += 1U;
    while (e > i && (s[e - 1U] == ' ' || s[e - 1U] == '\t' || s[e - 1U] == '\r')) e -= 1U;
    if (e - i < 4U) return 0;
    for (; i < e; ++i) {
        if (s[i] != '-' && s[i] != '=') return 0;
        cnt += 1U;
    }
    return cnt >= 4U;
}

static int notice_line_is_blank(const char *s, fb_u32 len) {
    fb_u32 i;
    for (i = 0U; i < len; ++i) {
        if (s[i] != ' ' && s[i] != '\t' && s[i] != '\r') return 0;
    }
    return 1;
}

int fb_tex_plot_notice(
    const char *title,
    const char *body,
    fb_u8 accent_pen,
    fb_u8 paper,
    fb_u8 medium,
    fb_u16 w_mm_x10,
    fb_u16 h_mm_x10,
    fb_u8 *arena_mem,
    fb_u32 arena_cap,
    fb_u8 *out_fplot,
    fb_u32 out_cap,
    fb_u32 *out_len
) {
    fb_arena_t arena;
    fb_vec_builder_t b;
    fb_u32 w10 = w_mm_x10, h10 = h_mm_x10;
    fb_u8 paper_id = (paper <= 5U) ? paper : 0U;
    fb_u8 medium_id = (medium <= 2U) ? medium : 0U;
    fb_u8 accent = accent_pen & 7U;
    fb_u8 text_pen = (paper_id == (fb_u8)FB_PLOT_PAPER_PCB_DARK) ? (fb_u8)FB_PLOT_PEN_SILK : (fb_u8)FB_PLOT_PEN_INK;
    fb_u8 header_text_pen = (accent == (fb_u8)FB_PLOT_PEN_PAPER || accent == (fb_u8)FB_PLOT_PEN_SILK)
        ? (fb_u8)FB_PLOT_PEN_INK : (fb_u8)FB_PLOT_PEN_SILK;
    float w_mm, h_mm, min_dim, margin, inner_w, inner_h, frame_w, pad_x, left_x, right_x, avail_w;
    float cursor_y;
    const char *t_ptr = title ? title : "";
    fb_u32 t_len;
    const char *b_ptr = body ? body : "";
    fb_u32 b_len;
    fb_str_t lines[64];
    fb_u32 line_cnt = 0U;
    int placard;
    fb_u32 i;

    if (!arena_mem || arena_cap < 8192U || !out_fplot || out_cap < 512U) {
        return 0;
    }
    if (w10 < 400U) w10 = 400U;
    if (w10 > 12000U) w10 = 12000U;
    if (h10 < 300U) h10 = 300U;
    if (h10 > 12000U) h10 = 12000U;

    /* Trim title */
    t_len = fb_cstr_len(t_ptr);
    while (t_len > 0U && (*t_ptr == ' ' || *t_ptr == '\t' || *t_ptr == '\r' || *t_ptr == '\n')) {
        t_ptr += 1;
        t_len -= 1U;
    }
    while (t_len > 0U && (t_ptr[t_len - 1U] == ' ' || t_ptr[t_len - 1U] == '\t'
        || t_ptr[t_len - 1U] == '\r' || t_ptr[t_len - 1U] == '\n')) {
        t_len -= 1U;
    }
    if (t_len > 120U) t_len = 120U;

    /* Split body into lines */
    b_len = fb_cstr_len(b_ptr);
    if (b_len > 0U) {
        fb_u32 p = 0U;
        while (p <= b_len && line_cnt < 64U) {
            fb_u32 start = p;
            fb_u32 len;
            while (p < b_len && b_ptr[p] != '\n') p += 1U;
            len = p - start;
            if (len > 0U && b_ptr[start + len - 1U] == '\r') len -= 1U;
            lines[line_cnt].ptr = b_ptr + start;
            lines[line_cnt].len = len;
            line_cnt += 1U;
            if (p >= b_len) break;
            p += 1U;
            if (p == b_len) break;
        }
    }

    /* Single-line etched signs are read at a distance. Fit the face
     * rather than imposing the document's typesetting point limits. */
    placard = medium_id == (fb_u8)FB_PLOT_MED_ETCHED && line_cnt == 1U;
    w_mm = (float)w10 * 0.1f;
    h_mm = (float)h10 * 0.1f;
    min_dim = (w_mm < h_mm) ? w_mm : h_mm;
    margin = min_dim * 0.032f;
    if (margin < 3.6f) margin = 3.6f;
    if (margin > 9.0f) margin = 9.0f;
    inner_w = w_mm - margin * 2.0f;
    inner_h = h_mm - margin * 2.0f;
    frame_w = min_dim * 0.0022f;
    if (frame_w < 0.28f) frame_w = 0.28f;
    if (frame_w > 0.75f) frame_w = 0.75f;

    pad_x = inner_w * 0.042f;
    if (pad_x < 4.0f) pad_x = 4.0f;
    if (pad_x > 12.0f) pad_x = 12.0f;
    left_x = margin + pad_x;
    right_x = margin + inner_w - pad_x;
    avail_w = inner_w - pad_x * 2.0f;
    if (avail_w < 12.0f) avail_w = 12.0f;

    fb_arena_init(&arena, arena_mem, arena_cap);
    if (!fb_vec_begin(&b, &arena, w10, h10, medium_id, paper_id)) {
        return 0;
    }

    /* Outer architectural frame */
    fb_vec_rect_stroke(&b, margin, margin, inner_w, inner_h, 0.0f, frame_w, text_pen, (fb_u8)FB_PLOT_DASH_SOLID);

    {
        float top_off = inner_h * 0.06f;
        if (top_off < 3.2f) top_off = 3.2f;
        if (top_off > 9.0f) top_off = 9.0f;
        cursor_y = margin + top_off;
    }

    if (t_len > 0U) {
        float hdr_h = (line_cnt == 0U) ? inner_h : (inner_h * 0.21f);
        float max_h_w, max_h_h, title_h, title_y, gap;
        if (line_cnt > 0U) {
            if (hdr_h < 15.0f) hdr_h = 15.0f;
            if (placard) hdr_h = inner_h * 0.28f;
            else if (hdr_h > 42.0f) hdr_h = 42.0f;
        }
        fb_vec_rect_fill(&b, margin, margin, inner_w, hdr_h, 0.0f, accent);
        /* Exact ISO-3098 advance width from fb_vec_stroke_text_width (zero drift!) */
        max_h_w = avail_w / fb_vec_stroke_text_width(t_len, 1.0f);
        max_h_h = hdr_h * (placard ? 0.63f : 0.50f);
        title_h = (max_h_w < max_h_h) ? max_h_w : max_h_h;
        if (title_h < 2.4f) title_h = 2.4f;
        if (!placard && title_h > 22.0f) title_h = 22.0f;
        title_y = margin + (hdr_h - title_h) * 0.5f;
        fb_vec_stroke_text(&b, left_x, title_y, title_h, header_text_pen, t_ptr, t_len);
        gap = inner_h * 0.055f;
        if (gap < 4.0f) gap = 4.0f;
        if (gap > 11.0f) gap = 11.0f;
        cursor_y = margin + hdr_h + gap;
    }

    if (line_cnt > 0U) {
        float bottom_pad = inner_h * 0.055f;
        float avail_h;
        if (bottom_pad < 3.6f) bottom_pad = 3.6f;
        if (bottom_pad > 9.6f) bottom_pad = 9.6f;
        avail_h = (h_mm - margin - bottom_pad) - cursor_y;
        if (avail_h < 8.0f) avail_h = 8.0f;

        if (medium_id == (fb_u8)FB_PLOT_MED_DOT_MATRIX) {
            fb_u32 max_cols = 1U;
            fb_u8 sc = 2U;
            float line_step, max_y;
            fb_u32 max_chars_fit;
            for (i = 0U; i < line_cnt; ++i) {
                if (!notice_line_is_rule(lines[i].ptr, lines[i].len) && lines[i].len > max_cols) {
                    max_cols = lines[i].len;
                }
            }
            if (fb_vec_dot_text_width(max_cols, 2U) > avail_w
                || (float)line_cnt * 9.8f > avail_h) {
                sc = 1U;
            }
            line_step = (sc >= 2U) ? 9.8f : 5.2f;
            max_chars_fit = (fb_u32)(avail_w / fb_vec_dot_text_width(1U, sc));
            if (max_chars_fit < 4U) max_chars_fit = 4U;
            max_y = h_mm - margin - bottom_pad;

            for (i = 0U; i < line_cnt; ++i) {
                if (cursor_y > max_y) break;
                if (notice_line_is_rule(lines[i].ptr, lines[i].len)) {
                    float ry = cursor_y + line_step * 0.33f;
                    fb_vec_line(&b, left_x, ry, right_x, ry, 0.25f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
                    cursor_y += line_step * 0.67f;
                    continue;
                }
                if (lines[i].len > 0U) {
                    fb_u32 blen = (lines[i].len <= max_chars_fit) ? lines[i].len : max_chars_fit;
                    if (blen > 200U) blen = 200U;
                    fb_vec_dot_text(&b, left_x, cursor_y, sc, text_pen, lines[i].ptr, blen);
                }
                cursor_y += line_step;
            }
        } else {
            fb_u32 max_cols = 1U;
            float eff_rows = 0.0f;
            float line_ratio = 1.56f;
            float max_h_w, max_h_h, body_h, step_f, block_h, extra_y, y_f;
            for (i = 0U; i < line_cnt; ++i) {
                if (notice_line_is_rule(lines[i].ptr, lines[i].len)
                    || notice_line_is_blank(lines[i].ptr, lines[i].len)) {
                    eff_rows += 0.55f;
                } else {
                    eff_rows += 1.0f;
                    if (lines[i].len > max_cols) max_cols = lines[i].len;
                }
            }
            if (eff_rows < 1.0f) eff_rows = 1.0f;
            max_h_w = avail_w / fb_vec_stroke_text_width(max_cols, 1.0f);
            max_h_h = avail_h / (eff_rows * line_ratio);
            body_h = (max_h_w < max_h_h) ? max_h_w : max_h_h;
            if (body_h < 2.2f) body_h = 2.2f;
            if (!placard && body_h > 21.0f) body_h = 21.0f;
            step_f = body_h * line_ratio;
            block_h = eff_rows * step_f - (step_f - body_h);
            extra_y = (avail_h - block_h) * (placard ? 0.50f : 0.42f);
            if (extra_y < 0.0f) extra_y = 0.0f;
            y_f = cursor_y + extra_y;

            for (i = 0U; i < line_cnt; ++i) {
                if (notice_line_is_rule(lines[i].ptr, lines[i].len)) {
                    float ry = y_f + body_h * 0.28f;
                    fb_vec_line(&b, left_x, ry, right_x, ry, 0.22f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
                    y_f += step_f * 0.55f;
                    continue;
                }
                if (notice_line_is_blank(lines[i].ptr, lines[i].len)) {
                    y_f += step_f * 0.55f;
                    continue;
                }
                {
                    fb_u32 blen = (lines[i].len <= 200U) ? lines[i].len : 200U;
                    float x = placard ? (w_mm - fb_vec_stroke_text_width(blen, body_h)) * 0.5f : left_x;
                    fb_vec_stroke_text(&b, x, y_f, body_h, text_pen, lines[i].ptr, blen);
                }
                y_f += step_f;
            }
        }
    }

    return fb_vec_finish(&b, out_fplot, out_cap, out_len);
}
