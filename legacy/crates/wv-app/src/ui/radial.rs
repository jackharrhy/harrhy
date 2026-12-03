//! Compact Hold-RMB 2-Ring Diegetic Radial Palette mirrored from Footbag's `editor_radial_ui.gd`:
//! `INNER_R0 = 40`, `INNER_R1 = 98`, `OUTER_R0 = 105`, `OUTER_R1 = 176`, matte obsidian slices,
//! razor-thin `1px` chalk hairlines, lowercase labels, and muted teal/ochre/terracotta accents.

use crate::assets::MATERIAL_IDS;
use crate::state::{CoopeditOuterMode, CoopeditPlaceItem, CoopeditTool, WvAppState};
use crate::ui::theme::{
    BG_OBSIDIAN, BG_SCRIM, BORDER_ACTIVE, BORDER_HOVER, BORDER_NORMAL, CHALK, CHALK_MUTED,
    CHALK_SUBTLE, OCHRE, tool_accent, with_alpha,
};
use rune::shape::{LineCap, Shape};
use rune::{Color, Cursor, El, TextStyle, Tx, canvas, col, el, text};
use std::f32::consts::{FRAC_PI_2, TAU};

const HUB_R: f32 = 36.0;
const INNER_R0: f32 = 40.0;
const INNER_R1: f32 = 98.0;
const OUTER_R0: f32 = 105.0;
const OUTER_R1: f32 = 176.0;

fn ring_circle(cx: f32, cy: f32, r: f32, segs: usize) -> Vec<[f32; 2]> {
    (0..segs)
        .map(|i| {
            let a = (i as f32 / segs as f32) * TAU - FRAC_PI_2;
            [cx + a.cos() * r, cy + a.sin() * r]
        })
        .collect()
}

fn sector_annulus(
    cx: f32,
    cy: f32,
    r_inner: f32,
    r_outer: f32,
    a0: f32,
    a1: f32,
    segs: usize,
) -> Vec<[f32; 2]> {
    let mut pts = Vec::with_capacity((segs + 1) * 2);
    for i in 0..=segs {
        let t = i as f32 / segs as f32;
        let a = a0 + (a1 - a0) * t;
        pts.push([cx + a.cos() * r_outer, cy + a.sin() * r_outer]);
    }
    for i in (0..=segs).rev() {
        let t = i as f32 / segs as f32;
        let a = a0 + (a1 - a0) * t;
        pts.push([cx + a.cos() * r_inner, cy + a.sin() * r_inner]);
    }
    pts
}

#[inline]
fn lerp_color(a: Color, b: Color, t: f32, alpha: f32) -> Color {
    Color {
        r: a.r + (b.r - a.r) * t,
        g: a.g + (b.g - a.g) * t,
        b: a.b + (b.b - a.b) * t,
        a: alpha,
    }
}

