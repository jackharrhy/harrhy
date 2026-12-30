/*
 * fb_diag.c - Strict ISO C89 Standalone Technical Diagram Compiler (.fdiag -> FGS1)
 *
 * Compiles `wire`, `block`, and `state` diagrams plus `.fstd` embedded packet
 * rulers and layer DAGs into canonical `FGS1` quadratic-Bezier vector slabs.
 * Zero malloc, zero globals, caller-supplied `fb_arena_t`, fail closed on overflow.
 */
#include "fb_diag.h"

/* --- Error & Parsing Helpers --- */

static void diag_err(char *err_buf, fb_u32 err_cap, const char *msg) {
    fb_buf_t b;
    if (!err_buf || err_cap == 0U) return;
    fb_buf_init(&b, err_buf, err_cap);
    fb_buf_puts(&b, msg ? msg : "diagram error");
}

static fb_u8 parse_paper(const fb_kv_val_t *v) {
    fb_str_t s;
    if (!fb_kv3_as_str(v, &s)) return (fb_u8)FB_PLOT_PAPER_BOND;
    if (fb_str_eq_cstr(s, "vellum")) return (fb_u8)FB_PLOT_PAPER_VELLUM;
    if (fb_str_eq_cstr(s, "fanfold")) return (fb_u8)FB_PLOT_PAPER_FANFOLD;
    if (fb_str_eq_cstr(s, "anodized_al") || fb_str_eq_cstr(s, "aluminum")) return (fb_u8)FB_PLOT_PAPER_ALUMINUM;
    if (fb_str_eq_cstr(s, "pcb_dark")) return (fb_u8)FB_PLOT_PAPER_PCB_DARK;
    if (fb_str_eq_cstr(s, "clear")) return (fb_u8)FB_PLOT_PAPER_CLEAR;
    return (fb_u8)FB_PLOT_PAPER_BOND;
}

static fb_u8 parse_pen(const fb_kv_val_t *v, fb_u8 fallback) {
    fb_str_t s;
    if (!fb_kv3_as_str(v, &s)) return fallback;
    if (fb_str_eq_cstr(s, "ink")) return (fb_u8)FB_PLOT_PEN_INK;
    if (fb_str_eq_cstr(s, "teal")) return (fb_u8)FB_PLOT_PEN_TEAL;
    if (fb_str_eq_cstr(s, "blue")) return (fb_u8)FB_PLOT_PEN_BLUE;
    if (fb_str_eq_cstr(s, "crimson")) return (fb_u8)FB_PLOT_PEN_CRIMSON;
    if (fb_str_eq_cstr(s, "muted")) return (fb_u8)FB_PLOT_PEN_MUTED;
    if (fb_str_eq_cstr(s, "orange")) return (fb_u8)FB_PLOT_PEN_ORANGE;
    if (fb_str_eq_cstr(s, "silk")) return (fb_u8)FB_PLOT_PEN_SILK;
    return fallback;
}

static fb_u8 parse_edge_style(const fb_kv_val_t *v) {
    fb_str_t s;
    if (!fb_kv3_as_str(v, &s)) return 0U; /* 0=solid, 1=dashed, 2=bus */
    if (fb_str_eq_cstr(s, "dashed")) return 1U;
    if (fb_str_eq_cstr(s, "bus")) return 2U;
    return 0U;
}

static int check_label_len(fb_str_t s, char *err_buf, fb_u32 err_cap) {
    if (s.len > FB_DIAG_MAX_LABEL) {
        diag_err(err_buf, err_cap, "diagram label exceeds FB_DIAG_MAX_LABEL (96)");
        return 0;
    }
    return 1;
}

/* --- Shared TX-02 Drafting Primitives --- */

static void draw_arrow_head(
    fb_vec_builder_t *b,
    float tip_x, float tip_y,
    float dir_x, float dir_y,
    float len, float half_w,
    fb_u8 pen
) {
    float pts[6];
    float base_x = tip_x - dir_x * len;
    float base_y = tip_y - dir_y * len;
    float nx = -dir_y * half_w;
    float ny = dir_x * half_w;
    pts[0] = tip_x;        pts[1] = tip_y;
    pts[2] = base_x + nx;  pts[3] = base_y + ny;
    pts[4] = base_x - nx;  pts[5] = base_y - ny;
    fb_vec_poly_fill(b, pts, 3U, pen);
}

static void draw_hatched_rect(
    fb_vec_builder_t *b,
    float x, float y, float w, float h,
    fb_u8 hatch_pen
) {
    fb_u32 cid = fb_vec_add_clip(b, x, y, x + w, y + h);
    float span = w + h;
    float step = 3.2f;
    float d;
    if (cid == 0U) return;
    fb_vec_set_clip(b, cid);
    for (d = -h; d <= span; d += step) {
        fb_vec_line(b, x + d, y, x + d + h, y + h, 0.14f, hatch_pen, (fb_u8)FB_PLOT_DASH_SOLID);
    }
    fb_vec_set_clip(b, 0U);
}

static void draw_centered_stroke_fit(
    fb_vec_builder_t *b,
    float cx, float cy,
    float max_w, float max_h,
    fb_u8 pen,
    fb_str_t text
) {
    float cap_h, tw;
    fb_u32 draw_len = text.len;
    if (draw_len == 0U || max_w <= 1.0f || max_h <= 0.8f) return;
    cap_h = max_h;
    tw = fb_vec_stroke_text_width(draw_len, cap_h);
    if (tw > max_w) {
        cap_h = cap_h * (max_w / tw);
        if (cap_h < 1.15f) {
            cap_h = 1.15f;
            {
                float cw = fb_vec_stroke_text_width(1U, cap_h);
                fb_u32 fit = (cw > 0.01f) ? (fb_u32)(max_w / cw) : 1U;
                if (fit < draw_len) draw_len = fit;
            }
        }
        tw = fb_vec_stroke_text_width(draw_len, cap_h);
    }
    fb_vec_stroke_text(b, cx - tw * 0.5f, cy - cap_h * 0.5f, cap_h, pen, text.ptr, draw_len);
}

static void draw_centered_dot_fit(
    fb_vec_builder_t *b,
    float cx, float cy,
    float max_w,
    fb_u8 pen,
    fb_str_t text
) {
    float cw = fb_vec_dot_text_width(1U, 1U);
    float ch = fb_vec_dot_text_height(1U);
    fb_u32 max_chars, draw_len;
    float tw;
    if (text.len == 0U || max_w < cw) return;
    max_chars = (fb_u32)(max_w / cw);
    draw_len = (text.len <= max_chars) ? text.len : max_chars;
    tw = fb_vec_dot_text_width(draw_len, 1U);
    fb_vec_dot_text(b, cx - tw * 0.5f, cy - ch * 0.5f, 1U, pen, text.ptr, draw_len);
}

static void draw_sheet_frame(
    fb_vec_builder_t *b,
    float w_mm, float h_mm,
    fb_str_t id, fb_str_t title, fb_str_t subtitle,
    const char *kind_tag
) {
    char hdr[160];
    fb_buf_t tb;
    fb_vec_rect_stroke(b, 7.0f, 7.0f, w_mm - 14.0f, h_mm - 14.0f, 0.0f, 0.44f, (fb_u8)FB_PLOT_PEN_INK, (fb_u8)FB_PLOT_DASH_SOLID);
    fb_vec_rect_stroke(b, 8.6f, 8.6f, w_mm - 17.2f, h_mm - 17.2f, 0.0f, 0.16f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);

    /* TX-02 top header band */
    fb_vec_rect_fill(b, 8.6f, 8.6f, 3.2f, 15.0f, 0.0f, (fb_u8)FB_PLOT_PEN_TEAL);
    fb_vec_line(b, 8.6f, 23.6f, w_mm - 8.6f, 23.6f, 0.34f, (fb_u8)FB_PLOT_PEN_TEAL, (fb_u8)FB_PLOT_DASH_SOLID);

    fb_buf_init(&tb, hdr, (fb_u32)sizeof(hdr));
    fb_buf_puts(&tb, "FTBG SEMI // ");
    fb_buf_puts(&tb, kind_tag);
    fb_buf_puts(&tb, " // ");
    fb_buf_put_str(&tb, id);
    fb_vec_stroke_text(b, 14.0f, 10.6f, 2.5f, (fb_u8)FB_PLOT_PEN_TEAL, tb.data, tb.len);

    {
        float avail = w_mm - 28.0f;
        float cap = 3.6f;
        float tw = fb_vec_stroke_text_width(title.len, cap);
        if (tw > avail && tw > 0.1f) {
            cap = cap * (avail / tw);
            if (cap < 2.0f) cap = 2.0f;
        }
        fb_vec_stroke_text(b, 14.0f, 14.8f, cap, (fb_u8)FB_PLOT_PEN_INK, title.ptr, title.len);
    }
    if (subtitle.len > 0U) {
        float cw = fb_vec_dot_text_width(1U, 1U);
        fb_u32 max_c = (fb_u32)((w_mm - 28.0f) / cw);
        fb_u32 slen = (subtitle.len <= max_c) ? subtitle.len : max_c;
        fb_vec_dot_text(b, 14.0f, 19.2f, 1U, (fb_u8)FB_PLOT_PEN_MUTED, subtitle.ptr, slen);
    }
}

