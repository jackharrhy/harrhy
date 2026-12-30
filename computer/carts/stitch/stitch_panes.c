#include "stitch_panes.h"
#include "fb_canvas.h"
/* ============================================================================
 * 2. ANIMATED 3D WIREFRAME CUBE & OSCILLOSCOPE PANE (INDEPENDENT INSTANCES)
 * ============================================================================ */

static const float g_cube_verts[8][3] = {
    { -1.0f, -1.0f, -1.0f },
    {  1.0f, -1.0f, -1.0f },
    {  1.0f,  1.0f, -1.0f },
    { -1.0f,  1.0f, -1.0f },
    { -1.0f, -1.0f,  1.0f },
    {  1.0f, -1.0f,  1.0f },
    {  1.0f,  1.0f,  1.0f },
    { -1.0f,  1.0f,  1.0f }
};

static const fb_u8 g_cube_edges[12][2] = {
    { 0U, 1U }, { 1U, 2U }, { 2U, 3U }, { 3U, 0U },
    { 4U, 5U }, { 5U, 6U }, { 6U, 7U }, { 7U, 4U },
    { 0U, 4U }, { 1U, 5U }, { 2U, 6U }, { 3U, 7U }
};

static void cube_mark_full(stitch_cube_t *p) {
    p->dirty = 1U;
    p->full_redraw = 1U;
    p->dirty_x = 0U;
    p->dirty_y = 0U;
    p->dirty_w = p->w;
    p->dirty_h = p->h;
}

static void cube_set_anim_dirty(stitch_cube_t *p) {
    p->dirty_x = 0U;
    p->dirty_y = STITCH_CUBE_HDR_H;
    p->dirty_w = p->w;
    p->dirty_h = (p->h > STITCH_CUBE_HDR_H + 2U) ? (p->h - STITCH_CUBE_HDR_H - 2U) : 1U;
}

void stitch_cube_init(stitch_cube_t *p, fb_u32 instance_tag, fb_u32 w, fb_u32 h, int dark) {
    if (!p) {
        return;
    }
    fb_mem_zero(p, (fb_u32)sizeof(*p));
    p->w = clamp_u32((w == 0U) ? STITCH_CUBE_DEF_W : w, STITCH_CUBE_MIN_W, STITCH_PANE_MAX_W);
    p->h = clamp_u32((h == 0U) ? STITCH_CUBE_DEF_H : h, STITCH_CUBE_MIN_H, STITCH_PANE_MAX_H);
    p->phase_ticks = 0U;
    p->instance_tag = instance_tag;
    p->spin_dir = 1;
    p->paused = 0U;
    p->dark = dark ? 1U : 0U;
    cube_mark_full(p);
    stitch_cube_render(p);
    cube_mark_full(p);
}

void stitch_cube_resize(stitch_cube_t *p, fb_u32 new_w, fb_u32 new_h) {
    fb_u32 cw, ch;
    if (!p) {
        return;
    }
    cw = clamp_u32(new_w, STITCH_CUBE_MIN_W, STITCH_PANE_MAX_W);
    ch = clamp_u32(new_h, STITCH_CUBE_MIN_H, STITCH_PANE_MAX_H);
    if (cw != p->w || ch != p->h) {
        p->w = cw;
        p->h = ch;
        cube_mark_full(p);
    }
}

void stitch_cube_set_theme(stitch_cube_t *p, int dark) {
    fb_u8 nd;
    if (!p) {
        return;
    }
    nd = dark ? 1U : 0U;
    if (p->dark != nd) {
        p->dark = nd;
        cube_mark_full(p);
    }
}

void stitch_cube_toggle_pause(stitch_cube_t *p) {
    if (!p) {
        return;
    }
    p->paused = p->paused ? 0U : 1U;
    cube_mark_full(p);
}

int stitch_cube_tick(stitch_cube_t *p) {
    if (!p || p->paused != 0U) {
        return 0;
    }
    p->phase_ticks += 1U;
    p->dirty = 1U;
    if (p->full_redraw != 0U) {
        p->dirty_x = 0U;
        p->dirty_y = 0U;
        p->dirty_w = p->w;
        p->dirty_h = p->h;
    } else {
        cube_set_anim_dirty(p);
    }
    return 1;
}

