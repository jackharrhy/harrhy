//! Clean full-bleed in-game HUD: crosshair, minimal bottom build bar, speedometer, REC, and net status.

use crate::state::{WvAppState, compare_presets};
use crate::ui::theme::{
    BG_OBSIDIAN, BORDER_NORMAL, CHALK, CHALK_MUTED, CHALK_SUBTLE, OCHRE, RADIUS, SAGE, TEAL,
    TERRACOTTA, tool_accent, with_alpha,
};
use rune::shape::{LineCap, Shape};
use rune::{Cursor, El, TextStyle, Tx, canvas, el, row, text};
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
                    .fill(with_alpha(BG_OBSIDIAN, 0.84))
                    .border(1.0, BORDER_NORMAL)
                    .child(
                        text(*label)
                            .font(TextStyle::new(10.5, 500.0).mono())
                            .color(if slot == 1 { TEAL } else { CHALK }),
                    ),
            );
        }
    } else if !s.console_open && !s.coopedit.radial_open && !s.pool.is_active() {
        let shape = Shape::new()
            .stroke_with(
                circle_points(cx, cy, 2.8, 12),
                true,
                1.0,
                LineCap::Round,
                with_alpha(BG_OBSIDIAN, 0.72),
            )
            .fill(circle_points(cx, cy, 2.0, 12), with_alpha(CHALK, 0.92));

        layer = layer.child(canvas(shape).absolute(0.0, 0.0).size(vw, vh));
    }

    // Bottom-center speedometer, shifted cleanly up when demo scrubber is visible
    let bottom_clear = if s.demo_player.is_some() { 112.0 } else { 18.0 };
    let speed_top = (vh - bottom_clear - 22.0).max(12.0);
    if !s.pool.is_active()
        && (s.demo_player.is_none() || s.demo_cam_mode == crate::state::DemoCamMode::Pov)
    {
        let speed = s.player.horizontal_speed();
        let speed_col = if speed > 450.0 {
            SAGE
        } else if speed > 325.0 {
            OCHRE
        } else {
            with_alpha(CHALK, 0.86)
        };
        layer = layer.child(
            el().absolute((cx - 48.0).max(12.0), speed_top)
                .w(96.0)
                .py(3.0)
                .radius(RADIUS)
                .fill(with_alpha(BG_OBSIDIAN, 0.78))
                .border(1.0, BORDER_NORMAL)
                .center()
                .child(
                    text(format!("{speed:4.0} u/s"))
                        .font(TextStyle::new(12.0, 600.0).mono())
                        .color(speed_col),
                ),
        );
    }

    // Minimal bottom-center matte obsidian build bar (sits cleanly above speedometer)
    if s.coopedit.active {
        let bar_w = 276.0;
        let bar_top = (speed_top - 30.0).max(12.0);
        let accent = tool_accent(s.coopedit.tool);
        let grid_str = format!("{:.2}m", s.coopedit.grid_metres());

        layer = layer.child(
            row()
                .absolute((cx - bar_w * 0.5).max(12.0), bar_top)
                .w(bar_w)
                .h(24.0)
                .px(10.0)
                .gap(7.0)
                .radius(RADIUS)
                .fill(BG_OBSIDIAN)
                .border(1.0, BORDER_NORMAL)
                .center()
                .child(
                    text(s.coopedit.tool.label())
                        .font(TextStyle::new(10.5, 600.0).mono())
                        .color(accent),
                )
                .child(
                    text("·")
                        .font(TextStyle::new(10.5, 400.0).mono())
                        .color(CHALK_SUBTLE),
                )
                .child(
                    text(s.coopedit.place_item.label())
                        .font(TextStyle::new(10.5, 500.0).mono())
                        .color(CHALK),
                )
                .child(
                    text("·")
                        .font(TextStyle::new(10.5, 400.0).mono())
                        .color(CHALK_SUBTLE),
                )
                .child(
                    text(s.coopedit.active_material())
                        .font(TextStyle::new(10.5, 400.0).mono())
                        .color(CHALK_MUTED),
                )
                .child(
                    text("·")
                        .font(TextStyle::new(10.5, 400.0).mono())
                        .color(CHALK_SUBTLE),
                )
                .child(
                    text(grid_str)
                        .font(TextStyle::new(10.5, 400.0).mono())
                        .color(CHALK_MUTED),
                ),
        );
    }

    // Bottom-left network & probe status when connected
    if let Some(ref net) = s.net {
        let net_top = (vh - bottom_clear - 22.0).max(12.0);
        layer = layer.child(
            el().absolute(16.0, net_top)
                .px(8.0)
                .py(3.0)
                .radius(RADIUS)
                .fill(with_alpha(BG_OBSIDIAN, 0.84))
                .border(1.0, BORDER_NORMAL)
                .child(
                    text(net.status_label())
                        .font(TextStyle::new(10.5, 500.0).mono())
                        .color(TEAL),
                ),
        );
    }

    // Top-right REC indicator
    if s.demo_recorder.is_recording() {
        layer = layer.child(
            el().absolute((vw - 74.0).max(12.0), 14.0)
                .px(8.0)
                .py(3.0)
                .radius(RADIUS)
                .fill(with_alpha(TERRACOTTA, 0.22))
                .border(1.0, with_alpha(TERRACOTTA, 0.64))
                .child(
                    text("rec")
                        .font(TextStyle::new(10.5, 700.0).mono())
                        .color(TERRACOTTA),
                ),
        );
    }

    let mut root = el().absolute(0.0, 0.0).size(vw, vh).child(layer);

    // Subtle click-to-lock hint when mouse is unlocked during live gameplay
    if !s.mouse_locked
        && !s.console_open
        && s.demo_player.is_none()
        && !s.compare_quad
        && !s.coopedit.active
        && !s.coopedit.radial_open
        && !s.pool.is_active()
    {
        let hint_y = (cy + 22.0).min(vh - 64.0);
        root = root.child(
            el().absolute((cx - 118.0).max(12.0), hint_y)
                .w(236.0)
                .py(4.0)
                .radius(RADIUS)
                .fill(with_alpha(BG_OBSIDIAN, 0.80))
                .border(1.0, BORDER_NORMAL)
                .center()
                .cursor(Cursor::Pointer)
                .preserve_focus_on_press(true)
                .on_press_tx(|s: &mut WvAppState, tx: &mut Tx| {
                    s.set_paused(false);
                    tx.wake_after(Duration::from_millis(8));
                    tx.instant();
                })
                .child(
                    text("click to lock · ~ console · esc menu")
                        .font(TextStyle::new(10.0, 400.0).mono())
                        .color(CHALK_MUTED),
                ),
        );
    }

    root
}
