//! Hold-RMB 2-Ring Diegetic Radial Palette for Sauerbraten-style live `coopedit`.
//!
//! - Inner ring: `PLACE`, `FACE PULL`, `MOVE`, `PAINT`, `DELETE`
//! - Outer ring: `Shapes / Entities` or `.wmat Materials` (toggle with `Tab` or Scroll)

use crate::assets::MATERIAL_IDS;
use crate::state::{CoopeditOuterMode, CoopeditPlaceItem, CoopeditTool, WvAppState};
use crate::ui::theme::{
    AMBER_ACCENT, BONE_INK, BORDER_SUBTLE, DANGER_INK, MINT_ACCENT, MUTED_INK, RADIUS, rgba,
};
use rune::shape::{LineCap, Shape};
use rune::{Cursor, El, TextStyle, Tx, canvas, col, el, row, text};
use std::f32::consts::{FRAC_PI_2, TAU};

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

pub fn view(s: &WvAppState) -> Option<El> {
    if !s.coopedit.radial_open {
        return None;
    }

    let vw = s.viewport_rect[2].max(320.0);
    let vh = s.viewport_rect[3].max(240.0);
    let cx = vw * 0.5;
    let cy = vh * 0.5;

    let r_hub = 64.0;
    let r_inner_in = 68.0;
    let r_inner_out = 148.0;
    let r_outer_in = 156.0;
    let r_outer_out = 238.0;

    let tools = CoopeditTool::ALL;
    let inner_step = TAU / tools.len() as f32;
    let gap = 0.035;

    let mut shape = Shape::new()
        // Subtle dark halo behind the entire 2-ring wheel
        .fill(ring_circle(cx, cy, r_outer_out + 10.0, 64), rgba(0.03, 0.035, 0.045, 0.52))
        // Center hub
        .fill(ring_circle(cx, cy, r_hub, 48), rgba(0.06, 0.07, 0.09, 0.94))
        .stroke_with(
            ring_circle(cx, cy, r_hub, 48),
            true,
            1.5,
            LineCap::Round,
            rgba(0.92, 0.92, 0.90, 0.24),
        );

    // Draw inner ring sectors (5 tools)
    for (idx, &tool) in tools.iter().enumerate() {
        let a0 = -FRAC_PI_2 + idx as f32 * inner_step + gap;
        let a1 = -FRAC_PI_2 + (idx + 1) as f32 * inner_step - gap;
        let active = s.coopedit.tool == tool;
        let fill_col = if active {
            if tool == CoopeditTool::Delete {
                rgba(0.75, 0.24, 0.24, 0.50)
            } else {
                rgba(0.451, 0.941, 0.780, 0.34)
            }
        } else {
            rgba(0.08, 0.09, 0.11, 0.86)
        };
        let stroke_col = if active {
            if tool == CoopeditTool::Delete {
                DANGER_INK
            } else {
                MINT_ACCENT
            }
        } else {
            rgba(0.92, 0.92, 0.90, 0.16)
        };
        let pts = sector_annulus(cx, cy, r_inner_in, r_inner_out, a0, a1, 14);
        shape = shape
            .fill(pts.clone(), fill_col)
            .stroke_with(pts, true, if active { 2.0 } else { 1.0 }, LineCap::Round, stroke_col);
    }

    // Draw outer ring sectors (Shapes/Entities or .wmat Materials)
    let outer_count = match s.coopedit.outer_mode {
        CoopeditOuterMode::ShapesAndEntities => CoopeditPlaceItem::ALL.len(),
        CoopeditOuterMode::Materials => MATERIAL_IDS.len(),
    };
    let outer_step = TAU / outer_count as f32;
    let outer_gap = 0.022;

    for idx in 0..outer_count {
        let a0 = -FRAC_PI_2 + idx as f32 * outer_step + outer_gap;
        let a1 = -FRAC_PI_2 + (idx + 1) as f32 * outer_step - outer_gap;
        let active = match s.coopedit.outer_mode {
            CoopeditOuterMode::ShapesAndEntities => s.coopedit.place_item == CoopeditPlaceItem::ALL[idx],
            CoopeditOuterMode::Materials => s.coopedit.material_idx % MATERIAL_IDS.len() == idx,
        };
        let fill_col = if active {
            rgba(0.961, 0.722, 0.322, 0.34)
        } else {
            rgba(0.06, 0.07, 0.09, 0.80)
        };
        let stroke_col = if active {
            AMBER_ACCENT
        } else {
            rgba(0.92, 0.92, 0.90, 0.12)
        };
        let pts = sector_annulus(cx, cy, r_outer_in, r_outer_out, a0, a1, 10);
        shape = shape
            .fill(pts.clone(), fill_col)
            .stroke_with(pts, true, if active { 1.8 } else { 1.0 }, LineCap::Round, stroke_col);
    }

    let mut root = el()
        .absolute(0.0, 0.0)
        .size(vw, vh)
        .child(canvas(shape).absolute(0.0, 0.0).size(vw, vh).inert());

    // Inner ring interactive labels
    let r_inner_mid = (r_inner_in + r_inner_out) * 0.5;
    for (idx, &tool) in tools.iter().enumerate() {
        let mid_a = -FRAC_PI_2 + (idx as f32 + 0.5) * inner_step;
        let lx = cx + mid_a.cos() * r_inner_mid - 40.0;
        let ly = cy + mid_a.sin() * r_inner_mid - 11.0;
        let active = s.coopedit.tool == tool;
        root = root.child(
            el().absolute(lx, ly)
                .w(80.0)
                .h(22.0)
                .center()
                .cursor(Cursor::Pointer)
                .preserve_focus_on_press(true)
                .on_press_tx(move |s: &mut WvAppState, tx: &mut Tx| {
                    s.coopedit.tool = tool;
                    tx.instant();
                })
                .child(
                    text(tool.label())
                        .font(TextStyle::new(10.5, 700.0).mono())
                        .color(if active {
                            if tool == CoopeditTool::Delete {
                                DANGER_INK
                            } else {
                                MINT_ACCENT
                            }
                        } else {
                            BONE_INK
                        }),
                ),
        );
    }

    // Outer ring interactive labels
    let r_outer_mid = (r_outer_in + r_outer_out) * 0.5;
    match s.coopedit.outer_mode {
        CoopeditOuterMode::ShapesAndEntities => {
            for (idx, &item) in CoopeditPlaceItem::ALL.iter().enumerate() {
                let mid_a = -FRAC_PI_2 + (idx as f32 + 0.5) * outer_step;
                let lx = cx + mid_a.cos() * r_outer_mid - 42.0;
                let ly = cy + mid_a.sin() * r_outer_mid - 10.0;
                let active = s.coopedit.place_item == item;
                root = root.child(
                    el().absolute(lx, ly)
                        .w(84.0)
                        .h(20.0)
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
                                .font(TextStyle::new(9.5, 600.0).mono())
                                .color(if active { AMBER_ACCENT } else { BONE_INK }),
                        ),
                );
            }
        }
        CoopeditOuterMode::Materials => {
            for (idx, &mat_id) in MATERIAL_IDS.iter().enumerate() {
                let mid_a = -FRAC_PI_2 + (idx as f32 + 0.5) * outer_step;
                let lx = cx + mid_a.cos() * r_outer_mid - 42.0;
                let ly = cy + mid_a.sin() * r_outer_mid - 10.0;
                let active = s.coopedit.material_idx % MATERIAL_IDS.len() == idx;
                root = root.child(
                    el().absolute(lx, ly)
                        .w(84.0)
                        .h(20.0)
                        .center()
                        .cursor(Cursor::Pointer)
                        .preserve_focus_on_press(true)
                        .on_press_tx(move |s: &mut WvAppState, tx: &mut Tx| {
                            s.coopedit.material_idx = idx;
                            tx.instant();
                        })
                        .child(
                            text(mat_id)
                                .font(TextStyle::new(9.0, 600.0).mono())
                                .color(if active { AMBER_ACCENT } else { BONE_INK }),
                        ),
                );
            }
        }
    }

    // Center hub readout
    let active_mat = s.coopedit.active_material();
    root = root.child(
        col()
            .absolute(cx - 56.0, cy - 30.0)
            .size(112.0, 60.0)
            .center()
            .gap(2.0)
            .inert()
            .child(
                text(s.coopedit.tool.label())
                    .font(TextStyle::new(11.0, 700.0).mono())
                    .color(MINT_ACCENT),
            )
            .child(
                text(format!("GRID {:.2}m", s.coopedit.grid_metres()))
                    .font(TextStyle::new(9.5, 600.0).mono())
                    .color(BONE_INK),
            )
            .child(
                text(active_mat)
                    .font(TextStyle::new(9.0, 500.0).mono())
                    .color(AMBER_ACCENT),
            ),
    );

    // Bottom mode toggle pill (Tab: Shapes/Entities vs .wmat Materials)
    let outer_label = match s.coopedit.outer_mode {
        CoopeditOuterMode::ShapesAndEntities => "OUTER: SHAPES & ENTITIES · [Tab] → .wmat Materials",
        CoopeditOuterMode::Materials => "OUTER: .WMAT MATERIALS · [Tab] → Shapes & Entities",
    };
    root = root.child(
        row()
            .absolute((cx - 170.0).max(12.0), (cy + r_outer_out + 18.0).min(vh - 38.0))
            .w(340.0)
            .py(5.0)
            .px(10.0)
            .radius(RADIUS)
            .fill(rgba(0.05, 0.06, 0.08, 0.90))
            .border(1.0, BORDER_SUBTLE)
            .center()
            .cursor(Cursor::Pointer)
            .preserve_focus_on_press(true)
            .on_press_tx(|s: &mut WvAppState, tx: &mut Tx| {
                s.coopedit.toggle_outer_mode();
                tx.instant();
            })
            .child(
                text(outer_label)
                    .font(TextStyle::new(10.0, 600.0).mono())
                    .color(MUTED_INK),
            ),
    );

    Some(root)
}
