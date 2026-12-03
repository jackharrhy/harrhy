//! Bottom-docked `88px` Demo Scrubber bar with custom `on_drag` + `on_step` timeline slider.

use crate::state::WvAppState;
use crate::ui::theme::{
    AMBER_ACCENT, BONE_INK, BORDER_STRONG, BORDER_SUBTLE, DARK_INK, MINT_ACCENT, MUTED_INK,
    RADIUS, SURFACE_DARK, danger_pill, mint_pill, pill, rgba,
};
use rune::{Cursor, Drag, El, Phase, TextStyle, Tx, col, el, row, text};

fn fmt_time(secs: f32) -> String {
    let s = secs.max(0.0);
    let mins = (s / 60.0).floor() as u32;
    let rem = s - (mins as f32 * 60.0);
    format!("{mins:02}:{rem:04.1}")
}

pub fn view(s: &WvAppState) -> Option<El> {
    let player = s.demo_player.as_ref()?;

    let start_t = player.trim_in;
    let end_t = player.trim_out.max(start_t + 0.001);
    let duration = (end_t - start_t).max(0.001);
    let rel_cur = (player.current_time - start_t).clamp(0.0, duration);
    let frac = (rel_cur / duration).clamp(0.0, 1.0);

    let status_row = row()
        .w_full()
        .gap(10.0)
        .child(
            text(format!("DEMO · {}", player.recording.header.map_name))
                .font(TextStyle::new(11.5, 700.0).mono())
                .color(AMBER_ACCENT),
        )
        .child(
            text(format!("{} / {}", fmt_time(rel_cur), fmt_time(duration)))
                .font(TextStyle::new(11.5, 600.0).mono())
                .color(BONE_INK),
        )
        .child(
            text(format!(
                "keys: {} | [f] mouse",
                s.demo_spline.keyframes.len()
            ))
            .font(TextStyle::new(11.0, 500.0).mono())
            .color(MINT_ACCENT),
        )
        .child(el().grow(1.0))
        .child(
            text(&s.demo_status)
                .font(TextStyle::new(11.0, 400.0).mono())
                .color(MUTED_INK)
                .truncate(),
        );

    let slider = el()
        .key("demo-timeline-slider")
        .w_full()
        .h(14.0)
        .radius(RADIUS)
        .fill(rgba(0.14, 0.15, 0.18, 1.0))
        .border(1.0, BORDER_SUBTLE)
        .cursor(Cursor::Pointer)
        .preserve_focus_on_press(true)
        .on_drag(|s: &mut WvAppState, d: &mut Drag, tx: &mut Tx| {
            if matches!(d.phase, Phase::Down | Phase::Move) {
                let f = (d.x / d.w.max(1.0)).clamp(0.0, 1.0);
                if let Some(p) = s.demo_player.as_mut() {
                    let span = (p.trim_out - p.trim_in).max(0.0);
                    p.seek_time(p.trim_in + span * f);
                }
                tx.instant();
            }
        })
        .on_step(|s: &mut WvAppState, delta: i32, tx: &mut Tx| {
            if let Some(p) = s.demo_player.as_mut() {
                p.seek_time(p.current_time + delta as f32 * 0.25);
            }
            tx.instant();
        })
        .on_step_limit(|s: &mut WvAppState, is_max: bool, tx: &mut Tx| {
            if let Some(p) = s.demo_player.as_mut() {
                let target = if is_max { p.trim_out } else { p.trim_in };
                p.seek_time(target);
            }
            tx.instant();
        })
        .child(
            el().w_frac(frac)
                .h_full()
                .radius(RADIUS)
                .fill(MINT_ACCENT),
        );

    let play_label = if player.paused { "Play" } else { "Pause" };
    let speed_label = format!("{:.2}", player.playback_speed)
        .trim_end_matches('0')
        .trim_end_matches('.')
        .to_string()
        + "x";

    let mut controls = row()
        .w_full()
        .gap(6.0)
        .child(
            el().px(10.0)
                .py(5.0)
                .radius(RADIUS)
                .fill(BONE_INK)
                .cursor(Cursor::Pointer)
                .preserve_focus_on_press(true)
                .on_press(|s: &mut WvAppState| {
                    if let Some(p) = s.demo_player.as_mut() {
                        p.paused = !p.paused;
                    }
                })
                .child(
                    text(play_label)
                        .font(TextStyle::new(11.5, 700.0))
                        .color(DARK_INK),
                ),
        )
        .child(pill(&speed_label, false, |s| {
            if let Some(p) = s.demo_player.as_mut() {
                let next = if (p.playback_speed - 0.25).abs() < 0.05 {
                    0.5
                } else if (p.playback_speed - 0.5).abs() < 0.05 {
                    1.0
                } else if (p.playback_speed - 1.0).abs() < 0.05 {
                    2.0
                } else {
                    0.25
                };
                p.set_speed(next);
            }
        }))
        .child(mint_pill(
            &format!("cam: {}", s.demo_cam_mode.label()),
            true,
            |s| {
                s.demo_cam_mode = s.demo_cam_mode.next();
            },
        ));

    if s.demo_cam_mode == crate::state::DemoCamMode::Pov {
        controls = controls
            .child(pill("<", false, |s| {
                s.demo_pov_idx = s.demo_pov_idx.saturating_sub(1);
            }))
            .child(pill(">", false, |s| {
                s.demo_pov_idx = s.demo_pov_idx.saturating_add(1);
            }));
    }

    controls = controls
        .child(pill("+key", false, |s| {
            let t = s.demo_player.as_ref().map(|p| p.current_time).unwrap_or(0.0);
            let kf = wv_core::demo::CameraKeyframe {
                time: t,
                pos: s.camera.eye,
                yaw: s.camera.yaw,
                pitch: s.camera.pitch,
                roll: 0.0,
                fov_deg: s.camera.fov_y_rad.to_degrees(),
            };
            s.demo_spline.add_keyframe(kf);
        }))
        .child(pill("clear", false, |s| {
            s.demo_spline.keyframes.clear();
        }))
        .child(el().grow(1.0))
        .child(danger_pill("Close", |s| {
            s.close_demo_playback();
        }));

    Some(
        col()
            .key("demo-scrubber")
            .pin(Some(12.0), None, Some(12.0), Some(10.0))
            .h(88.0)
            .px(12.0)
            .py(8.0)
            .gap(6.0)
            .radius(RADIUS)
            .fill(SURFACE_DARK)
            .border_sides([2.0, 1.0, 1.0, 1.0], BORDER_STRONG)
            .child(status_row)
            .child(slider)
            .child(controls),
    )
}