/* --- Kind 1: "wire" Multi-Row Bit/Byte Packet Diagram --- */

typedef struct {
    fb_str_t name;
    fb_str_t note;
    fb_u32 offset_bits;
    fb_u32 bits;
    fb_u8 kind;   /* 0=data, 1=reserved, 2=pad, 3=const, 4=accent */
    fb_u8 accent;
} wire_field_t;

static int compile_wire(
    const fb_kv_val_t *root,
    fb_arena_t *arena,
    fb_vec_builder_t *b,
    float w_mm, float h_mm,
    char *err_buf, fb_u32 err_cap
) {
    fb_u32 bpr = 32U;
    const fb_kv_val_t *f_arr = fb_kv3_get(root, "fields");
    const fb_kv_item_t *it;
    wire_field_t *fields;
    fb_u32 fcount = 0U;
    fb_u32 bit_cursor = 0U;
    fb_u32 total_bits = 0U;
    fb_u32 num_rows, r, i;
    int has_notes = 0;
    float table_x, table_y, table_w, row_h, bit_w;
    float notes_x, notes_w;

    if (fb_kv3_as_u32(fb_kv3_get(root, "bits_per_row"), &bpr)) {
        if (bpr != 32U && bpr != 64U) {
            diag_err(err_buf, err_cap, "wire bits_per_row must be 32 or 64");
            return 0;
        }
    }
    if (!f_arr || f_arr->kind != FB_KV_ARRAY || f_arr->count == 0U) {
        diag_err(err_buf, err_cap, "wire diagram requires non-empty fields array");
        return 0;
    }
    if (f_arr->count > FB_DIAG_MAX_ITEMS) {
        diag_err(err_buf, err_cap, "wire fields exceed FB_DIAG_MAX_ITEMS (64)");
        return 0;
    }

    fields = (wire_field_t *)fb_arena_alloc_zero(arena, f_arr->count * (fb_u32)sizeof(wire_field_t));
    if (!fields) {
        diag_err(err_buf, err_cap, "arena overflow allocating wire fields");
        return 0;
    }

    for (it = f_arr->arr_head; it; it = it->next) {
        const fb_kv_val_t *fv = it->val;
        wire_field_t *wf = &fields[fcount];
        fb_str_t fk;
        fb_u32 ob = 0U;
        if (!fb_kv3_as_str(fb_kv3_get(fv, "name"), &wf->name)) {
            diag_err(err_buf, err_cap, "wire field missing name");
            return 0;
        }
        if (!check_label_len(wf->name, err_buf, err_cap)) return 0;
        if (!fb_kv3_as_u32(fb_kv3_get(fv, "bits"), &wf->bits) || wf->bits == 0U) {
            diag_err(err_buf, err_cap, "wire field requires bits >= 1");
            return 0;
        }
        if (fb_kv3_as_u32(fb_kv3_get(fv, "offset_bits"), &ob)) {
            wf->offset_bits = ob;
        } else {
            wf->offset_bits = bit_cursor;
        }
        bit_cursor = wf->offset_bits + wf->bits;
        if (bit_cursor > total_bits) total_bits = bit_cursor;

        wf->kind = 0U;
        if (fb_kv3_as_str(fb_kv3_get(fv, "kind"), &fk)) {
            if (fb_str_eq_cstr(fk, "reserved")) wf->kind = 1U;
            else if (fb_str_eq_cstr(fk, "pad")) wf->kind = 2U;
            else if (fb_str_eq_cstr(fk, "const")) wf->kind = 3U;
            else if (fb_str_eq_cstr(fk, "accent")) wf->kind = 4U;
        }
        wf->accent = parse_pen(fb_kv3_get(fv, "accent"),
            (wf->kind == 4U) ? (fb_u8)FB_PLOT_PEN_TEAL :
            ((wf->kind == 3U) ? (fb_u8)FB_PLOT_PEN_ORANGE : (fb_u8)FB_PLOT_PEN_INK));
        wf->note = fb_str_make("", 0U);
        if (fb_kv3_as_str(fb_kv3_get(fv, "note"), &wf->note) && wf->note.len > 0U) {
            if (!check_label_len(wf->note, err_buf, err_cap)) return 0;
            has_notes = 1;
        }
        fcount += 1U;
    }

    num_rows = (total_bits + bpr - 1U) / bpr;
    if (num_rows == 0U) num_rows = 1U;

    notes_w = has_notes ? 68.0f : 0.0f;
    table_x = 30.0f;
    table_y = 36.0f;
    table_w = w_mm - table_x - 14.0f - (has_notes ? (notes_w + 6.0f) : 0.0f);
    notes_x = table_x + table_w + 6.0f;
    if (table_w < 60.0f) table_w = 60.0f;
    bit_w = table_w / (float)bpr;
    row_h = (h_mm - table_y - 16.0f) / (float)num_rows;
    if (row_h > 22.0f) row_h = 22.0f;
    if (row_h < 10.0f) row_h = 10.0f;

    /* Bit ruler header ticks */
    {
        fb_u32 step = (bpr == 64U) ? 8U : 4U;
        fb_u32 bit;
        char num[16];
        fb_buf_t nb;
        fb_vec_line(b, table_x, table_y - 1.5f, table_x + table_w, table_y - 1.5f, 0.22f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
        for (bit = 0U; bit <= bpr; bit += step) {
            float tx = table_x + (float)bit * bit_w;
            fb_vec_line(b, tx, table_y - 3.0f, tx, table_y - 1.5f, 0.20f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
            if (bit < bpr) {
                fb_buf_init(&nb, num, (fb_u32)sizeof(num));
                fb_buf_put_u32(&nb, bit);
                fb_vec_dot_text(b, tx + 0.4f, table_y - 7.8f, 1U, (fb_u8)FB_PLOT_PEN_MUTED, nb.data, nb.len);
            }
        }
    }

    /* Row frames and +0xNN byte-offset margins */
    for (r = 0U; r < num_rows; ++r) {
        float ry = table_y + (float)r * row_h;
        char off_s[16];
        fb_buf_t ob;
        fb_buf_init(&ob, off_s, (fb_u32)sizeof(off_s));
        fb_buf_putc(&ob, '+');
        fb_buf_put_hex_u32(&ob, (r * bpr) / 8U, 2U);
        fb_vec_dot_text(b, 12.5f, ry + row_h * 0.5f - 2.2f, 1U, (fb_u8)FB_PLOT_PEN_TEAL, ob.data, ob.len);
        fb_vec_rect_stroke(b, table_x, ry, table_w, row_h, 0.0f, 0.24f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
    }

    /* Field cells (splitting cleanly across row boundaries) */
    for (i = 0U; i < fcount; ++i) {
        const wire_field_t *wf = &fields[i];
        fb_u32 cur = wf->offset_bits;
        fb_u32 end = wf->offset_bits + wf->bits;
        while (cur < end) {
            fb_u32 row = cur / bpr;
            fb_u32 col = cur % bpr;
            fb_u32 row_end = (row + 1U) * bpr;
            fb_u32 seg_end = (end < row_end) ? end : row_end;
            fb_u32 seg_bits = seg_end - cur;
            float cx = table_x + (float)col * bit_w;
            float cy = table_y + (float)row * row_h;
            float cw = (float)seg_bits * bit_w;

            if (wf->kind == 1U || wf->kind == 2U) {
                draw_hatched_rect(b, cx, cy, cw, row_h, (fb_u8)FB_PLOT_PEN_MUTED);
            }
            fb_vec_rect_stroke(b, cx, cy, cw, row_h, 0.0f, 0.34f, wf->accent, (fb_u8)FB_PLOT_DASH_SOLID);
            if (cur == wf->offset_bits || seg_bits >= 8U) {
                if (cw >= 12.0f) {
                    draw_centered_stroke_fit(b, cx + cw * 0.5f, cy + row_h * 0.5f, cw - 2.4f, 3.0f, wf->accent, wf->name);
                } else {
                    draw_centered_dot_fit(b, cx + cw * 0.5f, cy + row_h * 0.5f, cw - 1.0f, wf->accent, wf->name);
                }
            }
            cur = seg_end;
        }
    }

    /* Optional right-column field notes */
    if (has_notes) {
        float ny = table_y;
        float nh = h_mm - table_y - 14.0f;
        float cursor_y = ny + 9.0f;
        fb_vec_rect_stroke(b, notes_x, ny, notes_w, nh, 0.0f, 0.28f, (fb_u8)FB_PLOT_PEN_INK, (fb_u8)FB_PLOT_DASH_SOLID);
        fb_vec_stroke_text(b, notes_x + 3.0f, ny + 2.5f, 2.6f, (fb_u8)FB_PLOT_PEN_TEAL, "FIELD NOTES", 11U);
        fb_vec_line(b, notes_x, ny + 7.0f, notes_x + notes_w, ny + 7.0f, 0.22f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
        for (i = 0U; i < fcount && cursor_y + 6.0f < ny + nh; ++i) {
            char line[160];
            fb_buf_t lb;
            float cw = fb_vec_dot_text_width(1U, 1U);
            fb_u32 max_c = (fb_u32)((notes_w - 6.0f) / cw);
            if (fields[i].note.len == 0U) continue;
            fb_buf_init(&lb, line, (fb_u32)sizeof(line));
            fb_buf_put_str(&lb, fields[i].name);
            fb_buf_puts(&lb, ": ");
            fb_buf_put_str(&lb, fields[i].note);
            fb_vec_dot_text(b, notes_x + 3.0f, cursor_y, 1U, (fb_u8)FB_PLOT_PEN_INK,
                lb.data, (lb.len <= max_c) ? lb.len : max_c);
            cursor_y += 5.8f;
        }
    }

    return 1;
}

/* --- Kind 2: "block" Layered Architecture Diagram with Manhattan Bus Routing --- */

typedef struct {
    fb_str_t id;
    fb_str_t title;
    fb_u8 accent;
    fb_u32 node_count;
    float x, y, w, h;
} block_layer_t;

typedef struct {
    fb_str_t id;
    fb_str_t label;
    fb_u8 side; /* 0=n, 1=s, 2=e, 3=w */
    float ax, ay;
} block_port_t;

typedef struct {
    fb_str_t id;
    fb_str_t label;
    fb_str_t sublabel;
    fb_u32 layer_idx;
    fb_u32 slot_idx;
    fb_u8 accent;
    fb_u32 port_count;
    block_port_t ports[FB_DIAG_MAX_PORTS];
    float x, y, w, h;
} block_node_t;

typedef struct {
    fb_u32 from_idx;
    fb_u32 to_idx;
    fb_i32 from_port;
    fb_i32 to_port;
    fb_str_t label;
    fb_u8 style;
    fb_u8 accent;
    int bidir;
} block_edge_t;

static int find_layer(const block_layer_t *layers, fb_u32 count, fb_str_t id) {
    fb_u32 i;
    for (i = 0U; i < count; ++i) {
        if (fb_str_eq(layers[i].id, id)) return (int)i;
    }
    return -1;
}

static int find_block_node(const block_node_t *nodes, fb_u32 count, fb_str_t id) {
    fb_u32 i;
    for (i = 0U; i < count; ++i) {
        if (fb_str_eq(nodes[i].id, id)) return (int)i;
    }
    return -1;
}

static int find_node_port(const block_node_t *n, fb_str_t id) {
    fb_u32 i;
    for (i = 0U; i < n->port_count; ++i) {
        if (fb_str_eq(n->ports[i].id, id)) return (int)i;
    }
    return -1;
}

static int compile_block(
    const fb_kv_val_t *root,
    fb_arena_t *arena,
    fb_vec_builder_t *b,
    float w_mm, float h_mm,
    char *err_buf, fb_u32 err_cap
) {
    const fb_kv_val_t *l_arr = fb_kv3_get(root, "layers");
    const fb_kv_val_t *n_arr = fb_kv3_get(root, "nodes");
    const fb_kv_val_t *e_arr = fb_kv3_get(root, "edges");
    const fb_kv_item_t *it;
    fb_str_t dir_s;
    int is_lr = 0;
    block_layer_t *layers;
    block_node_t *nodes;
    block_edge_t *edges = (block_edge_t *)0;
    fb_u32 lcount = 0U, ncount = 0U, ecount = 0U;
    fb_u32 i, li;
    float area_x = 13.0f, area_y = 28.0f;
    float area_w = w_mm - 26.0f, area_h = h_mm - 39.0f;

    if (fb_kv3_as_str(fb_kv3_get(root, "direction"), &dir_s) && fb_str_eq_cstr(dir_s, "lr")) {
        is_lr = 1;
    }
    if (!n_arr || n_arr->kind != FB_KV_ARRAY || n_arr->count == 0U) {
        diag_err(err_buf, err_cap, "block diagram requires non-empty nodes array");
        return 0;
    }
    if (n_arr->count > FB_DIAG_MAX_ITEMS) {
        diag_err(err_buf, err_cap, "block nodes exceed FB_DIAG_MAX_ITEMS (64)");
        return 0;
    }
    if (l_arr && l_arr->kind == FB_KV_ARRAY && l_arr->count > FB_DIAG_MAX_LAYERS) {
        diag_err(err_buf, err_cap, "block layers exceed FB_DIAG_MAX_LAYERS (16)");
        return 0;
    }
    if (e_arr && e_arr->kind == FB_KV_ARRAY && e_arr->count > FB_DIAG_MAX_EDGES) {
        diag_err(err_buf, err_cap, "block edges exceed FB_DIAG_MAX_EDGES (128)");
        return 0;
    }

    {
        fb_u32 lalloc = (l_arr && l_arr->kind == FB_KV_ARRAY && l_arr->count > 0U) ? l_arr->count : 1U;
        layers = (block_layer_t *)fb_arena_alloc_zero(arena, lalloc * (fb_u32)sizeof(block_layer_t));
        nodes = (block_node_t *)fb_arena_alloc_zero(arena, n_arr->count * (fb_u32)sizeof(block_node_t));
        if (!layers || !nodes) {
            diag_err(err_buf, err_cap, "arena overflow allocating block diagram");
            return 0;
        }
        if (e_arr && e_arr->kind == FB_KV_ARRAY && e_arr->count > 0U) {
            edges = (block_edge_t *)fb_arena_alloc_zero(arena, e_arr->count * (fb_u32)sizeof(block_edge_t));
            if (!edges) {
                diag_err(err_buf, err_cap, "arena overflow allocating block edges");
                return 0;
            }
        }
    }

    if (l_arr && l_arr->kind == FB_KV_ARRAY && l_arr->count > 0U) {
        for (it = l_arr->arr_head; it; it = it->next) {
            block_layer_t *ly = &layers[lcount];
            if (!fb_kv3_as_str(fb_kv3_get(it->val, "id"), &ly->id)
                || !fb_kv3_as_str(fb_kv3_get(it->val, "title"), &ly->title)) {
                diag_err(err_buf, err_cap, "block layer missing id or title");
                return 0;
            }
            if (!check_label_len(ly->title, err_buf, err_cap)) return 0;
            if (find_layer(layers, lcount, ly->id) >= 0) {
                diag_err(err_buf, err_cap, "duplicate block layer id");
                return 0;
            }
            ly->accent = parse_pen(fb_kv3_get(it->val, "accent"), (fb_u8)FB_PLOT_PEN_TEAL);
            lcount += 1U;
        }
    } else {
        layers[0].id = fb_str_make("default", 7U);
        layers[0].title = fb_str_make("", 0U);
        layers[0].accent = (fb_u8)FB_PLOT_PEN_MUTED;
        lcount = 1U;
    }

    for (it = n_arr->arr_head; it; it = it->next) {
        const fb_kv_val_t *nv = it->val;
        block_node_t *nd = &nodes[ncount];
        fb_str_t lid;
        const fb_kv_val_t *parr;
        if (!fb_kv3_as_str(fb_kv3_get(nv, "id"), &nd->id)
            || !fb_kv3_as_str(fb_kv3_get(nv, "label"), &nd->label)) {
            diag_err(err_buf, err_cap, "block node missing id or label");
            return 0;
        }
        if (!check_label_len(nd->label, err_buf, err_cap)) return 0;
        if (find_block_node(nodes, ncount, nd->id) >= 0) {
            diag_err(err_buf, err_cap, "duplicate block node id");
            return 0;
        }
        nd->sublabel = fb_str_make("", 0U);
        if (fb_kv3_as_str(fb_kv3_get(nv, "sublabel"), &nd->sublabel)) {
            if (!check_label_len(nd->sublabel, err_buf, err_cap)) return 0;
        }
        if (fb_kv3_as_str(fb_kv3_get(nv, "layer"), &lid)) {
            int idx = find_layer(layers, lcount, lid);
            if (idx < 0) {
                diag_err(err_buf, err_cap, "block node references unknown layer");
                return 0;
            }
            nd->layer_idx = (fb_u32)idx;
        } else {
            nd->layer_idx = 0U;
        }
        layers[nd->layer_idx].node_count += 1U;
        nd->accent = parse_pen(fb_kv3_get(nv, "accent"), layers[nd->layer_idx].accent);

        parr = fb_kv3_get(nv, "ports");
        if (parr && parr->kind == FB_KV_ARRAY) {
            const fb_kv_item_t *pit;
            if (parr->count > FB_DIAG_MAX_PORTS) {
                diag_err(err_buf, err_cap, "block node ports exceed FB_DIAG_MAX_PORTS (8)");
                return 0;
            }
            for (pit = parr->arr_head; pit; pit = pit->next) {
                block_port_t *pt = &nd->ports[nd->port_count];
                fb_str_t side_s;
                if (!fb_kv3_as_str(fb_kv3_get(pit->val, "id"), &pt->id)
                    || !fb_kv3_as_str(fb_kv3_get(pit->val, "side"), &side_s)) {
                    diag_err(err_buf, err_cap, "block port missing id or side");
                    return 0;
                }
                if (fb_str_eq_cstr(side_s, "n")) pt->side = 0U;
                else if (fb_str_eq_cstr(side_s, "s")) pt->side = 1U;
                else if (fb_str_eq_cstr(side_s, "e")) pt->side = 2U;
                else if (fb_str_eq_cstr(side_s, "w")) pt->side = 3U;
                else {
                    diag_err(err_buf, err_cap, "invalid block port side (expected n/s/e/w)");
                    return 0;
                }
                pt->label = fb_str_make("", 0U);
                if (fb_kv3_as_str(fb_kv3_get(pit->val, "label"), &pt->label)) {
                    if (!check_label_len(pt->label, err_buf, err_cap)) return 0;
                }
                nd->port_count += 1U;
            }
        }
        ncount += 1U;
    }

    if (e_arr && e_arr->kind == FB_KV_ARRAY) {
        for (it = e_arr->arr_head; it; it = it->next) {
            const fb_kv_val_t *ev = it->val;
            block_edge_t *ed = &edges[ecount];
            fb_str_t fs, ts, fp, tp;
            int fi, ti;
            if (!fb_kv3_as_str(fb_kv3_get(ev, "from"), &fs)
                || !fb_kv3_as_str(fb_kv3_get(ev, "to"), &ts)) {
                diag_err(err_buf, err_cap, "block edge missing from or to");
                return 0;
            }
            fi = find_block_node(nodes, ncount, fs);
            ti = find_block_node(nodes, ncount, ts);
            if (fi < 0 || ti < 0) {
                diag_err(err_buf, err_cap, "block edge references unknown node");
                return 0;
            }
            ed->from_idx = (fb_u32)fi;
            ed->to_idx = (fb_u32)ti;
            ed->from_port = -1;
            ed->to_port = -1;
            if (fb_kv3_as_str(fb_kv3_get(ev, "from_port"), &fp)) {
                ed->from_port = find_node_port(&nodes[fi], fp);
                if (ed->from_port < 0) {
                    diag_err(err_buf, err_cap, "block edge references unknown from_port");
                    return 0;
                }
            }
            if (fb_kv3_as_str(fb_kv3_get(ev, "to_port"), &tp)) {
                ed->to_port = find_node_port(&nodes[ti], tp);
                if (ed->to_port < 0) {
                    diag_err(err_buf, err_cap, "block edge references unknown to_port");
                    return 0;
                }
            }
            ed->label = fb_str_make("", 0U);
            if (fb_kv3_as_str(fb_kv3_get(ev, "label"), &ed->label)) {
                if (!check_label_len(ed->label, err_buf, err_cap)) return 0;
            }
            ed->style = parse_edge_style(fb_kv3_get(ev, "style"));
            ed->accent = parse_pen(fb_kv3_get(ev, "accent"), (fb_u8)FB_PLOT_PEN_INK);
            ed->bidir = 0;
            (void)fb_kv3_as_bool(fb_kv3_get(ev, "bidir"), &ed->bidir);
            ecount += 1U;
        }
    }

    /* Reserve an outer bus corridor when edges skip across intermediate layers */
    {
        fb_u32 skip_total = 0U;
        for (i = 0U; i < ecount; ++i) {
            fb_u32 fl = nodes[edges[i].from_idx].layer_idx;
            fb_u32 tl = nodes[edges[i].to_idx].layer_idx;
            fb_u32 diff = (fl > tl) ? (fl - tl) : (tl - fl);
            if (diff > 1U) skip_total += 1U;
        }
        if (skip_total > 0U) {
            float band = 3.5f + (float)skip_total * 2.2f;
            if (band > 15.0f) band = 15.0f;
            if (!is_lr) area_w -= band;
            else area_h -= band;
        }
    }

    /* Lay out layers and nodes deterministically */
    {
        float layer_gap = (lcount > 1U) ? 12.0f : 0.0f;
        for (li = 0U; li < lcount; ++li) {
            block_layer_t *ly = &layers[li];
            fb_u32 slot = 0U;
            if (!is_lr) {
                float lh = (area_h - layer_gap * (float)(lcount - 1U)) / (float)lcount;
                ly->x = area_x;
                ly->y = area_y + (float)li * (lh + layer_gap);
                ly->w = area_w;
                ly->h = lh;
            } else {
                float lw = (area_w - layer_gap * (float)(lcount - 1U)) / (float)lcount;
                ly->x = area_x + (float)li * (lw + layer_gap);
                ly->y = area_y;
                ly->w = lw;
                ly->h = area_h;
            }

            if (ly->title.len > 0U) {
                fb_vec_rect_stroke(b, ly->x, ly->y, ly->w, ly->h, 1.5f, 0.22f, ly->accent, (fb_u8)FB_PLOT_DASH_HIDDEN);
                {
                    float tag_w = fb_vec_stroke_text_width(ly->title.len, 2.2f) + 5.0f;
                    if (tag_w > ly->w - 4.0f) tag_w = ly->w - 4.0f;
                    fb_vec_rect_fill(b, ly->x + 2.0f, ly->y - 2.4f, tag_w, 4.8f, 0.6f, (fb_u8)FB_PLOT_PEN_PAPER);
                    fb_vec_rect_stroke(b, ly->x + 2.0f, ly->y - 2.4f, tag_w, 4.8f, 0.6f, 0.22f, ly->accent, (fb_u8)FB_PLOT_DASH_SOLID);
                    draw_centered_stroke_fit(b, ly->x + 2.0f + tag_w * 0.5f, ly->y, tag_w - 2.0f, 2.2f, ly->accent, ly->title);
                }
            }

            /* Place nodes inside layer */
            {
                float pad_x = 5.0f;
                float pad_top = (ly->title.len > 0U) ? 6.0f : 4.0f;
                float pad_bot = 4.0f;
                float in_x = ly->x + pad_x;
                float in_y = ly->y + pad_top;
                float in_w = ly->w - pad_x * 2.0f;
                float in_h = ly->h - pad_top - pad_bot;
                fb_u32 cnt = (ly->node_count > 0U) ? ly->node_count : 1U;
                float ngap = (cnt > 1U) ? 6.0f : 0.0f;
                for (i = 0U; i < ncount; ++i) {
                    block_node_t *nd = &nodes[i];
                    if (nd->layer_idx != li) continue;
                    nd->slot_idx = slot;
                    if (!is_lr) {
                        float nw = (in_w - ngap * (float)(cnt - 1U)) / (float)cnt;
                        float nh = (in_h > 22.0f) ? 22.0f : in_h;
                        nd->w = nw;
                        nd->h = nh;
                        nd->x = in_x + (float)slot * (nw + ngap);
                        nd->y = in_y + (in_h - nh) * 0.42f;
                    } else {
                        float nh = (in_h - ngap * (float)(cnt - 1U)) / (float)cnt;
                        float nw = (in_w > 64.0f) ? 64.0f : in_w;
                        if (nh > 24.0f) nh = 24.0f;
                        nd->w = nw;
                        nd->h = nh;
                        nd->x = in_x + (in_w - nw) * 0.5f;
                        nd->y = in_y + (float)slot * (nh + ngap);
                    }
                    slot += 1U;

                    /* Compute port anchor coordinates */
                    {
                        fb_u32 side_cnt[4] = { 0U, 0U, 0U, 0U };
                        fb_u32 side_idx[4] = { 0U, 0U, 0U, 0U };
                        fb_u32 p;
                        for (p = 0U; p < nd->port_count; ++p) {
                            side_cnt[nd->ports[p].side] += 1U;
                        }
                        for (p = 0U; p < nd->port_count; ++p) {
                            block_port_t *pt = &nd->ports[p];
                            float frac = ((float)side_idx[pt->side] + 1.0f) / ((float)side_cnt[pt->side] + 1.0f);
                            side_idx[pt->side] += 1U;
                            if (pt->side == 0U) { pt->ax = nd->x + nd->w * frac; pt->ay = nd->y; }
                            else if (pt->side == 1U) { pt->ax = nd->x + nd->w * frac; pt->ay = nd->y + nd->h; }
                            else if (pt->side == 2U) { pt->ax = nd->x + nd->w; pt->ay = nd->y + nd->h * frac; }
                            else { pt->ax = nd->x; pt->ay = nd->y + nd->h * frac; }
                        }
                    }
                }
            }
        }
    }

    /* Draw node cards */
    for (i = 0U; i < ncount; ++i) {
        const block_node_t *nd = &nodes[i];
        fb_u32 p;
        fb_vec_rect_fill(b, nd->x, nd->y, nd->w, nd->h, 1.4f, (fb_u8)FB_PLOT_PEN_PAPER);
        fb_vec_rect_stroke(b, nd->x, nd->y, nd->w, nd->h, 1.4f, 0.36f, nd->accent, (fb_u8)FB_PLOT_DASH_SOLID);
        fb_vec_rect_fill(b, nd->x + 0.6f, nd->y + 0.6f, nd->w - 1.2f, 1.8f, 0.0f, nd->accent);
        if (nd->sublabel.len > 0U) {
            draw_centered_stroke_fit(b, nd->x + nd->w * 0.5f, nd->y + nd->h * 0.41f, nd->w - 3.6f, 2.9f, (fb_u8)FB_PLOT_PEN_INK, nd->label);
            draw_centered_stroke_fit(b, nd->x + nd->w * 0.5f, nd->y + nd->h * 0.74f, nd->w - 3.6f, 1.95f, (fb_u8)FB_PLOT_PEN_MUTED, nd->sublabel);
        } else {
            draw_centered_stroke_fit(b, nd->x + nd->w * 0.5f, nd->y + nd->h * 0.56f, nd->w - 3.6f, 3.1f, (fb_u8)FB_PLOT_PEN_INK, nd->label);
        }
        for (p = 0U; p < nd->port_count; ++p) {
            const block_port_t *pt = &nd->ports[p];
            fb_vec_circle_fill(b, pt->ax, pt->ay, 0.85f, nd->accent);
        }
    }

    /* Deterministic Manhattan 0/90 edges routed in open corridors (zero box/text crossings) */
    {
        float edge_lx[FB_DIAG_MAX_EDGES];
        float edge_ly[FB_DIAG_MAX_EDGES];
        fb_u32 skip_seen = 0U;
        fb_u32 rail_seen = 0U;
        for (i = 0U; i < ecount; ++i) {
            const block_edge_t *ed = &edges[i];
            const block_node_t *fn = &nodes[ed->from_idx];
            const block_node_t *tn = &nodes[ed->to_idx];
            float fcx = fn->x + fn->w * 0.5f, fcy = fn->y + fn->h * 0.5f;
            float tcx = tn->x + tn->w * 0.5f, tcy = tn->y + tn->h * 0.5f;
            float sx = fcx, sy = fcy, ex = tcx, ey = tcy;
            float sw = (ed->style == 2U) ? 0.54f : 0.28f;
            fb_u8 dash = (ed->style == 1U) ? (fb_u8)FB_PLOT_DASH_HIDDEN : (fb_u8)FB_PLOT_DASH_SOLID;
            float lx = 0.0f, ly = 0.0f;
            fb_u32 ldiff = (fn->layer_idx > tn->layer_idx)
                ? (fn->layer_idx - tn->layer_idx) : (tn->layer_idx - fn->layer_idx);
            fb_u32 sdiff = (fn->slot_idx > tn->slot_idx)
                ? (fn->slot_idx - tn->slot_idx) : (tn->slot_idx - fn->slot_idx);
            int horiz_primary = is_lr;

            if (ed->from_port >= 0) {
                sx = fn->ports[ed->from_port].ax;
                sy = fn->ports[ed->from_port].ay;
            }
            if (ed->to_port >= 0) {
                ex = tn->ports[ed->to_port].ax;
                ey = tn->ports[ed->to_port].ay;
            }

            if (ldiff > 1U && !is_lr) {
                /* Skip-layer edge in TB: exit bottom into layer gutter, travel right outer corridor, enter target from top */
                float spread_f = ((float)((fb_i32)(skip_seen % 3U) - 1)) * (fn->w * 0.14f);
                float spread_t = ((float)((fb_i32)((skip_seen + 1U) % 3U) - 1)) * (tn->w * 0.14f);
                float y_out = fn->y + fn->h + 2.0f + (float)(skip_seen % 4U) * 1.45f;
                float y_in = tn->y - 2.0f - (float)(skip_seen % 4U) * 1.35f;
                float gx = area_x + area_w + 2.0f + (float)skip_seen * 2.1f;
                if (gx > w_mm - 11.0f) gx = w_mm - 11.0f - (float)(skip_seen % 3U) * 1.2f;
                if (ed->from_port < 0) { sx = fcx + spread_f; sy = fn->y + fn->h; }
                if (ed->to_port < 0) { ex = tcx + spread_t; ey = tn->y; }
                fb_vec_line(b, sx, sy, sx, y_out, sw, ed->accent, dash);
                fb_vec_line(b, sx, y_out, gx, y_out, sw, ed->accent, dash);
                fb_vec_line(b, gx, y_out, gx, y_in, sw, ed->accent, dash);
                fb_vec_line(b, gx, y_in, ex, y_in, sw, ed->accent, dash);
                fb_vec_line(b, ex, y_in, ex, ey, sw, ed->accent, dash);
                draw_arrow_head(b, ex, ey, 0.0f, 1.0f, 2.5f, 1.15f, ed->accent);
                if (ed->bidir) draw_arrow_head(b, sx, sy, 0.0f, -1.0f, 2.5f, 1.15f, ed->accent);
                lx = sx + 16.0f + (float)(skip_seen % 4U) * 26.0f;
                if (lx > gx - 16.0f) lx = (sx + gx) * 0.5f;
                ly = y_out;
                skip_seen += 1U;
            } else if (ldiff > 1U && is_lr) {
                /* Skip-layer edge in LR: travel along bottom outer corridor */
                float spread_f = ((float)((fb_i32)(skip_seen % 3U) - 1)) * (fn->h * 0.16f);
                float spread_t = ((float)((fb_i32)((skip_seen + 1U) % 3U) - 1)) * (tn->h * 0.16f);
                float x_out = fn->x + fn->w + 2.0f + (float)(skip_seen % 3U) * 1.5f;
                float x_in = tn->x - 2.0f - (float)(skip_seen % 3U) * 1.5f;
                float gy = area_y + area_h + 2.0f + (float)skip_seen * 2.1f;
                if (gy > h_mm - 11.0f) gy = h_mm - 11.0f;
                if (ed->from_port < 0) { sx = fn->x + fn->w; sy = fcy + spread_f; }
                if (ed->to_port < 0) { ex = tn->x; ey = tcy + spread_t; }
                fb_vec_line(b, sx, sy, x_out, sy, sw, ed->accent, dash);
                fb_vec_line(b, x_out, sy, x_out, gy, sw, ed->accent, dash);
                fb_vec_line(b, x_out, gy, x_in, gy, sw, ed->accent, dash);
                fb_vec_line(b, x_in, gy, x_in, ey, sw, ed->accent, dash);
                fb_vec_line(b, x_in, ey, ex, ey, sw, ed->accent, dash);
                draw_arrow_head(b, ex, ey, 1.0f, 0.0f, 2.5f, 1.15f, ed->accent);
                if (ed->bidir) draw_arrow_head(b, sx, sy, -1.0f, 0.0f, 2.5f, 1.15f, ed->accent);
                lx = (x_out + x_in) * 0.5f;
                ly = gy;
                skip_seen += 1U;
            } else if (fn->layer_idx == tn->layer_idx && sdiff > 1U && !is_lr) {
                /* Same-layer non-adjacent sibling in TB: route cleanly beneath the row */
                float spread_f = ((float)((fb_i32)(rail_seen % 3U) - 1)) * (fn->w * 0.16f);
                float spread_t = ((float)((fb_i32)((rail_seen + 1U) % 3U) - 1)) * (tn->w * 0.16f);
                float rail_y = fn->y + fn->h + 2.2f + (float)(rail_seen % 4U) * 1.55f;
                float max_ry = layers[fn->layer_idx].y + layers[fn->layer_idx].h - 1.5f;
                if (rail_y > max_ry) rail_y = max_ry;
                if (ed->from_port < 0) { sx = fcx + spread_f; sy = fn->y + fn->h; }
                if (ed->to_port < 0) { ex = tcx + spread_t; ey = tn->y + tn->h; }
                fb_vec_line(b, sx, sy, sx, rail_y, sw, ed->accent, dash);
                fb_vec_line(b, sx, rail_y, ex, rail_y, sw, ed->accent, dash);
                fb_vec_line(b, ex, rail_y, ex, ey, sw, ed->accent, dash);
                draw_arrow_head(b, ex, ey, 0.0f, -1.0f, 2.4f, 1.1f, ed->accent);
                if (ed->bidir) draw_arrow_head(b, sx, sy, 0.0f, -1.0f, 2.4f, 1.1f, ed->accent);
                lx = (sx + ex) * 0.5f;
                ly = rail_y;
                rail_seen += 1U;
            } else {
                float lane = ((float)((fb_i32)(i % 5U) - 2)) * 1.2f;
                if (fn->layer_idx == tn->layer_idx) horiz_primary = !is_lr;
                if (!horiz_primary) {
                    /* Adjacent-layer vertical flow (top/bottom faces) */
                    float spread_f = ((float)((fb_i32)(i % 3U) - 1)) * (fn->w * 0.14f);
                    float spread_t = ((float)((fb_i32)((i + 1U) % 3U) - 1)) * (tn->w * 0.14f);
                    int down = (tcy >= fcy);
                    float mid_y;
                    if (ed->from_port < 0) {
                        sx = fcx + spread_f;
                        sy = down ? (fn->y + fn->h) : fn->y;
                    }
                    if (ed->to_port < 0) {
                        ex = tcx + spread_t;
                        ey = down ? tn->y : (tn->y + tn->h);
                    }
                    if (down && fn->layer_idx != tn->layer_idx) {
                        /* Keep horizontal bus & label in open inter-layer gap ABOVE next layer's title pill */
                        float gap_top = layers[fn->layer_idx].y + layers[fn->layer_idx].h + 1.5f;
                        float gap_bot = layers[tn->layer_idx].y - 3.6f;
                        mid_y = (gap_top + gap_bot) * 0.5f + lane * 0.65f;
                        if (mid_y < gap_top) mid_y = gap_top;
                        if (mid_y > gap_bot) mid_y = gap_bot;
                    } else {
                        mid_y = (sy + ey) * 0.5f + lane;
                    }
                    fb_vec_line(b, sx, sy, sx, mid_y, sw, ed->accent, dash);
                    fb_vec_line(b, sx, mid_y, ex, mid_y, sw, ed->accent, dash);
                    fb_vec_line(b, ex, mid_y, ex, ey, sw, ed->accent, dash);
                    draw_arrow_head(b, ex, ey, 0.0f, (ey >= mid_y) ? 1.0f : -1.0f, 2.5f, 1.15f, ed->accent);
                    if (ed->bidir) {
                        draw_arrow_head(b, sx, sy, 0.0f, (sy <= mid_y) ? -1.0f : 1.0f, 2.5f, 1.15f, ed->accent);
                    }
                    lx = (sx + ex) * 0.5f;
                    ly = mid_y;
                } else {
                    /* Horizontal flow (left/right faces) */
                    float spread_f = ((float)((fb_i32)(i % 3U) - 1)) * (fn->h * 0.16f);
                    float spread_t = ((float)((fb_i32)((i + 1U) % 3U) - 1)) * (tn->h * 0.16f);
                    int right = (tcx >= fcx);
                    float mid_x;
                    if (ed->from_port < 0) {
                        sx = right ? (fn->x + fn->w) : fn->x;
                        sy = fcy + spread_f;
                    }
                    if (ed->to_port < 0) {
                        ex = right ? tn->x : (tn->x + tn->w);
                        ey = tcy + spread_t;
                    }
                    mid_x = (sx + ex) * 0.5f + ((fn->layer_idx == tn->layer_idx) ? 0.0f : lane);
                    fb_vec_line(b, sx, sy, mid_x, sy, sw, ed->accent, dash);
                    fb_vec_line(b, mid_x, sy, mid_x, ey, sw, ed->accent, dash);
                    fb_vec_line(b, mid_x, ey, ex, ey, sw, ed->accent, dash);
                    draw_arrow_head(b, ex, ey, (ex >= mid_x) ? 1.0f : -1.0f, 0.0f, 2.5f, 1.15f, ed->accent);
                    if (ed->bidir) {
                        draw_arrow_head(b, sx, sy, (sx <= mid_x) ? -1.0f : 1.0f, 0.0f, 2.5f, 1.15f, ed->accent);
                    }
                    lx = mid_x;
                    ly = (sy + ey) * 0.5f;
                }
            }

            edge_lx[i] = lx;
            edge_ly[i] = ly;
        }
        /* Pass 2: draw edge label pills above all edge lines so no crossing wire strikes through text */
        for (i = 0U; i < ecount; ++i) {
            const block_edge_t *ed = &edges[i];
            if (ed->label.len > 0U) {
                float lw = fb_vec_stroke_text_width(ed->label.len, 1.9f) + 2.6f;
                float lh = 3.2f;
                if (lw > 64.0f) lw = 64.0f;
                fb_vec_rect_fill(b, edge_lx[i] - lw * 0.5f, edge_ly[i] - lh * 0.5f, lw, lh, 0.5f, (fb_u8)FB_PLOT_PEN_PAPER);
                draw_centered_stroke_fit(b, edge_lx[i], edge_ly[i], lw - 1.4f, 1.9f, ed->accent, ed->label);
            }
        }
    }

    return 1;
}

/* --- Kind 3: "state" Finite State Machine Diagram --- */

typedef struct {
    fb_str_t id;
    fb_str_t label;
    fb_str_t sublabel;
    fb_u8 role;   /* 0=normal, 1=initial, 2=accept, 3=fault */
    fb_u8 accent;
    fb_u32 col;
    fb_u32 row;
    int has_pos;
    float x, y, w, h;
} state_node_t;

typedef struct {
    fb_u32 from_idx;
    fb_u32 to_idx;
    fb_str_t label;
    fb_u8 style;
    fb_u8 accent;
} state_trans_t;

static int find_state_node(const state_node_t *nodes, fb_u32 count, fb_str_t id) {
    fb_u32 i;
    for (i = 0U; i < count; ++i) {
        if (fb_str_eq(nodes[i].id, id)) return (int)i;
    }
    return -1;
}

static int compile_state(
    const fb_kv_val_t *root,
    fb_arena_t *arena,
    fb_vec_builder_t *b,
    float w_mm, float h_mm,
    char *err_buf, fb_u32 err_cap
) {
    const fb_kv_val_t *s_arr = fb_kv3_get(root, "states");
    const fb_kv_val_t *t_arr = fb_kv3_get(root, "transitions");
    const fb_kv_item_t *it;
    state_node_t *states;
    state_trans_t *trans = (state_trans_t *)0;
    fb_u32 scount = 0U, tcount = 0U;
    fb_u32 max_col = 0U, max_row = 0U, cols, rows, i;
    float area_x = 18.0f, area_y = 32.0f;
    float area_w = w_mm - 36.0f, area_h = h_mm - 46.0f;

    if (!s_arr || s_arr->kind != FB_KV_ARRAY || s_arr->count == 0U) {
        diag_err(err_buf, err_cap, "state diagram requires non-empty states array");
        return 0;
    }
    if (s_arr->count > FB_DIAG_MAX_ITEMS) {
        diag_err(err_buf, err_cap, "state count exceeds FB_DIAG_MAX_ITEMS (64)");
        return 0;
    }
    if (t_arr && t_arr->kind == FB_KV_ARRAY && t_arr->count > FB_DIAG_MAX_EDGES) {
        diag_err(err_buf, err_cap, "state transitions exceed FB_DIAG_MAX_EDGES (128)");
        return 0;
    }

    states = (state_node_t *)fb_arena_alloc_zero(arena, s_arr->count * (fb_u32)sizeof(state_node_t));
    if (!states) {
        diag_err(err_buf, err_cap, "arena overflow allocating states");
        return 0;
    }
    if (t_arr && t_arr->kind == FB_KV_ARRAY && t_arr->count > 0U) {
        trans = (state_trans_t *)fb_arena_alloc_zero(arena, t_arr->count * (fb_u32)sizeof(state_trans_t));
        if (!trans) {
            diag_err(err_buf, err_cap, "arena overflow allocating transitions");
            return 0;
        }
    }

    cols = (s_arr->count <= 4U) ? s_arr->count : ((s_arr->count <= 8U) ? 4U : 5U);
    if (cols == 0U) cols = 1U;

    for (it = s_arr->arr_head; it; it = it->next) {
        const fb_kv_val_t *sv = it->val;
        state_node_t *st = &states[scount];
        fb_str_t role_s;
        fb_u32 c = 0U, r = 0U;
        if (!fb_kv3_as_str(fb_kv3_get(sv, "id"), &st->id)
            || !fb_kv3_as_str(fb_kv3_get(sv, "label"), &st->label)) {
            diag_err(err_buf, err_cap, "state missing id or label");
            return 0;
        }
        if (!check_label_len(st->label, err_buf, err_cap)) return 0;
        if (find_state_node(states, scount, st->id) >= 0) {
            diag_err(err_buf, err_cap, "duplicate state id");
            return 0;
        }
        st->sublabel = fb_str_make("", 0U);
        if (fb_kv3_as_str(fb_kv3_get(sv, "sublabel"), &st->sublabel)) {
            if (!check_label_len(st->sublabel, err_buf, err_cap)) return 0;
        }
        st->role = 0U;
        if (fb_kv3_as_str(fb_kv3_get(sv, "role"), &role_s)) {
            if (fb_str_eq_cstr(role_s, "initial")) st->role = 1U;
            else if (fb_str_eq_cstr(role_s, "accept")) st->role = 2U;
            else if (fb_str_eq_cstr(role_s, "fault")) st->role = 3U;
        }
        st->accent = parse_pen(fb_kv3_get(sv, "accent"),
            (st->role == 3U) ? (fb_u8)FB_PLOT_PEN_CRIMSON :
            ((st->role == 1U || st->role == 2U) ? (fb_u8)FB_PLOT_PEN_TEAL : (fb_u8)FB_PLOT_PEN_INK));
        if (fb_kv3_as_u32(fb_kv3_get(sv, "col"), &c) && fb_kv3_as_u32(fb_kv3_get(sv, "row"), &r)) {
            st->col = c;
            st->row = r;
            st->has_pos = 1;
        } else {
            st->col = scount % cols;
            st->row = scount / cols;
            st->has_pos = 0;
        }
        if (st->col > max_col) max_col = st->col;
        if (st->row > max_row) max_row = st->row;
        scount += 1U;
    }

    if (t_arr && t_arr->kind == FB_KV_ARRAY) {
        for (it = t_arr->arr_head; it; it = it->next) {
            const fb_kv_val_t *tv = it->val;
            state_trans_t *tr = &trans[tcount];
            fb_str_t fs, ts;
            int fi, ti;
            if (!fb_kv3_as_str(fb_kv3_get(tv, "from"), &fs)
                || !fb_kv3_as_str(fb_kv3_get(tv, "to"), &ts)) {
                diag_err(err_buf, err_cap, "state transition missing from or to");
                return 0;
            }
            fi = find_state_node(states, scount, fs);
            ti = find_state_node(states, scount, ts);
            if (fi < 0 || ti < 0) {
                diag_err(err_buf, err_cap, "state transition references unknown state");
                return 0;
            }
            tr->from_idx = (fb_u32)fi;
            tr->to_idx = (fb_u32)ti;
            tr->label = fb_str_make("", 0U);
            if (fb_kv3_as_str(fb_kv3_get(tv, "label"), &tr->label)) {
                if (!check_label_len(tr->label, err_buf, err_cap)) return 0;
            }
            tr->style = parse_edge_style(fb_kv3_get(tv, "style"));
            tr->accent = parse_pen(fb_kv3_get(tv, "accent"),
                (states[ti].role == 3U) ? (fb_u8)FB_PLOT_PEN_CRIMSON : (fb_u8)FB_PLOT_PEN_INK);
            tcount += 1U;
        }
    }

    cols = max_col + 1U;
    rows = max_row + 1U;
    {
        float cell_w = area_w / (float)cols;
        float cell_h = area_h / (float)rows;
        float box_w = cell_w * 0.62f;
        float box_h = cell_h * 0.44f;
        if (box_w > 54.0f) box_w = 54.0f;
        if (box_h > 24.0f) box_h = 24.0f;
        if (box_w < 18.0f) box_w = 18.0f;
        if (box_h < 12.0f) box_h = 12.0f;

        for (i = 0U; i < scount; ++i) {
            state_node_t *st = &states[i];
            float cx = area_x + ((float)st->col + 0.5f) * cell_w;
            float cy = area_y + ((float)st->row + 0.5f) * cell_h;
            st->x = cx - box_w * 0.5f;
            st->y = cy - box_h * 0.5f;
            st->w = box_w;
            st->h = box_h;

            fb_vec_rect_fill(b, st->x, st->y, st->w, st->h, (st->role == 3U) ? 1.0f : 3.2f, (fb_u8)FB_PLOT_PEN_PAPER);
            fb_vec_rect_stroke(b, st->x, st->y, st->w, st->h, (st->role == 3U) ? 1.0f : 3.2f,
                (st->role == 1U || st->role == 3U) ? 0.48f : 0.34f, st->accent, (fb_u8)FB_PLOT_DASH_SOLID);
            if (st->role == 1U) {
                /* Initial state incoming start stub arrow */
                fb_vec_circle_fill(b, st->x - 8.0f, cy, 1.4f, st->accent);
                fb_vec_line(b, st->x - 7.0f, cy, st->x - 0.5f, cy, 0.34f, st->accent, (fb_u8)FB_PLOT_DASH_SOLID);
                draw_arrow_head(b, st->x, cy, 1.0f, 0.0f, 2.6f, 1.2f, st->accent);
            } else if (st->role == 2U) {
                /* Accept state double border */
                fb_vec_rect_stroke(b, st->x + 1.4f, st->y + 1.4f, st->w - 2.8f, st->h - 2.8f, 2.2f, 0.24f, st->accent, (fb_u8)FB_PLOT_DASH_SOLID);
            } else if (st->role == 3U) {
                /* Fault state crimson top warning bar */
                fb_vec_rect_fill(b, st->x + 0.6f, st->y + 0.6f, st->w - 1.2f, 2.6f, 0.0f, (fb_u8)FB_PLOT_PEN_CRIMSON);
            }

            if (st->sublabel.len > 0U) {
                draw_centered_stroke_fit(b, cx, st->y + st->h * 0.42f, st->w - 5.0f, 3.0f, st->accent, st->label);
                draw_centered_dot_fit(b, cx, st->y + st->h * 0.74f, st->w - 5.0f, (fb_u8)FB_PLOT_PEN_MUTED, st->sublabel);
            } else {
                draw_centered_stroke_fit(b, cx, cy, st->w - 5.0f, 3.2f, st->accent, st->label);
            }
        }
    }

    /* Orthogonal state transitions + corner self-loops */
    for (i = 0U; i < tcount; ++i) {
        const state_trans_t *tr = &trans[i];
        const state_node_t *fn = &states[tr->from_idx];
        const state_node_t *tn = &states[tr->to_idx];
        float sw = (tr->style == 2U) ? 0.50f : 0.28f;
        fb_u8 dash = (tr->style == 1U) ? (fb_u8)FB_PLOT_DASH_HIDDEN : (fb_u8)FB_PLOT_DASH_SOLID;
        float lx, ly;

        if (tr->from_idx == tr->to_idx) {
            /* Clean orthogonal corner self-loop at top-right */
            float x0 = fn->x + fn->w;
            float y0 = fn->y + fn->h * 0.30f;
            float ox = x0 + 6.5f;
            float oy = fn->y - 6.5f;
            float ix = fn->x + fn->w * 0.72f;
            fb_vec_line(b, x0, y0, ox, y0, sw, tr->accent, dash);
            fb_vec_line(b, ox, y0, ox, oy, sw, tr->accent, dash);
            fb_vec_line(b, ox, oy, ix, oy, sw, tr->accent, dash);
            fb_vec_line(b, ix, oy, ix, fn->y, sw, tr->accent, dash);
            draw_arrow_head(b, ix, fn->y, 0.0f, 1.0f, 2.5f, 1.15f, tr->accent);
            lx = (ix + ox) * 0.5f;
            ly = oy - 2.6f;
        } else {
            float fcx = fn->x + fn->w * 0.5f, fcy = fn->y + fn->h * 0.5f;
            float tcx = tn->x + tn->w * 0.5f, tcy = tn->y + tn->h * 0.5f;
            float dx = tcx - fcx;
            float dy = tcy - fcy;
            float lane = ((float)((fb_i32)(i % 3U) - 1)) * 2.4f;
            if ((dx < 0.0f ? -dx : dx) >= (dy < 0.0f ? -dy : dy)) {
                int right = (dx >= 0.0f);
                float sx = right ? (fn->x + fn->w) : fn->x;
                float sy = fcy + lane;
                float ex = right ? tn->x : (tn->x + tn->w);
                float ey = tcy + lane;
                float mid_x = (sx + ex) * 0.5f;
                fb_vec_line(b, sx, sy, mid_x, sy, sw, tr->accent, dash);
                fb_vec_line(b, mid_x, sy, mid_x, ey, sw, tr->accent, dash);
                fb_vec_line(b, mid_x, ey, ex, ey, sw, tr->accent, dash);
                draw_arrow_head(b, ex, ey, right ? 1.0f : -1.0f, 0.0f, 2.6f, 1.2f, tr->accent);
                lx = mid_x;
                ly = (sy + ey) * 0.5f - 2.6f;
            } else {
                int down = (dy >= 0.0f);
                float sx = fcx + lane;
                float sy = down ? (fn->y + fn->h) : fn->y;
                float ex = tcx + lane;
                float ey = down ? tn->y : (tn->y + tn->h);
                float mid_y = (sy + ey) * 0.5f;
                fb_vec_line(b, sx, sy, sx, mid_y, sw, tr->accent, dash);
                fb_vec_line(b, sx, mid_y, ex, mid_y, sw, tr->accent, dash);
                fb_vec_line(b, ex, mid_y, ex, ey, sw, tr->accent, dash);
                draw_arrow_head(b, ex, ey, 0.0f, down ? 1.0f : -1.0f, 2.6f, 1.2f, tr->accent);
                lx = (sx + ex) * 0.5f;
                ly = mid_y;
            }
        }

        if (tr->label.len > 0U) {
            float lw = fb_vec_dot_text_width(tr->label.len, 1U) + 2.4f;
            float lh = fb_vec_dot_text_height(1U) + 1.2f;
            if (lw > 46.0f) lw = 46.0f;
            fb_vec_rect_fill(b, lx - lw * 0.5f, ly - lh * 0.5f, lw, lh, 0.5f, (fb_u8)FB_PLOT_PEN_PAPER);
            draw_centered_dot_fit(b, lx, ly, lw - 1.2f, tr->accent, tr->label);
        }
    }

    return 1;
}

/* --- Public Entry Points --- */

int fb_diag_compile_kv3(
    const char *src,
    fb_u32 src_len,
    fb_arena_t *arena,
    fb_u8 *out_fplot,
    fb_u32 out_cap,
    fb_u32 *out_len,
    char *err_buf,
    fb_u32 err_cap
) {
    fb_kv_err_t kerr;
    fb_kv_val_t *root;
    fb_str_t kind, id, title, subtitle;
    const fb_kv_val_t *sheet_v;
    float w_mm = 297.0f, h_mm = 210.0f;
    fb_u8 paper;
    fb_vec_builder_t b;
    int ok = 0;

    if (err_buf && err_cap > 0U) err_buf[0] = '\0';
    if (!src || src_len == 0U || !arena || !out_fplot || out_cap < 256U) {
        diag_err(err_buf, err_cap, "invalid arguments to fb_diag_compile_kv3");
        return 0;
    }

    root = fb_kv3_parse(src, src_len, arena, &kerr);
    if (!root || root->kind != FB_KV_OBJECT) {
        diag_err(err_buf, err_cap, kerr.message[0] ? kerr.message : "failed to parse .fdiag KV3");
        return 0;
    }

    if (!fb_kv3_as_str(fb_kv3_get(root, "kind"), &kind)
        || !fb_kv3_as_str(fb_kv3_get(root, "id"), &id)
        || !fb_kv3_as_str(fb_kv3_get(root, "title"), &title)) {
        diag_err(err_buf, err_cap, ".fdiag requires kind, id, and title");
        return 0;
    }
    if (!check_label_len(id, err_buf, err_cap) || !check_label_len(title, err_buf, err_cap)) {
        return 0;
    }
    subtitle = fb_str_make("", 0U);
    if (fb_kv3_as_str(fb_kv3_get(root, "subtitle"), &subtitle)) {
        if (!check_label_len(subtitle, err_buf, err_cap)) return 0;
    }

    paper = parse_paper(fb_kv3_get(root, "paper"));
    sheet_v = fb_kv3_get(root, "sheet_mm");
    if (sheet_v && sheet_v->kind == FB_KV_VEC2) {
        w_mm = (float)sheet_v->vec[0];
        h_mm = (float)sheet_v->vec[1];
        if (w_mm < 80.0f) w_mm = 80.0f;
        if (h_mm < 60.0f) h_mm = 60.0f;
        if (w_mm > 600.0f) w_mm = 600.0f;
        if (h_mm > 600.0f) h_mm = 600.0f;
    }

    if (!fb_vec_begin(&b, arena, (fb_u32)(w_mm * 10.0f + 0.5f), (fb_u32)(h_mm * 10.0f + 0.5f),
            (fb_u8)FB_PLOT_MED_PEN, paper)) {
        diag_err(err_buf, err_cap, "arena overflow initializing vector builder");
        return 0;
    }

    if (fb_str_eq_cstr(kind, "wire")) {
        draw_sheet_frame(&b, w_mm, h_mm, id, title, subtitle, "WIRE DIAGRAM");
        ok = compile_wire(root, arena, &b, w_mm, h_mm, err_buf, err_cap);
    } else if (fb_str_eq_cstr(kind, "block")) {
        draw_sheet_frame(&b, w_mm, h_mm, id, title, subtitle, "BLOCK DIAGRAM");
        ok = compile_block(root, arena, &b, w_mm, h_mm, err_buf, err_cap);
    } else if (fb_str_eq_cstr(kind, "state")) {
        draw_sheet_frame(&b, w_mm, h_mm, id, title, subtitle, "STATE MACHINE");
        ok = compile_state(root, arena, &b, w_mm, h_mm, err_buf, err_cap);
    } else {
        diag_err(err_buf, err_cap, "unknown .fdiag kind (expected wire, block, or state)");
        return 0;
    }

    if (!ok) return 0;
    if (b.overflow || arena->overflow) {
        diag_err(err_buf, err_cap, "diagram vector builder overflowed arena");
        return 0;
    }
    if (!fb_vec_finish(&b, out_fplot, out_cap, out_len)) {
        diag_err(err_buf, err_cap, "failed to serialize or validate diagram FGS1 slab");
        return 0;
    }
    return 1;
}

int fb_diag_compile_kv3_raw(
    const char *src,
    fb_u32 src_len,
    fb_u8 *arena_mem,
    fb_u32 arena_cap,
    fb_u8 *out_fplot,
    fb_u32 out_cap,
    fb_u32 *out_len,
    char *err_buf,
    fb_u32 err_cap
) {
    fb_arena_t arena;
    fb_arena_init(&arena, arena_mem, arena_cap);
    return fb_diag_compile_kv3(src, src_len, &arena, out_fplot, out_cap, out_len, err_buf, err_cap);
}

/* --- Embedded .fstd Diagram Helpers --- */

void fb_diag_emit_packet_box(
    fb_vec_builder_t *b,
    float x,
    float y,
    float w,
    float h,
    const fb_kv_val_t *pkt
) {
    const fb_kv_val_t *fields;
    const fb_kv_item_t *it;
    fb_str_t title = fb_str_make("PACKET", 6U);
    fb_u32 total_bytes = 0U;
    float bar_x = x + 2.5f;
    float bar_y = y + 7.2f;
    float bar_w = w - 5.0f;
    float bar_h = (h > 18.0f) ? (h - 9.5f) : 10.0f;
    char tmp[64];
    fb_buf_t tb;

    if (!b || !pkt) return;
    fb_vec_rect_stroke(b, x, y, w, h, 0.0f, 0.22f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
    (void)fb_kv3_as_str(fb_kv3_get(pkt, "title"), &title);
    fields = fb_kv3_get(pkt, "fields");
    if (!fields || fields->kind != FB_KV_ARRAY) return;

    for (it = fields->arr_head; it; it = it->next) {
        fb_u32 off = 0U, sz = 0U;
        if (fb_kv3_as_u32(fb_kv3_get(it->val, "offset"), &off)
            && fb_kv3_as_u32(fb_kv3_get(it->val, "size"), &sz)) {
            fb_u32 end = off + (sz == 0U ? 4U : sz);
            if (end > total_bytes) total_bytes = end;
        }
    }
    if (total_bytes == 0U) total_bytes = 1U;

    fb_vec_stroke_text(b, bar_x, y + 1.8f, 2.6f, (fb_u8)FB_PLOT_PEN_TEAL, title.ptr, title.len);

    for (it = fields->arr_head; it; it = it->next) {
        fb_str_t fname = fb_str_make("?", 1U);
        fb_str_t fty = fb_str_make("", 0U);
        fb_u32 off = 0U, sz = 0U;
        float fx0, fw;
        (void)fb_kv3_as_str(fb_kv3_get(it->val, "name"), &fname);
        (void)fb_kv3_as_str(fb_kv3_get(it->val, "ty"), &fty);
        (void)fb_kv3_as_u32(fb_kv3_get(it->val, "offset"), &off);
        (void)fb_kv3_as_u32(fb_kv3_get(it->val, "size"), &sz);
        fx0 = bar_x + ((float)off / (float)total_bytes) * bar_w;
        fw = ((float)(sz == 0U ? 4U : sz) / (float)total_bytes) * bar_w;
        if (fw < 2.0f) fw = 2.0f;

        if (fb_str_eq_cstr(fty, "pad")) {
            draw_hatched_rect(b, fx0, bar_y, fw, bar_h, (fb_u8)FB_PLOT_PEN_MUTED);
        }
        fb_vec_rect_stroke(b, fx0, bar_y, fw, bar_h, 0.0f, 0.26f, (fb_u8)FB_PLOT_PEN_INK, (fb_u8)FB_PLOT_DASH_SOLID);

        fb_buf_init(&tb, tmp, (fb_u32)sizeof(tmp));
        fb_buf_putc(&tb, '+');
        fb_buf_put_u32(&tb, off);
        if (fw >= 7.0f) {
            fb_vec_dot_text(b, fx0 + 0.8f, bar_y + 0.8f, 1U, (fb_u8)FB_PLOT_PEN_MUTED, tb.data, tb.len);
            draw_centered_dot_fit(b, fx0 + fw * 0.5f, bar_y + bar_h * 0.68f, fw - 1.4f, (fb_u8)FB_PLOT_PEN_INK, fname);
        }
    }
}

void fb_diag_emit_layer_dag_box(
    fb_vec_builder_t *b,
    float x,
    float y,
    float w,
    float h,
    const fb_std_registry_t *reg,
    const char *title
) {
    fb_u32 max_layer = 0U, i, ly;
    float col_w, box_w, box_h;
    if (!b || !reg || reg->doc_count == 0U) return;

    fb_vec_rect_stroke(b, x, y, w, h, 0.0f, 0.22f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
    {
        const char *hdr = (title && title[0]) ? title : "HARDWARE STANDARDS LAYER DAG";
        fb_vec_stroke_text(b, x + 2.5f, y + 1.8f, 2.4f, (fb_u8)FB_PLOT_PEN_TEAL, hdr, fb_cstr_len(hdr));
    }
    for (i = 0U; i < reg->doc_count; ++i) {
        if (reg->docs[i].layer > max_layer) max_layer = reg->docs[i].layer;
    }
    col_w = (w - 6.0f) / (float)(max_layer + 1U);
    box_w = col_w - 5.0f;
    if (box_w < 14.0f) box_w = 14.0f;

    for (ly = 0U; ly <= max_layer; ++ly) {
        fb_u32 cnt = 0U, slot = 0U;
        float cx = x + 3.0f + (float)ly * col_w;
        for (i = 0U; i < reg->doc_count; ++i) {
            if (reg->docs[i].layer == ly) cnt += 1U;
        }
        if (cnt == 0U) continue;
        box_h = (h - 9.0f) / (float)cnt - 1.6f;
        if (box_h > 8.5f) box_h = 8.5f;
        if (box_h < 4.5f) box_h = 4.5f;
        for (i = 0U; i < reg->doc_count; ++i) {
            if (reg->docs[i].layer != ly) continue;
            {
                float bx = cx + 1.0f;
                float by = y + 7.0f + (float)slot * (box_h + 1.4f);
                fb_u8 pen = (ly == 0U) ? (fb_u8)FB_PLOT_PEN_TEAL : (fb_u8)FB_PLOT_PEN_INK;
                fb_vec_rect_fill(b, bx, by, box_w, box_h, 0.8f, (fb_u8)FB_PLOT_PEN_PAPER);
                fb_vec_rect_stroke(b, bx, by, box_w, box_h, 0.8f, 0.24f, pen, (fb_u8)FB_PLOT_DASH_SOLID);
                draw_centered_dot_fit(b, bx + box_w * 0.5f, by + box_h * 0.5f, box_w - 1.4f, pen, reg->docs[i].code);
                if (ly < max_layer) {
                    float ax0 = bx + box_w;
                    float ax1 = cx + col_w + 0.6f;
                    float ay = by + box_h * 0.5f;
                    fb_vec_line(b, ax0, ay, ax1, ay, 0.18f, (fb_u8)FB_PLOT_PEN_MUTED, (fb_u8)FB_PLOT_DASH_SOLID);
                    draw_arrow_head(b, ax1, ay, 1.0f, 0.0f, 1.5f, 0.7f, (fb_u8)FB_PLOT_PEN_MUTED);
                }
            }
            slot += 1U;
        }
    }
}