pub fn view(s: &WvAppState) -> Option<El> {
    if !s.coopedit.radial_open {
        return None;
    }

    let vw = s.viewport_rect[2].max(320.0);
    let vh = s.viewport_rect[3].max(240.0);
    let cx = vw * 0.5;
    let cy = vh * 0.5;

    let tools = CoopeditTool::ALL;
    let inner_step = TAU / tools.len() as f32;
    let gap = 0.024;

    let mut shape = Shape::new()
        // Center hub (matte obsidian, crisp 1px chalk rim)
        .fill(ring_circle(cx, cy, HUB_R, 48), with_alpha(BG_OBSIDIAN, 0.86))
        .stroke_with(
            ring_circle(cx, cy, HUB_R, 48),
            true,
            1.0,
            LineCap::Round,
            BORDER_HOVER,
        );

    // Inner ring: 5 tools (place, pull, move, paint, delete)
    for (idx, &tool) in tools.iter().enumerate() {
        let a0 = -FRAC_PI_2 + idx as f32 * inner_step + gap;
        let a1 = -FRAC_PI_2 + (idx + 1) as f32 * inner_step - gap;
        let active = s.coopedit.tool == tool;
        let accent = tool_accent(tool);
        let has_tint = matches!(
            tool,
            CoopeditTool::Place | CoopeditTool::FacePull | CoopeditTool::Delete
        );

        let fill_col = if active {
            if has_tint {
                lerp_color(BG_OBSIDIAN, accent, 0.16, 0.88)
            } else {
                lerp_color(BG_OBSIDIAN, CHALK, 0.10, 0.88)
            }
        } else {
            with_alpha(BG_OBSIDIAN, 0.84)
        };

        let stroke_col = if active {
            if has_tint {
                with_alpha(accent, 0.72)
            } else {
                BORDER_ACTIVE
            }
        } else {
            BORDER_NORMAL
        };

        let pts = sector_annulus(cx, cy, INNER_R0, INNER_R1, a0, a1, 14);
        shape = shape
            .fill(pts.clone(), fill_col)
            .stroke_with(pts, true, if active { 1.25 } else { 1.0 }, LineCap::Round, stroke_col);
    }

    // Outer ring: shapes/entities or .wmat materials
    let outer_count = match s.coopedit.outer_mode {
        CoopeditOuterMode::ShapesAndEntities => CoopeditPlaceItem::ALL.len(),
        CoopeditOuterMode::Materials => MATERIAL_IDS.len(),
    };
    let outer_step = TAU / outer_count as f32;
    let outer_gap = 0.018;

    for idx in 0..outer_count {
        let a0 = -FRAC_PI_2 + idx as f32 * outer_step + outer_gap;
        let a1 = -FRAC_PI_2 + (idx + 1) as f32 * outer_step - outer_gap;
        let active = match s.coopedit.outer_mode {
            CoopeditOuterMode::ShapesAndEntities => {
                s.coopedit.place_item == CoopeditPlaceItem::ALL[idx]
            }
            CoopeditOuterMode::Materials => s.coopedit.material_idx % MATERIAL_IDS.len() == idx,
        };
        let fill_col = if active {
            lerp_color(BG_OBSIDIAN, OCHRE, 0.14, 0.88)
        } else {
            with_alpha(BG_OBSIDIAN, 0.84)
        };
        let stroke_col = if active {
            with_alpha(OCHRE, 0.68)
        } else {
            BORDER_NORMAL
        };
        let pts = sector_annulus(cx, cy, OUTER_R0, OUTER_R1, a0, a1, 10);
        shape = shape
            .fill(pts.clone(), fill_col)
            .stroke_with(pts, true, if active { 1.25 } else { 1.0 }, LineCap::Round, stroke_col);
    }

    let mut root = el()
        .absolute(0.0, 0.0)
        .size(vw, vh)
        .fill(BG_SCRIM)
        .child(canvas(shape).absolute(0.0, 0.0).size(vw, vh).inert());

    // Inner ring lowercase labels
    let r_inner_mid = (INNER_R0 + INNER_R1) * 0.5;
    for (idx, &tool) in tools.iter().enumerate() {
        let mid_a = -FRAC_PI_2 + (idx as f32 + 0.5) * inner_step;
        let lx = cx + mid_a.cos() * r_inner_mid - 28.0;
        let ly = cy + mid_a.sin() * r_inner_mid - 9.0;
        let active = s.coopedit.tool == tool;
        let fg = if active {
            tool_accent(tool)
        } else {
            CHALK_MUTED
        };
        root = root.child(
            el().absolute(lx, ly)
                .w(56.0)
                .h(18.0)
                .center()
                .cursor(Cursor::Pointer)
                .preserve_focus_on_press(true)
                .on_press_tx(move |s: &mut WvAppState, tx: &mut Tx| {
                    s.coopedit.tool = tool;
                    tx.instant();
                })
                .child(
                    text(tool.label())
                        .font(TextStyle::new(10.0, if active { 600.0 } else { 500.0 }).mono())
                        .color(fg),
                ),
        );
    }

    // Outer ring lowercase labels
    let r_outer_mid = (OUTER_R0 + OUTER_R1) * 0.5;
    match s.coopedit.outer_mode {
        CoopeditOuterMode::ShapesAndEntities => {
            for (idx, &item) in CoopeditPlaceItem::ALL.iter().enumerate() {
                let mid_a = -FRAC_PI_2 + (idx as f32 + 0.5) * outer_step;
                let lx = cx + mid_a.cos() * r_outer_mid - 32.0;
                let ly = cy + mid_a.sin() * r_outer_mid - 9.0;
                let active = s.coopedit.place_item == item;
                root = root.child(
                    el().absolute(lx, ly)
                        .w(64.0)
                        .h(18.0)
                        .center()
                        .cursor(Cursor::Pointer)
                        .preserve_focus_on_press(true)
                        .on_press_tx(move |s: &mut WvAppState, tx: &mut Tx| {
                            s.coopedit.place_item = item;
                            s.coopedit.tool = CoopeditTool::Place;
                            tx.instant();
                        })
                        .child(
                            text(item.label())
                                .font(TextStyle::new(9.5, if active { 600.0 } else { 400.0 }).mono())
                                .color(if active { OCHRE } else { CHALK_MUTED }),
                        ),
                );
            }
        }
        CoopeditOuterMode::Materials => {
            for (idx, &mat_id) in MATERIAL_IDS.iter().enumerate() {
                let mid_a = -FRAC_PI_2 + (idx as f32 + 0.5) * outer_step;
                let lx = cx + mid_a.cos() * r_outer_mid - 34.0;
                let ly = cy + mid_a.sin() * r_outer_mid - 9.0;
                let active = s.coopedit.material_idx % MATERIAL_IDS.len() == idx;
                root = root.child(
                    el().absolute(lx, ly)
                        .w(68.0)
                        .h(18.0)
                        .center()
                        .cursor(Cursor::Pointer)
                        .preserve_focus_on_press(true)
                        .on_press_tx(move |s: &mut WvAppState, tx: &mut Tx| {
                            s.coopedit.material_idx = idx;
                            tx.instant();
                        })
                        .child(
                            text(mat_id)
                                .font(TextStyle::new(8.5, if active { 600.0 } else { 400.0 }).mono())
                                .color(if active { OCHRE } else { CHALK_MUTED }),
                        ),
                );
            }
        }
    }

    // Center hub mode toggle (click or press Tab)
    let mode_txt = match s.coopedit.outer_mode {
        CoopeditOuterMode::ShapesAndEntities => "shapes",
        CoopeditOuterMode::Materials => "mats",
    };
    root = root.child(
        col()
            .absolute(cx - 32.0, cy - 16.0)
            .size(64.0, 32.0)
            .center()
            .gap(1.0)
            .cursor(Cursor::Pointer)
            .preserve_focus_on_press(true)
            .on_press_tx(|s: &mut WvAppState, tx: &mut Tx| {
                s.coopedit.toggle_outer_mode();
                tx.instant();
            })
            .child(
                text(mode_txt)
                    .font(TextStyle::new(10.0, 600.0).mono())
                    .color(CHALK),
            )
            .child(
                text("tab")
                    .font(TextStyle::new(8.5, 400.0).mono())
                    .color(CHALK_SUBTLE),
            ),
    );

    Some(root)
}
