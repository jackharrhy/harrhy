#include "fb_ripple.h"
#include "fb_canvas.h"
/* ============================================================================
 * 1. INTERACTIVE 4-BIT RIPPLE-CARRY ADDER PANE (320x200)
 * ============================================================================ */

typedef struct {
    fb_u8 s[4];
    fb_u8 c_in[4];
    fb_u8 c_out[4];
} adder_eval_t;

static void adder_eval(stitch_adder_t *p, adder_eval_t *ev) {
    fb_u8 a0 = (fb_u8)((p->a_bits >> 0) & 1U);
    fb_u8 b0 = (fb_u8)((p->b_bits >> 0) & 1U);
    fb_u8 a1 = (fb_u8)((p->a_bits >> 1) & 1U);
    fb_u8 b1 = (fb_u8)((p->b_bits >> 1) & 1U);
    fb_u8 a2 = (fb_u8)((p->a_bits >> 2) & 1U);
    fb_u8 b2 = (fb_u8)((p->b_bits >> 2) & 1U);
    fb_u8 a3 = (fb_u8)((p->a_bits >> 3) & 1U);
    fb_u8 b3 = (fb_u8)((p->b_bits >> 3) & 1U);
    fb_u8 cin0 = (fb_u8)(p->cin & 1U);

    ev->c_in[0]  = cin0;
    ev->s[0]     = (fb_u8)((a0 ^ b0 ^ cin0) & 1U);
    ev->c_out[0] = (fb_u8)(((a0 & b0) | ((a0 ^ b0) & cin0)) & 1U);

    ev->c_in[1]  = ev->c_out[0];
    ev->s[1]     = (fb_u8)((a1 ^ b1 ^ ev->c_in[1]) & 1U);
    ev->c_out[1] = (fb_u8)(((a1 & b1) | ((a1 ^ b1) & ev->c_in[1])) & 1U);

    ev->c_in[2]  = ev->c_out[1];
    ev->s[2]     = (fb_u8)((a2 ^ b2 ^ ev->c_in[2]) & 1U);
    ev->c_out[2] = (fb_u8)(((a2 & b2) | ((a2 ^ b2) & ev->c_in[2])) & 1U);

    /* Severing copper trace C2->C3 forces bit 3 carry-in to 0. */
    ev->c_in[3]  = p->cut_c2 ? 0U : ev->c_out[2];
    ev->s[3]     = (fb_u8)((a3 ^ b3 ^ ev->c_in[3]) & 1U);
    ev->c_out[3] = (fb_u8)(((a3 & b3) | ((a3 ^ b3) & ev->c_in[3])) & 1U);

    p->sum_bits = (fb_u8)(ev->s[0] | (ev->s[1] << 1) | (ev->s[2] << 2) | (ev->s[3] << 3));
    p->cout = ev->c_out[3];
}

static fb_u32 adder_sw_a_x(fb_u32 bit) {
    /* bit 3 at x=10, bit 2 at x=38, bit 1 at x=66, bit 0 at x=94 */
    return 10U + (3U - bit) * 28U;
}

static fb_u32 adder_sw_b_x(fb_u32 bit) {
    /* bit 3 at x=136, bit 2 at x=164, bit 1 at x=192, bit 0 at x=220 */
    return 136U + (3U - bit) * 28U;
}

void stitch_adder_init(stitch_adder_t *p, int dark) {
    adder_eval_t ev;
    if (!p) {
        return;
    }
    fb_mem_zero(p, (fb_u32)sizeof(*p));
    p->w = STITCH_ADDER_W;
    p->h = STITCH_ADDER_H;
    p->a_bits = 5U; /* 0101 */
    p->b_bits = 3U; /* 0011 */
    p->cin = 0U;
    p->cut_c2 = 0U;
    p->dark = dark ? 1U : 0U;
    adder_eval(p, &ev);
    stitch_adder_render(p);
    p->dirty = 1U;
}