int stitch_cube_pointer(stitch_cube_t *p, fb_u32 lx, fb_u32 ly, fb_u32 buttons, fb_u32 kind) {
    if (!p) {
        return 0;
    }
    if (kind == FE_PTR_KIND_DOWN && (buttons & 1U) != 0U && lx < p->w && ly < p->h) {
        p->spin_dir = (p->spin_dir >= 0) ? -1 : 1;
        cube_mark_full(p);
        return 1;
    }
    return 0;
}

void stitch_cube_render(stitch_cube_t *p) {
    pane_canvas_t cv;
    const pane_pal_t *pal;
    fb_u32 accent_hi, accent_mid, accent_soft;
    fb_i32 w, h, vx, vy, vw, vh, ox, oy, ow, oh;
    float t_f, dir_f, yaw, pitch, roll;
    float sy, cy, sp, cp, sr, cr;
    fb_i32 px_v[8], py_v[8];
    float pz_v[8];
    fb_u8 order[12];
    float ez[12];
    fb_i32 i, j;
    char str[32];
    fb_buf_t sb;

    if (!p) {
        return;
    }
    p->w = clamp_u32(p->w, STITCH_CUBE_MIN_W, STITCH_PANE_MAX_W);
    p->h = clamp_u32(p->h, STITCH_CUBE_MIN_H, STITCH_PANE_MAX_H);
    w = (fb_i32)p->w;
    h = (fb_i32)p->h;

    pal = pane_palette(p->dark);
    if ((p->instance_tag & 1U) == 0U) {
        accent_hi   = pal->cobalt_hi;
        accent_mid  = pal->cobalt_mid;
        accent_soft = pal->cobalt_soft;
    } else {
        accent_hi   = pal->amber_hi;
        accent_mid  = pal->amber_mid;
        accent_soft = pal->amber_soft;
    }

    canvas_init(&cv, p->pixels, p->w, p->h);

    /* Static chrome (header + outer frame): painted on full_redraw */
    if (p->full_redraw != 0U) {
        draw_rect(&cv, 0, 0, w, h, pal->bg_card);
        draw_rect_outline(&cv, 0, 0, w, h, pal->border_strong);

        /* Top header strip y = 1..16, divider at y = 17 */
        draw_rect(&cv, 1, 1, w - 2, (fb_i32)STITCH_CUBE_HDR_H - 2, pal->bg_header);
        draw_hline(&cv, 1, w - 2, (fb_i32)STITCH_CUBE_HDR_H - 1, pal->border);
        draw_circle_fill(&cv, 9, 9, 3, accent_hi);

        fb_buf_init(&sb, str, (fb_u32)sizeof(str));
        if (p->instance_tag == 0U) {
            fb_buf_puts(&sb, "CUBE A");
        } else if (p->instance_tag == 1U) {
            fb_buf_puts(&sb, "CUBE B");
        } else {
            fb_buf_puts(&sb, "CUBE #");
            fb_buf_put_u32(&sb, p->instance_tag);
        }
        draw_text(&cv, 17, 6, str, pal->ink_primary);

        {
            const char *dir_lbl = (p->spin_dir >= 0) ? "SPIN:CW" : "SPIN:CCW";
            draw_text(&cv, w - 7 - text_width(dir_lbl), 6, dir_lbl, pal->ink_secondary);
        }
    }

    /* Animated interior band: y = [STITCH_CUBE_HDR_H .. h - 2) */
    canvas_set_clip(&cv, 0, (fb_i32)STITCH_CUBE_HDR_H, w, h - 2);
    draw_rect(&cv, 1, (fb_i32)STITCH_CUBE_HDR_H, w - 2, h - (fb_i32)STITCH_CUBE_HDR_H - 2, pal->bg_card);
    draw_vline(&cv, 0, (fb_i32)STITCH_CUBE_HDR_H, h - 3, pal->border_strong);
    draw_vline(&cv, w - 1, (fb_i32)STITCH_CUBE_HDR_H, h - 3, pal->border_strong);

    /* 3D Cube Viewport */
    vx = 6;
    vy = (fb_i32)STITCH_CUBE_HDR_H + 3;
    vw = w - 12;
    vh = h - 46 - vy - 4;
    if (vh < 28) {
        vh = 28;
    }

    draw_rect_border(&cv, vx, vy, vw, vh, pal->bg_well, pal->border);
    canvas_set_clip(&cv, vx + 1, vy + 1, vx + vw - 1, vy + vh - 1);

    /* Subtle hairline graticule grid inside 3D viewport */
    for (i = vx + 16; i < vx + vw - 1; i += 16) {
        draw_vline(&cv, i, vy + 1, vy + vh - 2, pal->grid);
    }
    for (i = vy + 16; i < vy + vh - 1; i += 16) {
        draw_hline(&cv, vx + 1, vx + vw - 2, i, pal->grid);
    }
    draw_hline(&cv, vx + 1, vx + vw - 2, vy + vh / 2, accent_soft);
    draw_vline(&cv, vx + vw / 2, vy + 1, vy + vh - 2, accent_soft);

    /* Compute 3D cube rotation angles (pure C89 Taylor sin/cos) */
    t_f = (float)(p->phase_ticks % 12000U);
    dir_f = (p->spin_dir >= 0) ? 1.0f : -1.0f;
    yaw   = ((p->instance_tag & 1U) ? 1.25f : 0.45f) + dir_f * t_f * 0.055f;
    pitch = ((p->instance_tag & 1U) ? 0.62f : 0.38f) + t_f * 0.029f;
    roll  = dir_f * 0.22f + dir_f * t_f * 0.015f;

    s_sincos(yaw, &sy, &cy);
    s_sincos(pitch, &sp, &cp);
    s_sincos(roll, &sr, &cr);

    {
        float min_dim = (float)((vw < vh) ? vw : vh);
        float scale = min_dim * 0.72f;
        float cx_f = (float)vx + (float)vw * 0.5f;
        float cy_f = (float)vy + (float)vh * 0.5f;

        for (i = 0; i < 8; ++i) {
            float x0 = g_cube_verts[i][0];
            float y0 = g_cube_verts[i][1];
            float z0 = g_cube_verts[i][2];
            /* Rotate Y (yaw) */
            float x1 = x0 * cy + z0 * sy;
            float y1 = y0;
            float z1 = -x0 * sy + z0 * cy;
            /* Rotate X (pitch) */
            float x2 = x1;
            float y2 = y1 * cp - z1 * sp;
            float z2 = y1 * sp + z1 * cp;
            /* Rotate Z (roll) */
            float x3 = x2 * cr - y2 * sr;
            float y3 = x2 * sr + y2 * cr;
            float z3 = z2;
            float inv_z = 1.0f / (z3 + 4.0f);

            px_v[i] = (fb_i32)(cx_f + x3 * scale * inv_z + 0.5f);
            py_v[i] = (fb_i32)(cy_f - y3 * scale * inv_z + 0.5f);
            pz_v[i] = z3;
        }
    }

    /* Sort 12 edges back-to-front (largest z first, smallest/closest z last) */
    for (i = 0; i < 12; ++i) {
        order[i] = (fb_u8)i;
        ez[i] = 0.5f * (pz_v[g_cube_edges[i][0]] + pz_v[g_cube_edges[i][1]]);
    }
    for (i = 1; i < 12; ++i) {
        fb_u8 key_o = order[i];
        float key_z = ez[i];
        j = i - 1;
        while (j >= 0 && ez[j] < key_z) {
            order[j + 1] = order[j];
            ez[j + 1] = ez[j];
            --j;
        }
        order[j + 1] = key_o;
        ez[j + 1] = key_z;
    }

    /* Render edges with depth-based brightness */
    for (i = 0; i < 12; ++i) {
        fb_u8 ei = order[i];
        fb_u8 a = g_cube_edges[ei][0];
        fb_u8 b = g_cube_edges[ei][1];
        if (ez[i] <= 0.15f) {
            draw_line_glow(&cv, px_v[a], py_v[a], px_v[b], py_v[b], accent_hi, p->dark ? 95U : 65U);
        } else {
            draw_line(&cv, px_v[a], py_v[a], px_v[b], py_v[b], accent_mid);
        }
    }

    /* Corner vertex dots */
    for (i = 0; i < 8; ++i) {
        if (pz_v[i] <= 0.15f) {
            draw_circle_fill(&cv, px_v[i], py_v[i], 2, accent_hi);
            px_put(&cv, px_v[i], py_v[i], pal->highlight_dot);
        } else {
            draw_circle_fill(&cv, px_v[i], py_v[i], 1, accent_mid);
        }
    }

    /* Bottom Oscilloscope Spectrum Strip (y = h - 46 .. h - 6) */
    canvas_set_clip(&cv, 0, (fb_i32)STITCH_CUBE_HDR_H, w, h - 2);
    ox = 6;
    oy = h - 46;
    ow = w - 12;
    oh = 40;
    draw_rect_border(&cv, ox, oy, ow, oh, pal->bg_well, pal->border);

    /* Oscilloscope waveform region (top 24px of strip) */
    canvas_set_clip(&cv, ox + 1, oy + 1, ox + ow - 1, oy + 25);
    {
        fb_i32 wave_cy = oy + 13;
        fb_i32 prev_y = wave_cy;
        fb_i32 x_start = ox + 2;
        fb_i32 x_end = ox + ow - 3;
        float span = (float)((x_end > x_start) ? (x_end - x_start) : 1);
        float phase = dir_f * t_f * 0.14f + ((p->instance_tag & 1U) ? 1.57f : 0.0f);
        fb_i32 x;

        draw_hline(&cv, ox + 1, ox + ow - 2, wave_cy, pal->grid);
        for (x = ox + 16; x < ox + ow - 2; x += 16) {
            draw_vline(&cv, x, oy + 2, oy + 24, pal->grid);
        }

        for (x = x_start; x <= x_end; ++x) {
            float u = ((float)(x - x_start) / span) * STITCH_TWO_PI;
            float s1, c1, s2, c2, s3, c3, amp;
            fb_i32 cur_y;
            if ((p->instance_tag & 1U) == 0U) {
                s_sincos(u * 2.0f + phase, &s1, &c1);
                s_sincos(u * 5.0f - phase * 1.5f, &s2, &c2);
                s_sincos(u * 9.0f + phase * 0.7f, &s3, &c3);
                amp = 0.56f * s1 + 0.28f * s2 + 0.16f * c3;
            } else {
                s_sincos(u * 3.0f + phase, &s1, &c1);
                s_sincos(u * 6.0f + phase * 1.3f, &s2, &c2);
                s_sincos(u * 10.0f - phase * 0.8f, &s3, &c3);
                amp = 0.54f * c1 + 0.30f * s2 + 0.16f * s3;
            }
            cur_y = wave_cy - (fb_i32)(amp * 10.0f);
            if (cur_y < oy + 2) cur_y = oy + 2;
            if (cur_y > oy + 24) cur_y = oy + 24;
            if (x == x_start) {
                px_put(&cv, x, cur_y, accent_hi);
            } else {
                fb_i32 ya = (prev_y < cur_y) ? prev_y : cur_y;
                fb_i32 yb = (prev_y > cur_y) ? prev_y : cur_y;
                px_blend(&cv, x, ya - 1, accent_hi, 85U);
                draw_vline(&cv, x, ya, yb, accent_hi);
                px_blend(&cv, x, yb + 1, accent_hi, 85U);
            }
            prev_y = cur_y;
        }
    }

    /* Bottom status row inside oscilloscope strip: TICK NNNN + [RUN]/[PAUSED] pill */
    canvas_set_clip(&cv, ox + 1, oy + 25, ox + ow - 1, oy + oh - 1);
    draw_hline(&cv, ox + 1, ox + ow - 2, oy + 25, pal->border);
    draw_rect(&cv, ox + 1, oy + 26, ow - 2, oh - 27, pal->bg_header);

    fb_buf_init(&sb, str, (fb_u32)sizeof(str));
    fb_buf_puts(&sb, "TICK ");
    buf_put_u32_pad(&sb, p->phase_ticks, 4U);
    draw_text(&cv, ox + 4, oy + 29, str, pal->ink_primary);

    {
        const char *pill_txt = p->paused ? "PAUSED" : "RUN";
        fb_i32 pw = text_width(pill_txt) + 8;
        fb_i32 px0 = ox + ow - 3 - pw;
        fb_u32 p_fill = p->paused ? pal->amber_hi : pal->emerald_hi;
        draw_rect(&cv, px0, oy + 27, pw, 11, p_fill);
        draw_text_centered(&cv, px0, oy + 27, pw, 11, pill_txt, pal->on_accent);
    }

    if (p->full_redraw != 0U) {
        p->dirty_x = 0U;
        p->dirty_y = 0U;
        p->dirty_w = p->w;
        p->dirty_h = p->h;
        p->full_redraw = 0U;
    } else {
        cube_set_anim_dirty(p);
    }
    p->dirty = 0U;
}

