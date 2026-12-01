//! Clean full-bleed in-game HUD: crosshair, catch/parry rings, hitmarkers,
//! bag wisp arc, Jon's spatial juggle ring + cubic Bezier tether, speed/HP, and net probe.

use crate::state::{WvAppState, compare_presets, compute_bag_wisp, project_world_to_screen};
use crate::ui::theme::{AMBER_ACCENT, BONE_INK, DANGER_INK, MINT_ACCENT, MUTED_INK, RADIUS, rgba};
use rune::shape::{LineCap, Path, Shape};
use rune::{Cursor, El, TextStyle, Tx, canvas, el, text};
use std::time::Duration;
use wv_core::entities::footbag::PERFECT_JUGGLE_RADIUS;

const JUGGLE_BAR_SCALE: f32 = 96.0 / 64.0;
const JON_RING_RADIUS: f32 = 22.0;

fn circle_points(cx: f32, cy: f32, r: f32, segs: usize) -> Vec<[f32; 2]> {
    (0..segs)
        .map(|i| {
            let a = (i as f32 / segs as f32) * std::f32::consts::TAU;
            [cx + a.cos() * r, cy + a.sin() * r]
        })
        .collect()
}

pub fn build_juggle_bezier_points(
    p0: [f32; 2],
    p1: [f32; 2],
    p2: [f32; 2],
    p3: [f32; 2],
    steps: usize,
) -> Vec<[f32; 2]> {
    let n = steps.max(4);
    let mut pts = Vec::with_capacity(n + 1);
    for i in 0..=n {
        let t = i as f32 / n as f32;
        let u = 1.0 - t;
        let b0 = u * u * u;
        let b1 = 3.0 * u * u * t;
        let b2 = 3.0 * u * t * t;
        let b3 = t * t * t;
        pts.push([
            b0 * p0[0] + b1 * p1[0] + b2 * p2[0] + b3 * p3[0],
            b0 * p0[1] + b1 * p1[1] + b2 * p2[1] + b3 * p3[1],
        ]);
    }
    pts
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
        let mut shape = Shape::new();

        // 1. Center crosshair dot + dark outline
        shape = shape
            .stroke_with(
                circle_points(cx, cy, 2.8, 12),
                true,
                1.0,
                LineCap::Round,
                rgba(0.0, 0.0, 0.0, 0.58),
            )
            .fill(circle_points(cx, cy, 2.0, 12), rgba(0.92, 0.92, 0.90, 0.92));

        // 2. Catch ring (#73f0c7) when world bag is catchable
        if s.can_catch_world_bag {
            shape = shape.stroke_with(
                circle_points(cx, cy, 7.6, 20),
                true,
                1.4,
                LineCap::Round,
                MINT_ACCENT,
            );
        }

        // 3. Parry ring (#eaeae6 @ 0.86)
        if s.footbag_ctrl.parry_active() {
            shape = shape.stroke_with(
                circle_points(cx, cy, 14.5, 24),
                true,
                1.6,
                LineCap::Round,
                rgba(0.918, 0.918, 0.902, 0.86),
            );
        }

        // 4. Hitmarker 4 diagonal X-ticks
        if s.hitmarker_ttl > 0.0 {
            let (outer, width, col) = if s.hitmarker_kill {
                (14.0, 2.2, DANGER_INK)
            } else {
                (10.0, 1.5, AMBER_ACCENT)
            };
            let inner = 5.0;
            for (sx, sy) in [(-1.0, -1.0), (1.0, -1.0), (-1.0, 1.0), (1.0, 1.0)] {
                let d = std::f32::consts::FRAC_1_SQRT_2;
                shape = shape.line(
                    [cx + sx * inner * d, cy + sy * inner * d],
                    [cx + sx * outer * d, cy + sy * outer * d],
                    width,
                    LineCap::Butt,
                    col,
                );
            }
        }

        // 5. Bag wisp tapered arc around screen center pointing toward nearest world bag
        if s.footbag_ctrl.holding_bag_net_id.is_none()
            && let Some(bag_pos) = s.nearest_world_bag_pos
            && let Some((ang, alpha)) = compute_bag_wisp(
                s.camera.eye,
                s.camera.forward(),
                s.camera.right(),
                bag_pos,
            )
        {
            let segs = 22;
            let r = 40.0;
            let half_span = 0.44;
            let base_col = if s.can_catch_world_bag {
                rgba(0.38, 0.96, 0.70, alpha * 0.95)
            } else {
                rgba(0.918, 0.918, 0.902, alpha * 0.72)
            };
            for i in 0..segs {
                let u0 = i as f32 / segs as f32;
                let u1 = (i + 1) as f32 / segs as f32;
                let a0 = ang + (u0 * 2.0 - 1.0) * half_span;
                let a1 = ang + (u1 * 2.0 - 1.0) * half_span;
                let taper = 1.0 - ((u0 + u1) - 1.0).abs();
                let width = 0.8 + taper * 2.4;
                shape = shape.line(
                    [cx + a0.cos() * r, cy + a0.sin() * r],
                    [cx + a1.cos() * r, cy + a1.sin() * r],
                    width,
                    LineCap::Butt,
                    base_col,
                );
            }
        }

        // 6. Jon spatial juggle ring + cubic Bezier tether (hidden while aiming)
        let show_juggle =
            s.footbag_ctrl.holding_bag_net_id.is_some() && !s.footbag_ctrl.aiming;
        if show_juggle {
            let rel_prog = s.footbag_ctrl.jug_progress - s.footbag_ctrl.jug_zone_position;
            let prog_y = (-rel_prog * JUGGLE_BAR_SCALE).clamp(-120.0, 120.0);
            let in_perfect = rel_prog.abs() < PERFECT_JUGGLE_RADIUS;

            // Vertical centerline & bounds ticks at +-48.0
            shape = shape
                .line(
                    [cx, cy - 48.0],
                    [cx, cy + 48.0],
                    1.0,
                    LineCap::Butt,
                    rgba(0.918, 0.918, 0.902, 0.30),
                )
                .line(
                    [cx - 6.0, cy - 48.0],
                    [cx + 6.0, cy - 48.0],
                    1.2,
                    LineCap::Butt,
                    rgba(0.918, 0.918, 0.902, 0.55),
                )
                .line(
                    [cx - 6.0, cy + 48.0],
                    [cx + 6.0, cy + 48.0],
                    1.2,
                    LineCap::Butt,
                    rgba(0.918, 0.918, 0.902, 0.55),
                );

            // Stationary center target ring + dark halo
            let ring_r = JON_RING_RADIUS
                + if in_perfect { 2.0 } else { 0.0 }
                + s.juggle_hit_pop * 4.0;
            let ring_pts = circle_points(cx, cy, ring_r, 32);
            let ring_col = if in_perfect {
                MINT_ACCENT
            } else {
                rgba(0.918, 0.918, 0.902, 0.88)
            };
            shape = shape
                .stroke_with(
                    ring_pts.clone(),
                    true,
                    4.2,
                    LineCap::Round,
                    rgba(0.04, 0.04, 0.05, 0.62),
                )
                .stroke_with(
                    ring_pts,
                    true,
                    if in_perfect { 2.4 } else { 1.8 },
                    LineCap::Round,
                    ring_col,
                );

            // Cubic Bezier tether from projected footbag to (cx, cy + prog_y)
            let aspect = vw / vh.max(1.0);
            let vp = s.camera.view_proj(aspect);
            let bag_world = s.held_bag_position();
            let bag_screen = bag_world
                .and_then(|wp| project_world_to_screen(wp, vp, vw, vh))
                .unwrap_or([cx + 76.0, cy + 42.0]);
            let focal_px = (vh * 0.5) / (s.camera.fov_y_rad * 0.5).tan().max(1e-4);
            let bag_r = bag_world
                .map(|wp| {
                    let dist = (wp - s.camera.eye).dot(s.camera.forward()).max(8.0);
                    ((0.28 * s.level.units_per_metre) / dist * focal_px).clamp(18.0, 140.0)
                })
                .unwrap_or(52.0);
            let p3 = [cx, cy + prog_y];
            let dx = p3[0] - bag_screen[0];
            let dy = p3[1] - bag_screen[1];
            let len = dx.hypot(dy).max(1.0);
            let p0 = [
                bag_screen[0] + (dx / len) * (bag_r + 2.0),
                bag_screen[1] + (dy / len) * (bag_r + 2.0),
            ];
            let sag = ((cy - bag_screen[1]) * 0.45).clamp(-36.0, 36.0);
            let p1 = [
                p0[0] + (p3[0] - p0[0]) * 0.38,
                p0[1] + (p3[1] - p0[1]) * 0.25 + sag * 0.55,
            ];
            let p2 = [p0[0] + (p3[0] - p0[0]) * 0.72, p3[1] - sag * 0.20];

            // Also verify Path cubic_to compiles cleanly & produce tapered segments
            let _path_check = Path::new().move_to(p0).cubic_to(p1, p2, p3);
            let bezier_pts = build_juggle_bezier_points(p0, p1, p2, p3, 14);
            let seg_count = bezier_pts.len().saturating_sub(1);
            for i in 0..seg_count {
                let u = (i + 1) as f32 / seg_count.max(1) as f32;
                let fade = (u / 0.62).clamp(0.18, 1.0);
                let halo_col = rgba(0.04, 0.04, 0.05, 0.55 * fade);
                let line_col = if in_perfect {
                    rgba(0.38, 0.92, 0.72, 0.92 * fade)
                } else {
                    rgba(1.0, 0.761, 0.278, 0.92 * fade)
                };
                shape = shape
                    .line(
                        bezier_pts[i],
                        bezier_pts[i + 1],
                        4.0,
                        LineCap::Butt,
                        halo_col,
                    )
                    .line(
                        bezier_pts[i],
                        bezier_pts[i + 1],
                        if in_perfect { 2.2 } else { 1.7 },
                        LineCap::Butt,
                        line_col,
                    );
            }

            // Alignment tick at (cx, cy + prog_y)
            shape = shape.line(
                [cx - 8.5, cy + prog_y],
                [cx + 8.5, cy + prog_y],
                2.0,
                LineCap::Round,
                if in_perfect { MINT_ACCENT } else { AMBER_ACCENT },
            );

            // ComboLabel positioned cleanly above bound_min - 44.0 (never collides with -48..+48 axis)
            let combo = s.held_bag_combo();
            if combo > 0 {
                let label_top = (cy - 92.0).max(16.0);
                layer = layer.child(
                    el().absolute((cx - 60.0).max(8.0), label_top)
                        .w(120.0)
                        .center()
                        .child(
                            text(format!("{combo}x"))
                                .font(TextStyle::new(14.0, 700.0).mono())
                                .color(if in_perfect { MINT_ACCENT } else { AMBER_ACCENT }),
                        ),
                );
            }
        }

        layer = layer.child(canvas(shape).absolute(0.0, 0.0).size(vw, vh));
    }

    // Bottom-center speed + conditional health (< 99.5), shifted cleanly up when demo scrubber is visible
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

        if s.footbag_combat.health < 99.5 {
            let hp = s.footbag_combat.health.round() as i32;
            let hp_top = (speed_top - 22.0).max(12.0);
            let hp_col = if hp <= 35 { DANGER_INK } else { BONE_INK };
            layer = layer.child(
                el().absolute((cx - 48.0).max(12.0), hp_top)
                    .w(96.0)
                    .center()
                    .child(
                        text(format!("{hp} HP"))
                            .font(TextStyle::new(12.5, 700.0).mono())
                            .color(hp_col),
                    ),
            );
        }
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
    if !s.mouse_locked && !s.console_open && s.demo_player.is_none() && !s.compare_quad {
        let hint_y = if s.footbag_ctrl.holding_bag_net_id.is_some() {
            (cy + 62.0).min(vh - 64.0)
        } else {
            (cy + 24.0).min(vh - 64.0)
        };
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