void stitch_adder_set_theme(stitch_adder_t *p, int dark) {
    fb_u8 nd;
    if (!p) {
        return;
    }
    nd = dark ? 1U : 0U;
    if (p->dark != nd) {
        p->dark = nd;
        p->dirty = 1U;
    }
}

int stitch_adder_pointer(stitch_adder_t *p, fb_u32 lx, fb_u32 ly, fb_u32 buttons, fb_u32 kind) {
    fb_u32 bit;
    int hit = 0;
    if (!p) {
        return 0;
    }
    if (kind != FE_PTR_KIND_DOWN || (buttons & 1U) == 0U) {
        return 0;
    }
    /* Row 1: DIP switches (y = 26..56) */
    if (ly >= 26U && ly <= 56U) {
        for (bit = 0U; bit < 4U; ++bit) {
            fb_u32 ax = adder_sw_a_x(bit);
            fb_u32 bx = adder_sw_b_x(bit);
            if (lx >= ax && lx < ax + 24U) {
                p->a_bits = (fb_u8)((p->a_bits ^ (1U << bit)) & 0x0FU);
                hit = 1;
                break;
            }
            if (lx >= bx && lx < bx + 24U) {
                p->b_bits = (fb_u8)((p->b_bits ^ (1U << bit)) & 0x0FU);
                hit = 1;
                break;
            }
        }
        if (!hit && lx >= 262U && lx <= 308U) {
            p->cin = (fb_u8)((p->cin ^ 1U) & 1U);
            hit = 1;
        }
    }
    /* Middle row: clickable [CUT C2] copper trace pad (x = 140..186, y = 82..118) */
    if (!hit && lx >= 140U && lx <= 186U && ly >= 82U && ly <= 118U) {
        p->cut_c2 = (fb_u8)((p->cut_c2 ^ 1U) & 1U);
        hit = 1;
    }
    if (hit) {
        adder_eval_t ev;
        adder_eval(p, &ev);
        p->dirty = 1U;
    }
    return hit;
}

static void draw_dip_switch(const pane_canvas_t *c, const pane_pal_t *pal,
                            fb_i32 x, fb_i32 y, fb_i32 w, fb_i32 h,
                            const char *label, fb_u8 on, fb_u32 on_hi, fb_u32 on_soft) {
    fb_u32 box_fill = on ? on_soft : pal->bg_well_alt;
    fb_u32 box_bdr  = on ? on_hi : pal->border;
    fb_u32 rock_fill = on ? on_hi : pal->bg_well;
    fb_u32 rock_bdr  = on ? on_hi : pal->border;
    fb_u32 rock_txt  = on ? pal->on_accent : pal->ink_muted;
    const char *val_str = (w > 32) ? (on ? "ON" : "OFF") : (on ? "1" : "0");

    draw_rect_border(c, x, y, w, h, box_fill, box_bdr);
    draw_text_centered(c, x, y + 2, w, 9, label, on ? pal->ink_primary : pal->ink_secondary);
    draw_rect_border(c, x + 3, y + 13, w - 6, h - 16, rock_fill, rock_bdr);
    draw_text_centered(c, x + 3, y + 13, w - 6, h - 16, val_str, rock_txt);
}

static void draw_left_arrow(const pane_canvas_t *c, fb_i32 tip_x, fb_i32 cy, fb_u32 col) {
    px_put(c, tip_x, cy, col);
    draw_vline(c, tip_x + 1, cy - 1, cy + 1, col);
    draw_vline(c, tip_x + 2, cy - 2, cy + 2, col);
}