/* ============================================================================
 * 3. REAL NESTED STITCH-IN-STITCH DESKTOP PANE (2 LEAVES WITH local_id == 1)
 * ============================================================================ */

static void nested_layout(stitch_nested_t *p) {
    fb_u32 margin = 8U;
    fb_u32 gap = 8U;
    fb_u32 top_y = STITCH_NESTED_TOP_H + margin;
    fb_u32 avail_w = p->w - margin * 2U - gap;
    fb_u32 lw0 = avail_w / 2U;
    fb_u32 lw1 = avail_w - lw0;
    fb_u32 lh = p->h - top_y - margin;

    p->leaves[0].x = margin;
    p->leaves[0].y = top_y;
    p->leaves[0].w = lw0;
    p->leaves[0].h = lh;

    p->leaves[1].x = margin + lw0 + gap;
    p->leaves[1].y = top_y;
    p->leaves[1].w = lw1;
    p->leaves[1].h = lh;
}

void stitch_nested_init(stitch_nested_t *p, fb_u32 w, fb_u32 h, int dark) {
    if (!p) {
        return;
    }
    fb_mem_zero(p, (fb_u32)sizeof(*p));
    p->w = clamp_u32((w == 0U) ? STITCH_NESTED_DEF_W : w, STITCH_NESTED_MIN_W, STITCH_PANE_MAX_W);
    p->h = clamp_u32((h == 0U) ? STITCH_NESTED_DEF_H : h, STITCH_NESTED_MIN_H, STITCH_PANE_MAX_H);

    /* Both leaves intentionally share local_id == 1U to prove nested namespace isolation. */
    p->leaves[0].local_id = 1U;
    p->leaves[0].accent_idx = 0U;
    p->leaves[1].local_id = 1U;
    p->leaves[1].accent_idx = 1U;

    p->focused_leaf = 0U;
    p->captured_leaf = 0xFFFFFFFFU;
    p->fs_toggles = 0U;
    p->is_fullscreen = 0U;
    p->dark = dark ? 1U : 0U;
    nested_layout(p);

    stitch_nested_render(p);
    p->dirty = 1U;
}

