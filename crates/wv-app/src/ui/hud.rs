//! Clean full-bleed in-game HUD: crosshair, speedometer, REC indicator, and net probe.

use crate::state::{WvAppState, compare_presets};
use crate::ui::theme::{AMBER_ACCENT, BONE_INK, DANGER_INK, MINT_ACCENT, MUTED_INK, RADIUS, rgba};
use rune::shape::{LineCap, Shape};
use rune::{Cursor, El, TextStyle, Tx, canvas, el, text};
use std::time::Duration;

fn circle_points(cx: f32, cy: f32, r: f32, segs: usize) -> Vec<[f32; 2]> {
    (0..segs)
        .map(|i| {
            let a = (i as f32 / segs as f32) * std::f32::consts::TAU;
            [cx + a.cos() * r, cy + a.sin() * r]
        })
        .collect()
}

pub fn view(s: &WvAppState) -> El {
    let vw = s.viewport_rect[2].max(320.0);
    let vh = s.viewport_rect[3].max(240.0);
    let cx = vw * 0.5;
    let cy = vh * 0.5;

    let mut layer = el().w_full().h_full().inert();

    if s.compare_quad {
        let presets = compare_presets(s.sauce);
        let half_w = vw * 0.5;
        let half_h = vh * 0.5;
        for (slot, (label, _)) in presets.iter().enumerate() {
            let ox = if slot % 2 == 1 { half_w } else { 0.0 };
            let oy = if slot >= 2 { half_h } else { 0.0 };
            let left_pad = if slot == 0 { 78.0 } else { 10.0 };
            layer = layer.child(
                el().absolute(ox + left_pad, oy + 10.0)
                    .px(8.0)
                    .py(4.0)
                    .radius(RADIUS)
                    .fill(rgba(0.04, 0.05, 0.06, 0.80))
                    .border(1.0, rgba(0.92, 0.92, 0.90, 0.18))
                    .child(
                        text(*label)
                            .font(TextStyle::new(11.0, 600.0))
                            .color(if slot == 1 { MINT_ACCENT } else { BONE_INK }),
                    ),
            );
        }
    } else if !s.console_open {
        let shape = Shape::new()
            .stroke_with(
                circle_points(cx, cy, 2.8, 12),
                true,
                1.0,
                LineCap::Round,
                rgba(0.0, 0.0, 0.0, 0.58),
            )
            .fill(circle_points(cx, cy, 2.0, 12), rgba(0.92, 0.92, 0.90, 0.92));

        layer = layer.child(canvas(shape).absolute(0.0, 0.0).size(vw, vh));
    }

    // Bottom-center speed, shifted cleanly up when demo scrubber is visible
    let bottom_clear = if s.demo_player.is_some() { 112.0 } else { 18.0 };
    if s.demo_player.is_none() || s.demo_cam_mode == crate::state::DemoCamMode::Pov {
        let speed = s.player.horizontal_speed();
        let speed_col = if speed > 450.0 {
            MINT_ACCENT
        } else if speed > 325.0 {
            AMBER_ACCENT
        } else {
            rgba(0.918, 0.918, 0.902, 0.85)
        };
        let speed_top = (vh - bottom_clear - 22.0).max(12.0);
        layer = layer.child(
            el().absolute((cx - 56.0).max(12.0), speed_top)
                .w(112.0)
                .py(2.0)
                .radius(RADIUS)
                .fill(rgba(0.048, 0.050, 0.054, 0.60))
                .center()
                .child(
                    text(format!("{speed:4.0} u/s"))
                        .font(TextStyle::new(13.5, 700.0).mono())
                        .color(speed_col),
                ),
        );
    }

    // Bottom-left network & probe status when connected
    if let Some(ref net) = s.net {
        let net_top = (vh - bottom_clear - 20.0).max(12.0);
        layer = layer.child(
            el().absolute(16.0, net_top)
                .px(8.0)
                .py(3.0)
                .radius(RADIUS)
                .fill(rgba(0.048, 0.050, 0.054, 0.78))
                .border(1.0, rgba(0.918, 0.918, 0.902, 0.16))
                .child(
                    text(net.status_label())
                        .font(TextStyle::new(11.0, 500.0).mono())
                        .color(MINT_ACCENT),
                ),
        );
    }

    // Top-center Coopedit live status bar when F5 coopedit mode is active
    if s.coopedit.active {
        let hover_label = match (s.coopedit.hovered_brush_id, s.coopedit.hovered_face) {
            (Some(id), Some(face)) => format!("brush #{id} face {face}"),
            _ => "no face".to_string(),
        };
        let status = format!(
            "COOPEDIT · {} · {} · grid {:.2}m · {} · [Scroll] pull · [Hold RMB] radial · [G] grid · [Y] mat · [Ctrl+Z/Y] undo",
            s.coopedit.tool.label(),
            s.coopedit.active_material(),
            s.coopedit.grid_metres(),
            hover_label,
        );
        layer = layer.child(
            el().absolute((cx - 340.0).max(12.0), 14.0)
                .px(10.0)
                .py(5.0)
                .radius(RADIUS)
                .fill(rgba(0.048, 0.056, 0.064, 0.86))
                .border(1.0, rgba(0.451, 0.941, 0.780, 0.48))
                .child(
                    text(status)
                        .font(TextStyle::new(10.5, 600.0).mono())
                        .color(MINT_ACCENT),
                ),
        );
    }

    // Top-right REC indicator
    if s.demo_recorder.is_recording() {
        layer = layer.child(
            el().absolute((vw - 120.0).max(12.0), 14.0)
                .px(8.0)
                .py(4.0)
                .radius(RADIUS)
                .fill(rgba(0.62, 0.24, 0.24, 0.36))
                .border(1.0, DANGER_INK)
                .child(
                    text("REC")
                        .font(TextStyle::new(11.0, 700.0).mono())
                        .color(DANGER_INK),
                ),
        );
    }

    let mut root = el().absolute(0.0, 0.0).size(vw, vh).child(layer);

    // Interactive click-to-lock hint when mouse is unlocked during live gameplay
    if !s.mouse_locked
        && !s.console_open
        && s.demo_player.is_none()
        && !s.compare_quad
        && !s.coopedit.active
        && !s.coopedit.radial_open
    {
        let hint_y = (cy + 24.0).min(vh - 64.0);
        root = root.child(
            el().absolute((cx - 108.0).max(12.0), hint_y)
                .w(216.0)
                .py(4.0)
                .radius(RADIUS)
                .fill(rgba(0.048, 0.050, 0.054, 0.72))
                .border(1.0, rgba(0.918, 0.918, 0.902, 0.16))
                .center()
                .cursor(Cursor::Pointer)
                .preserve_focus_on_press(true)
                .on_press_tx(|s: &mut WvAppState, tx: &mut Tx| {
                    s.set_paused(false);
                    tx.wake_after(Duration::from_millis(8));
                    tx.instant();
                })
                .child(
                    text("Click to lock mouse · ~ console · Esc menu")
                        .font(TextStyle::new(10.5, 500.0))
                        .color(MUTED_INK),
                ),
        );
    }

    root
}