void stitch_adder_render(stitch_adder_t *p) {
    static const fb_i32 FA_X[4] = { 264, 200, 76, 12 };
    static const fb_i32 FA_W[4] = { 44, 48, 48, 46 };
    static const fb_i32 LED_CX[5] = { 285, 223, 160, 97, 35 }; /* S0, S1, S2, S3, COUT */
    static const char * const LED_LBL[5] = { "S0", "S1", "S2", "S3", "COUT" };
    pane_canvas_t cv;
    const pane_pal_t *pal;
    adder_eval_t ev;
    char str[48];
    fb_buf_t sb;
    fb_u32 bit, total_val, expected_val;
    fb_i32 i;

    if (!p) {
        return;
    }
    p->w = STITCH_ADDER_W;
    p->h = STITCH_ADDER_H;
    p->a_bits &= 0x0FU;
    p->b_bits &= 0x0FU;
    p->cin &= 1U;
    p->cut_c2 = p->cut_c2 ? 1U : 0U;
    adder_eval(p, &ev);

    pal = pane_palette(p->dark);
    canvas_init(&cv, p->pixels, p->w, p->h);

    /* Card backdrop & outer hairline frame */
    draw_rect(&cv, 0, 0, (fb_i32)p->w, (fb_i32)p->h, pal->bg_card);
    draw_rect_outline(&cv, 0, 0, (fb_i32)p->w, (fb_i32)p->h, pal->border_strong);

    /* Subtle PCB silkscreen dot grid in body */
    for (i = 28; i < 176; i += 16) {
        fb_i32 gx;
        for (gx = 12; gx < 312; gx += 16) {
            px_put(&cv, gx, i, pal->grid);
        }
    }

    /* Header strip (y = 1..19) */
    draw_rect(&cv, 1, 1, (fb_i32)p->w - 2, 19, pal->bg_header);
    draw_hline(&cv, 1, (fb_i32)p->w - 2, 20, pal->border);
    draw_text(&cv, 8, 7, "4-BIT RIPPLE ADDER", pal->ink_primary);

    total_val = ((fb_u32)p->cout << 4) | (fb_u32)p->sum_bits;
    expected_val = (fb_u32)p->a_bits + (fb_u32)p->b_bits + (fb_u32)p->cin;
    fb_buf_init(&sb, str, (fb_u32)sizeof(str));
    fb_buf_put_u32(&sb, (fb_u32)p->a_bits);
    fb_buf_putc(&sb, '+');
    fb_buf_put_u32(&sb, (fb_u32)p->b_bits);
    fb_buf_putc(&sb, '+');
    fb_buf_put_u32(&sb, (fb_u32)p->cin);
    fb_buf_putc(&sb, '=');
    fb_buf_put_u32(&sb, total_val);
    fb_buf_puts(&sb, " [");
    buf_put_hex2(&sb, total_val);
    fb_buf_puts(&sb, "H]");
    draw_text(&cv, (fb_i32)p->w - 8 - text_width(str), 7, str,
              (total_val != expected_val) ? pal->vermilion_hi : pal->emerald_hi);

    /* Row 1: Clickable DIP Switches A3..A0, B3..B0, CIN (y = 26..56) */
    for (bit = 0U; bit < 4U; ++bit) {
        char lbl_a[4];
        char lbl_b[4];
        fb_i32 ax = (fb_i32)adder_sw_a_x(bit);
        fb_i32 bx = (fb_i32)adder_sw_b_x(bit);
        fb_u8 av = (fb_u8)((p->a_bits >> bit) & 1U);
        fb_u8 bv = (fb_u8)((p->b_bits >> bit) & 1U);
        lbl_a[0] = 'A'; lbl_a[1] = (char)('0' + bit); lbl_a[2] = '\0';
        lbl_b[0] = 'B'; lbl_b[1] = (char)('0' + bit); lbl_b[2] = '\0';
        draw_dip_switch(&cv, pal, ax, 26, 24, 30, lbl_a, av, pal->cobalt_hi, pal->cobalt_soft);
        draw_dip_switch(&cv, pal, bx, 26, 24, 30, lbl_b, bv, pal->amber_hi, pal->amber_soft);

        /* Input bus stubs dropping below each DIP switch */
        draw_vline(&cv, ax + 12, 56, 62, av ? pal->cobalt_hi : pal->border);
        draw_vline(&cv, bx + 12, 56, 62, bv ? pal->amber_hi : pal->border);
    }
    draw_text(&cv, 125, 38, "+", pal->ink_muted);
    draw_text(&cv, 251, 38, "+", pal->ink_muted);
    draw_dip_switch(&cv, pal, 262, 26, 46, 30, "CIN", p->cin, pal->emerald_hi, pal->emerald_soft);

    /* Horizontal input bus bar routing A/B operands into FA3..FA0 */
    draw_hline(&cv, 22, 290, 62, pal->border);
    draw_hline(&cv, 22, 290, 65, pal->border);
    for (bit = 0U; bit < 4U; ++bit) {
        fb_i32 cx_fa = FA_X[bit] + FA_W[bit] / 2;
        fb_u8 av = (fb_u8)((p->a_bits >> bit) & 1U);
        fb_u8 bv = (fb_u8)((p->b_bits >> bit) & 1U);
        draw_vline(&cv, cx_fa - 7, 62, 74, av ? pal->cobalt_hi : pal->border);
        draw_vline(&cv, cx_fa + 7, 65, 74, bv ? pal->amber_hi : pal->border);
    }

    /* CIN copper trace routing into right edge of FA0 */
    {
        fb_u32 cin_col = p->cin ? pal->emerald_hi : pal->border_strong;
        draw_vline(&cv, 313, 41, 98, cin_col);
        draw_hline(&cv, 308, 313, 41, cin_col);
        draw_hline(&cv, 308, 313, 98, cin_col);
        draw_hline(&cv, 308, 313, 99, cin_col);
        draw_left_arrow(&cv, 309, 98, cin_col);
    }

    /* Middle Row: Carry Traces right-to-left & [CUT C2] Pad */
    {
        /* C1 trace: FA0 (x=264) -> FA1 (x=248) */
        fb_u32 c1_col = ev.c_out[0] ? pal->emerald_hi : pal->border_strong;
        draw_hline(&cv, 248, 264, 98, c1_col);
        draw_hline(&cv, 248, 264, 99, c1_col);
        draw_left_arrow(&cv, 249, 98, c1_col);
        draw_text(&cv, 251, 87, "C1", ev.c_out[0] ? pal->emerald_hi : pal->ink_muted);

        /* C2 bridge trace: FA1 (x=200) -> [CUT C2] (140..186) -> FA2 (x=124) */
        {
            fb_u32 c2_in_col = ev.c_out[1] ? pal->emerald_hi : pal->border_strong;
            fb_u32 c2_out_col = p->cut_c2 ? pal->vermilion_hi : (ev.c_out[2] ? pal->emerald_hi : pal->border_strong);
            draw_hline(&cv, 186, 200, 98, c2_in_col);
            draw_hline(&cv, 186, 200, 99, c2_in_col);
            draw_hline(&cv, 124, 140, 98, c2_out_col);
            draw_hline(&cv, 124, 140, 99, c2_out_col);
            draw_left_arrow(&cv, 125, 98, c2_out_col);
        }

        /* C2->C3 trace: FA2 (x=76) -> FA3 (x=58) */
        if (p->cut_c2) {
            draw_hline(&cv, 71, 76, 98, pal->vermilion_hi);
            draw_hline(&cv, 58, 63, 98, pal->border);
            draw_line(&cv, 64, 95, 70, 101, pal->vermilion_hi);
            draw_line(&cv, 64, 101, 70, 95, pal->vermilion_hi);
            draw_text(&cv, 61, 84, "C3", pal->vermilion_hi);
        } else {
            fb_u32 c3_col = ev.c_in[3] ? pal->emerald_hi : pal->border_strong;
            draw_hline(&cv, 58, 76, 98, c3_col);
            draw_hline(&cv, 58, 76, 99, c3_col);
            draw_left_arrow(&cv, 59, 98, c3_col);
            draw_text(&cv, 61, 87, "C3", ev.c_in[3] ? pal->emerald_hi : pal->ink_muted);
        }
    }

    /* Clickable [CUT C2] pad at exact rect (x=140..186, y=82..118, w=47, h=37) */
    if (p->cut_c2) {
        draw_rect_border(&cv, 140, 82, 47, 37, pal->vermilion_soft, pal->vermilion_hi);
        draw_rect_outline(&cv, 141, 83, 45, 35, pal->vermilion_hi);
        draw_text_centered(&cv, 140, 84, 47, 9, "CUT C2", pal->vermilion_hi);
        /* Broken trace stubs with vivid red X across open gap */
        draw_hline(&cv, 143, 154, 99, pal->vermilion_mid);
        draw_hline(&cv, 143, 154, 100, pal->vermilion_mid);
        draw_hline(&cv, 172, 183, 99, pal->vermilion_mid);
        draw_hline(&cv, 172, 183, 100, pal->vermilion_mid);
        draw_line(&cv, 156, 93, 170, 106, pal->vermilion_hi);
        draw_line(&cv, 157, 93, 171, 106, pal->vermilion_hi);
        draw_line(&cv, 156, 106, 170, 93, pal->vermilion_hi);
        draw_line(&cv, 157, 106, 171, 93, pal->vermilion_hi);
        draw_text_centered(&cv, 140, 108, 47, 9, "OPEN!", pal->vermilion_hi);
    } else {
        fb_u32 trace_col = ev.c_out[2] ? pal->emerald_hi : pal->amber_hi;
        draw_rect_border(&cv, 140, 82, 47, 37, pal->bg_well, pal->amber_hi);
        draw_text_centered(&cv, 140, 84, 47, 9, "CUT C2", pal->ink_primary);
        /* Intact copper bridge with solder pads */
        draw_hline(&cv, 145, 181, 99, trace_col);
        draw_hline(&cv, 145, 181, 100, trace_col);
        draw_circle_fill(&cv, 147, 99, 3, pal->amber_hi);
        draw_circle_fill(&cv, 179, 99, 3, pal->amber_hi);
        draw_text_centered(&cv, 140, 108, 47, 9, "INTACT", pal->emerald_hi);
    }

    /* Four Full-Adder IC boxes: FA3, FA2, FA1, FA0 (y = 74..122) */
    for (bit = 0U; bit < 4U; ++bit) {
        fb_i32 fx = FA_X[bit];
        fb_i32 fw = FA_W[bit];
        fb_u8 av = (fb_u8)((p->a_bits >> bit) & 1U);
        fb_u8 bv = (fb_u8)((p->b_bits >> bit) & 1U);
        fb_u8 sv = ev.s[bit];
        fb_u32 hdr_col = sv ? pal->emerald_hi : pal->bg_well_alt;
        fb_u32 hdr_txt = sv ? pal->on_accent : pal->ink_primary;
        char ic_lbl[4];
        char ab_lbl[8];
        char s_lbl[8];

        draw_rect_border(&cv, fx, 74, fw, 48, pal->bg_well, sv ? pal->emerald_hi : pal->border_strong);
        draw_rect(&cv, fx + 1, 75, fw - 2, 12, hdr_col);
        ic_lbl[0] = 'F'; ic_lbl[1] = 'A'; ic_lbl[2] = (char)('0' + bit); ic_lbl[3] = '\0';
        draw_text_centered(&cv, fx, 76, fw, 10, ic_lbl, hdr_txt);

        /* Operand bits + carry-in inside IC */
        ab_lbl[0] = (char)('0' + av);
        ab_lbl[1] = '+';
        ab_lbl[2] = (char)('0' + bv);
        ab_lbl[3] = '+';
        ab_lbl[4] = (char)('0' + ev.c_in[bit]);
        ab_lbl[5] = '\0';
        draw_text_centered(&cv, fx, 91, fw, 9, ab_lbl, pal->ink_secondary);

        /* Sum output badge inside IC */
        s_lbl[0] = 'S'; s_lbl[1] = '='; s_lbl[2] = (char)('0' + sv); s_lbl[3] = '\0';
        draw_text_centered(&cv, fx, 106, fw, 9, s_lbl, sv ? pal->emerald_hi : pal->ink_muted);

        /* Output trace dropping to S0..S3 LEDs */
        {
            fb_i32 sx_top = fx + fw / 2;
            fb_i32 sx_led = LED_CX[bit];
            fb_u32 scol = sv ? pal->emerald_hi : pal->border;
            draw_vline(&cv, sx_top, 122, 132, scol);
            draw_hline(&cv, sx_top, sx_led, 132, scol);
            draw_vline(&cv, sx_led, 132, 141, scol);
        }
    }

    /* Carry-out trace from left of FA3 down to COUT LED */
    {
        fb_u32 cout_col = p->cout ? pal->amber_hi : pal->border;
        draw_hline(&cv, 6, 12, 98, cout_col);
        draw_vline(&cv, 6, 98, 151, cout_col);
        draw_hline(&cv, 6, LED_CX[4] - 11, 151, cout_col);
    }

    /* Bottom LEDs: COUT, S3, S2, S1, S0 (y = 142..176) */
    for (i = 0; i < 5; ++i) {
        fb_i32 cx = LED_CX[i];
        fb_i32 cy = 151;
        fb_u8 on = (i == 4) ? p->cout : ev.s[i];
        fb_u32 on_col = (i == 4) ? pal->amber_hi : pal->emerald_hi;
        fb_u32 glow_col = (i == 4) ? pal->amber_mid : pal->emerald_glow;

        if (on) {
            draw_circle_glow(&cv, cx, cy, 9, 12, glow_col, p->dark ? 110U : 75U);
            draw_circle_fill(&cv, cx, cy, 9, on_col);
            draw_circle_ring(&cv, cx, cy, 9, pal->border_strong);
            px_put(&cv, cx - 5, cy - 5, pal->highlight_dot);
            px_put(&cv, cx - 4, cy - 5, pal->highlight_dot);
            draw_text_centered(&cv, cx - 6, cy - 4, 13, 9, "1", pal->on_accent);
        } else {
            draw_circle_fill(&cv, cx, cy, 9, pal->led_off_fill);
            draw_circle_ring(&cv, cx, cy, 9, pal->led_off_ring);
            draw_text_centered(&cv, cx - 6, cy - 4, 13, 9, "0", pal->ink_muted);
        }
        draw_text_centered(&cv, cx - 18, 165, 36, 9, LED_LBL[i],
                           on ? pal->ink_primary : pal->ink_secondary);
    }

    /* Status Footer Strip (y = 179..198) */
    draw_hline(&cv, 1, (fb_i32)p->w - 2, 179, pal->border);
    draw_rect(&cv, 1, 180, (fb_i32)p->w - 2, 19, pal->bg_header);
    if (p->cut_c2) {
        draw_text(&cv, 8, 186, "CARRY C2: SEVERED!", pal->vermilion_hi);
    } else {
        draw_text(&cv, 8, 186, "CARRY C2: INTACT", pal->emerald_hi);
    }

    fb_buf_init(&sb, str, (fb_u32)sizeof(str));
    fb_buf_puts(&sb, "SUM:");
    fb_buf_putc(&sb, (char)('0' + ev.s[3]));
    fb_buf_putc(&sb, (char)('0' + ev.s[2]));
    fb_buf_putc(&sb, (char)('0' + ev.s[1]));
    fb_buf_putc(&sb, (char)('0' + ev.s[0]));
    fb_buf_puts(&sb, " C:");
    fb_buf_putc(&sb, (char)('0' + p->cout));
    draw_text(&cv, (fb_i32)p->w - 8 - text_width(str), 186, str, pal->ink_primary);

    p->dirty = 0U;
}