void stitch_nested_resize(stitch_nested_t *p, fb_u32 new_w, fb_u32 new_h) {
    fb_u32 cw, ch;
    if (!p) {
        return;
    }
    cw = clamp_u32(new_w, STITCH_NESTED_MIN_W, STITCH_PANE_MAX_W);
    ch = clamp_u32(new_h, STITCH_NESTED_MIN_H, STITCH_PANE_MAX_H);
    if (cw != p->w || ch != p->h) {
        p->w = cw;
        p->h = ch;
        nested_layout(p);
        p->dirty = 1U;
    }
}

void stitch_nested_set_theme(stitch_nested_t *p, int dark) {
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

void stitch_nested_set_fullscreen(stitch_nested_t *p, int fs) {
    fb_u8 nfs;
    if (!p) {
        return;
    }
    nfs = fs ? 1U : 0U;
    if (p->is_fullscreen != nfs) {
        p->is_fullscreen = nfs;
        p->fs_toggles += 1U;
        p->dirty = 1U;
    }
}

int stitch_nested_pointer(stitch_nested_t *p, fb_u32 lx, fb_u32 ly, fb_u32 buttons, fb_u32 kind) {
    fb_u32 i;
    if (!p) {
        return 0;
    }
    if (kind == FE_PTR_KIND_DOWN && (buttons & 1U) != 0U) {
        for (i = 0U; i < 2U; ++i) {
            stitch_nested_leaf_t *lf = &p->leaves[i];
            if (lx >= lf->x && lx < lf->x + lf->w && ly >= lf->y && ly < lf->y + lf->h) {
                p->focused_leaf = i;
                p->captured_leaf = i;
                p->leaves[0].captured = (fb_u8)((i == 0U) ? 1U : 0U);
                p->leaves[1].captured = (fb_u8)((i == 1U) ? 1U : 0U);
                lf->last_cx = lx - lf->x;
                lf->last_cy = ly - lf->y;
                lf->hit_count += 1U;
                p->dirty = 1U;
                return 1;
            }
        }
        if (p->captured_leaf < 2U) {
            p->captured_leaf = 0xFFFFFFFFU;
            p->leaves[0].captured = 0U;
            p->leaves[1].captured = 0U;
            p->dirty = 1U;
            return 1;
        }
        return 0;
    }

    if (kind == FE_PTR_KIND_MOVE) {
        if (p->captured_leaf < 2U) {
            stitch_nested_leaf_t *lf = &p->leaves[p->captured_leaf];
            fb_u32 cx, cy;
            if (lf->w == 0U || lf->h == 0U) {
                return 0;
            }
            if (lx <= lf->x) {
                cx = 0U;
            } else if (lx - lf->x >= lf->w) {
                cx = lf->w - 1U;
            } else {
                cx = lx - lf->x;
            }
            if (ly <= lf->y) {
                cy = 0U;
            } else if (ly - lf->y >= lf->h) {
                cy = lf->h - 1U;
            } else {
                cy = ly - lf->y;
            }
            lf->last_cx = cx;
            lf->last_cy = cy;
            lf->drag_count += 1U;
            p->dirty = 1U;
            return 1;
        }
        return 0;
    }

    if (kind == FE_PTR_KIND_UP || kind == FE_PTR_KIND_LEAVE) {
        if (p->captured_leaf < 2U || p->leaves[0].captured != 0U || p->leaves[1].captured != 0U) {
            p->captured_leaf = 0xFFFFFFFFU;
            p->leaves[0].captured = 0U;
            p->leaves[1].captured = 0U;
            p->dirty = 1U;
            return 1;
        }
        return 0;
    }

    return 0;
}

int stitch_nested_key(stitch_nested_t *p, fb_u32 code, fb_u32 state) {
    if (!p || state != 1U) {
        return 0;
    }
    if (code == 43U) { /* USB HID Tab */
        p->focused_leaf = (p->focused_leaf == 0U) ? 1U : 0U;
        p->dirty = 1U;
        return 1;
    }
    return 0;
}

void stitch_nested_render(stitch_nested_t *p) {
    pane_canvas_t cv;
    const pane_pal_t *pal;
    fb_i32 w, h;
    fb_u32 i;
    char str[48];
    fb_buf_t sb;

    if (!p) {
        return;
    }
    p->w = clamp_u32(p->w, STITCH_NESTED_MIN_W, STITCH_PANE_MAX_W);
    p->h = clamp_u32(p->h, STITCH_NESTED_MIN_H, STITCH_PANE_MAX_H);
    nested_layout(p);
    w = (fb_i32)p->w;
    h = (fb_i32)p->h;

    pal = pane_palette(p->dark);
    canvas_init(&cv, p->pixels, p->w, p->h);

    /* Outer desktop canvas + subtle dotted backdrop */
    draw_rect(&cv, 0, 0, w, h, pal->bg_card);
    draw_rect_outline(&cv, 0, 0, w, h, pal->border_strong);
    {
        fb_i32 gy, gx;
        for (gy = (fb_i32)STITCH_NESTED_TOP_H + 6; gy < h - 4; gy += 12) {
            for (gx = 6; gx < w - 4; gx += 12) {
                px_put(&cv, gx, gy, pal->grid);
            }
        }
    }

    /* Mini-Stitch Topbar (y = 1..21) */
    draw_rect(&cv, 1, 1, w - 2, (fb_i32)STITCH_NESTED_TOP_H - 1, pal->bg_header);
    draw_hline(&cv, 1, w - 2, (fb_i32)STITCH_NESTED_TOP_H, pal->border);

    draw_text(&cv, 7, 8, (w >= 250) ? "NESTED STITCH" : "NESTED", pal->ink_primary);

    /* [FS:0] or [FS:1 #N] badge */
    fb_buf_init(&sb, str, (fb_u32)sizeof(str));
    fb_buf_puts(&sb, "[FS:");
    fb_buf_put_u32(&sb, (fb_u32)p->is_fullscreen);
    if (p->fs_toggles > 0U && w >= 220) {
        fb_buf_puts(&sb, " #");
        fb_buf_put_u32(&sb, p->fs_toggles);
    }
    fb_buf_putc(&sb, ']');
    {
        fb_i32 fs_x = (w >= 250) ? 94 : 50;
        draw_text(&cv, fs_x, 8, str, p->is_fullscreen ? pal->emerald_hi : pal->ink_secondary);
    }

    /* Right side focus readout: FOC:A / FOC:B */
    {
        const char *foc_str = (p->focused_leaf == 0U) ? "FOC:A" : "FOC:B";
        fb_u32 foc_col = (p->focused_leaf == 0U) ? pal->cobalt_hi : pal->vermilion_hi;
        draw_text(&cv, w - 7 - text_width(foc_str), 8, foc_str, foc_col);
    }

    /* Render both nested child leaves (both have local_id == 1U) */
    for (i = 0U; i < 2U; ++i) {
        const stitch_nested_leaf_t *lf = &p->leaves[i];
        int focused = (p->focused_leaf == i);
        fb_u32 acc_hi   = (lf->accent_idx == 0U) ? pal->cobalt_hi : pal->vermilion_hi;
        fb_u32 acc_soft = (lf->accent_idx == 0U) ? pal->cobalt_soft : pal->vermilion_soft;
        fb_i32 lx = (fb_i32)lf->x;
        fb_i32 ly = (fb_i32)lf->y;
        fb_i32 lw = (fb_i32)lf->w;
        fb_i32 lh = (fb_i32)lf->h;
        fb_i32 title_h = 16;
        fb_i32 stat_h = 22;
        fb_i32 gx = lx + 4;
        fb_i32 gy = ly + title_h + 3;
        fb_i32 gw = lw - 8;
        fb_i32 gh = lh - title_h - stat_h - 6;
        fb_i32 c_idx, r_idx;

        canvas_set_clip(&cv, lx, ly, lx + lw, ly + lh);

        /* Leaf window body & active focus border */
        draw_rect(&cv, lx, ly, lw, lh, pal->bg_card);
        if (focused) {
            draw_rect_outline(&cv, lx, ly, lw, lh, acc_hi);
            draw_rect_outline(&cv, lx + 1, ly + 1, lw - 2, lh - 2, acc_hi);
        } else {
            draw_rect_outline(&cv, lx, ly, lw, lh, pal->border);
        }

        /* Leaf title bar */
        draw_rect(&cv, lx + 2, ly + 2, lw - 4, title_h - 2, focused ? acc_hi : pal->bg_well_alt);
        draw_hline(&cv, lx + 1, lx + lw - 2, ly + title_h, pal->border);

        fb_buf_init(&sb, str, (fb_u32)sizeof(str));
        fb_buf_puts(&sb, (i == 0U) ? "LEAF A (ID=" : "LEAF B (ID=");
        fb_buf_put_u32(&sb, lf->local_id);
        fb_buf_putc(&sb, ')');
        draw_text(&cv, lx + 5, ly + 5, str, focused ? pal->on_accent : pal->ink_secondary);

        /* Interactive 8x4 pixel grid area */
        if (gw > 8 && gh > 8) {
            draw_rect_border(&cv, gx, gy, gw, gh, pal->bg_well, pal->border);
            canvas_set_clip(&cv, gx + 1, gy + 1, gx + gw - 1, gy + gh - 1);

            /* Highlight active cell containing (last_cx, last_cy) after first hit */
            if (lf->hit_count > 0U) {
                fb_i32 mx = lx + (fb_i32)lf->last_cx;
                fb_i32 my = ly + (fb_i32)lf->last_cy;
                if (mx >= gx && mx < gx + gw && my >= gy && my < gy + gh) {
                    fb_i32 cell_c = ((mx - gx) * 8) / gw;
                    fb_i32 cell_r = ((my - gy) * 4) / gh;
                    fb_i32 cx0 = gx + (cell_c * gw) / 8;
                    fb_i32 cx1 = gx + ((cell_c + 1) * gw) / 8;
                    fb_i32 cy0 = gy + (cell_r * gh) / 4;
                    fb_i32 cy1 = gy + ((cell_r + 1) * gh) / 4;
                    draw_rect(&cv, cx0 + 1, cy0 + 1, cx1 - cx0 - 1, cy1 - cy0 - 1, acc_soft);
                }
            }

            /* 8x4 grid lines */
            for (c_idx = 1; c_idx < 8; ++c_idx) {
                fb_i32 x_line = gx + (c_idx * gw) / 8;
                draw_vline(&cv, x_line, gy + 1, gy + gh - 2, pal->grid);
            }
            for (r_idx = 1; r_idx < 4; ++r_idx) {
                fb_i32 y_line = gy + (r_idx * gh) / 4;
                draw_hline(&cv, gx + 1, gx + gw - 2, y_line, pal->grid);
            }

            /* Crisp crosshair marker at (last_cx, last_cy) */
            if (lf->hit_count > 0U || lf->drag_count > 0U) {
                fb_i32 mx = lx + (fb_i32)lf->last_cx;
                fb_i32 my = ly + (fb_i32)lf->last_cy;
                if (mx < gx + 2) mx = gx + 2;
                if (mx > gx + gw - 3) mx = gx + gw - 3;
                if (my < gy + 2) my = gy + 2;
                if (my > gy + gh - 3) my = gy + gh - 3;

                draw_hline(&cv, gx + 1, gx + gw - 2, my, acc_soft);
                draw_vline(&cv, mx, gy + 1, gy + gh - 2, acc_soft);
                draw_hline(&cv, mx - 6, mx + 6, my, acc_hi);
                draw_vline(&cv, mx, my - 6, my + 6, acc_hi);
                draw_circle_ring(&cv, mx, my, 4, acc_hi);
                px_put(&cv, mx, my, pal->highlight_dot);
            }
        }

        /* Bottom status readout strip inside leaf */
        canvas_set_clip(&cv, lx + 2, ly + lh - stat_h, lx + lw - 2, ly + lh - 2);
        draw_hline(&cv, lx + 2, lx + lw - 3, ly + lh - stat_h, pal->border);
        draw_rect(&cv, lx + 2, ly + lh - stat_h + 1, lw - 4, stat_h - 3, pal->bg_header);

        /* Line 1: ID:1 HIT:N + [CAP] badge when pointer capture held */
        fb_buf_init(&sb, str, (fb_u32)sizeof(str));
        fb_buf_puts(&sb, "ID:");
        fb_buf_put_u32(&sb, lf->local_id);
        fb_buf_puts(&sb, " HIT:");
        fb_buf_put_u32(&sb, lf->hit_count);
        draw_text(&cv, lx + 4, ly + lh - stat_h + 3, str, pal->ink_primary);

        if (lf->captured != 0U) {
            fb_i32 cap_w = text_width("CAP") + 4;
            fb_i32 cap_x = lx + lw - 4 - cap_w;
            draw_rect(&cv, cap_x, ly + lh - stat_h + 2, cap_w, 9, pal->emerald_hi);
            draw_text_centered(&cv, cap_x, ly + lh - stat_h + 2, cap_w, 9, "CAP", pal->on_accent);
        }

        /* Line 2: (cx,cy) and optional drag counter */
        fb_buf_init(&sb, str, (fb_u32)sizeof(str));
        fb_buf_putc(&sb, '(');
        fb_buf_put_u32(&sb, lf->last_cx);
        fb_buf_putc(&sb, ',');
        fb_buf_put_u32(&sb, lf->last_cy);
        fb_buf_putc(&sb, ')');
        if (lw >= 118) {
            fb_buf_puts(&sb, " D:");
            fb_buf_put_u32(&sb, lf->drag_count);
        }
        draw_text(&cv, lx + 4, ly + lh - 10, str, focused ? acc_hi : pal->ink_secondary);
    }

    p->dirty = 0U;
}
