//! Canonical `8ball.jackharrhy.dev` minimal Pool HUD:
//! - Proximity `[e] play pool` prompt when walking near a table
//! - Screen-projected floating white nameplates (`Player`, `Moss (bot)`) above each seated pawn
//! - Subtle `Your turn` / `Moss's turn` / `Ball in hand` label aligned over the top walnut rail
//! - Tiny bottom-left `~ Console` and bottom-right `Leave table` + `≡` obsidian buttons
//! - Sleek minimal power bar shown ONLY while actively dragging back the cue

use crate::state::{WvAppState, project_world_to_screen};
use crate::ui::theme::{
    BG_OBSIDIAN, BORDER_NORMAL, CHALK, CHALK_MUTED, OCHRE, RADIUS, TEAL, TERRACOTTA, srgb,
    with_alpha,
};
use rune::{Color, El, TextStyle, Tx, el, row, text};
use wv_core::Vec3;
use wv_core::ecs::Transform;
use wv_core::entities::pool::{
    PoolPhase, PoolTableState, RAIL_TOP_Y, RAIL_WIDTH, TABLE_HALF_LENGTH,
};
use wv_render::entities::pool_table_stand_world;

fn active_pool_table(s: &WvAppState) -> Option<(Vec3, f32, PoolTableState)> {
    let tid = s.pool.active_table_id?;
    s.level
        .ecs
        .world
        .query::<(&Transform, &PoolTableState)>()
        .iter()
        .find(|(_, (_, st))| st.table_id == tid)
        .map(|(_, (tf, st))| (tf.position, tf.yaw, st.clone()))
}

fn turn_banner_label(tbl: &PoolTableState) -> (String, Color) {
    if tbl.phase == PoolPhase::Finished {
        let winner = tbl.winner.as_deref().unwrap_or("Player");
        let label = if winner.eq_ignore_ascii_case("House Bot") || winner.eq_ignore_ascii_case("bot")
        {
            "Moss wins".to_string()
        } else {
            "You win".to_string()
        };
        return (label, srgb(0.95, 0.90, 0.74, 0.96));
    }

    let raw_player = tbl.players[tbl.turn]
        .as_deref()
        .unwrap_or(if tbl.turn == 0 { "Player" } else { "Moss" });
    let is_bot =
        raw_player.eq_ignore_ascii_case("House Bot") || raw_player.eq_ignore_ascii_case("bot");

    if tbl.phase == PoolPhase::BallInHand {
        let label = if is_bot {
            "Moss · Ball in hand".to_string()
        } else {
            "Ball in hand".to_string()
        };
        return (label, OCHRE);
    }

    if is_bot {
        ("Moss's turn".to_string(), srgb(0.84, 0.88, 0.68, 0.94))
    } else {
        ("Your turn".to_string(), srgb(0.94, 0.88, 0.74, 0.94))
    }
}

fn rotate_z(v: Vec3, yaw: f32) -> Vec3 {
    let c = yaw.cos();
    let s = yaw.sin();
    Vec3::new(v.x * c - v.y * s, v.x * s + v.y * c, v.z)
}

pub fn view(s: &WvAppState) -> Option<El> {
    if s.console_open || s.paused || s.editor_active || s.compare_quad || s.demo_player.is_some() {
        return None;
    }

    let vw = s.viewport_rect[2].max(320.0);
    let vh = s.viewport_rect[3].max(240.0);
    let cx = vw * 0.5;

    // 1. Walking near a pool table: show minimal `[e] play pool` prompt
    if !s.pool.is_active() {
        if s.coopedit.active || s.pool.nearby_table_id.is_none() {
            return None;
        }
        let prompt_w = 132.0;
        let prompt_y = (vh - 74.0).max(12.0);
        return Some(
            el().absolute(0.0, 0.0)
                .size(vw, vh)
                .inert()
                .child(
                    el().absolute((cx - prompt_w * 0.5).max(12.0), prompt_y)
                        .w(prompt_w)
                        .py(5.0)
                        .radius(RADIUS)
                        .fill(BG_OBSIDIAN)
                        .border(1.0, BORDER_NORMAL)
                        .center()
                        .child(
                            text("[e] play pool")
                                .font(TextStyle::new(11.0, 500.0).mono())
                                .color(CHALK),
                        ),
                ),
        );
    }

    let (tbl_pos, tbl_yaw, tbl) = active_pool_table(s)?;
    let upm = s.level.units_per_metre.max(1.0);
    let aspect = (vw / vh).max(0.5);
    let view_proj = s.camera.view_proj(aspect);

    let mut layer = el().absolute(0.0, 0.0).size(vw, vh);

    // 2. Floating screen-projected white nameplates directly above seated pawns (`Player`, `Moss (bot)`)
    let (p0_pos, _) = pool_table_stand_world(tbl_pos, tbl_yaw, 0, upm);
    let p0_head = p0_pos + Vec3::new(0.0, 0.0, 1.72 * upm);
    if let Some([sx, sy]) = project_world_to_screen(p0_head, view_proj, vw, vh) {
        let label_w = 140.0;
        layer = layer.child(
            el().absolute((sx - label_w * 0.5).clamp(8.0, vw - label_w - 8.0), (sy - 20.0).clamp(8.0, vh - 40.0))
                .w(label_w)
                .center()
                .inert()
                .child(
                    text("Player")
                        .font(TextStyle::new(17.0, 700.0))
                        .color(srgb(0.96, 0.94, 0.90, 0.96)),
                ),
        );
    }

    if tbl.house_bot {
        let (p1_pos, _) = pool_table_stand_world(tbl_pos, tbl_yaw, 1, upm);
        let p1_head = p1_pos + Vec3::new(0.0, 0.0, 1.72 * upm);
        if let Some([sx, sy]) = project_world_to_screen(p1_head, view_proj, vw, vh) {
            let label_w = 160.0;
            layer = layer.child(
                el().absolute((sx - label_w * 0.5).clamp(8.0, vw - label_w - 8.0), (sy - 20.0).clamp(8.0, vh - 40.0))
                    .w(label_w)
                    .center()
                    .inert()
                    .child(
                        text("Moss (bot)")
                            .font(TextStyle::new(17.0, 700.0))
                            .color(srgb(0.96, 0.94, 0.90, 0.96)),
                    ),
            );
        }
    }

    // 3. Subtle diegetic `Your turn` / `Moss's turn` / `Ball in hand` label centered on the top walnut rail
    let (turn_str, turn_col) = turn_banner_label(&tbl);
    let top_rail_world = tbl_pos
        + rotate_z(
            Vec3::new(0.0, (TABLE_HALF_LENGTH + RAIL_WIDTH * 0.52) * upm, (RAIL_TOP_Y + 0.01) * upm),
            tbl_yaw,
        );
    let banner_pos = project_world_to_screen(top_rail_world, view_proj, vw, vh)
        .map(|[sx, sy]| ((sx - 90.0).clamp(16.0, vw - 196.0), (sy - 10.0).clamp(14.0, vh * 0.35)))
        .unwrap_or(((cx - 90.0).max(16.0), 22.0));
    layer = layer.child(
        el().absolute(banner_pos.0, banner_pos.1)
            .w(180.0)
            .center()
            .inert()
            .child(
                text(turn_str)
                    .font(TextStyle::new(14.0, 600.0))
                    .color(turn_col),
            ),
    );

    // 4. Sleek minimal power bar shown ONLY while actively dragging back the cue
    if s.pool.charging && matches!(tbl.phase, PoolPhase::Aiming | PoolPhase::Waiting) {
        let power = s.pool.aim_power.clamp(0.0, 1.0);
        let track_w = 210.0;
        let fill_w = (track_w * power).max(2.0);
        let fill_col = if power > 0.82 {
            TERRACOTTA
        } else if power > 0.50 {
            OCHRE
        } else {
            TEAL
        };
        let pct = (power * 100.0).round() as u32;
        let track = el()
            .w(track_w)
            .h(5.0)
            .radius(RADIUS)
            .fill(with_alpha(BG_OBSIDIAN, 0.94))
            .border(1.0, BORDER_NORMAL)
            .child(el().w(fill_w).h(5.0).radius(RADIUS).fill(fill_col));

        layer = layer.child(
            el().absolute(0.0, (vh - 52.0).max(16.0))
                .w(vw)
                .center()
                .inert()
                .child(
                    row()
                        .px(10.0)
                        .py(5.0)
                        .gap(8.0)
                        .radius(RADIUS)
                        .fill(with_alpha(BG_OBSIDIAN, 0.88))
                        .border(1.0, BORDER_NORMAL)
                        .center()
                        .child(track)
                        .child(
                            text(format!("{pct:>3}%"))
                                .font(TextStyle::new(10.5, 600.0).mono())
                                .color(fill_col),
                        ),
                ),
        );
    }

    // 5. Minimal bottom-left `~ Console` label/button
    layer = layer.child(
        el().absolute(14.0, (vh - 38.0).max(12.0))
            .px(8.0)
            .py(5.0)
            .radius(RADIUS)
            .preserve_focus_on_press(true)
            .on_press_tx(|s: &mut WvAppState, tx: &mut Tx| {
                s.set_console_open(true);
                tx.instant();
            })
            .child(
                text("~ Console")
                    .font(TextStyle::new(11.5, 500.0))
                    .color(with_alpha(CHALK_MUTED, 0.88)),
            ),
    );

    // 6. Minimal bottom-right `Leave table` + `≡` obsidian buttons (exact canonical layout)
    let btn_border = with_alpha(CHALK, 0.24);
    let btn_bg = srgb(0.08, 0.06, 0.05, 0.82);
    layer = layer.child(
        el().absolute((vw - 156.0).max(12.0), (vh - 48.0).max(12.0))
            .child(
                row()
                    .gap(8.0)
                    .center()
                    .child(
                        el().px(14.0)
                            .py(8.0)
                            .radius(RADIUS)
                            .fill(btn_bg)
                            .border(1.0, btn_border)
                            .preserve_focus_on_press(true)
                            .on_press_tx(|s: &mut WvAppState, tx: &mut Tx| {
                                s.exit_pool_mode();
                                tx.instant();
                            })
                            .child(
                                text("Leave table")
                                    .font(TextStyle::new(12.5, 500.0))
                                    .color(CHALK),
                            ),
                    )
                    .child(
                        el().w(34.0)
                            .h(34.0)
                            .radius(RADIUS)
                            .fill(btn_bg)
                            .border(1.0, btn_border)
                            .center()
                            .preserve_focus_on_press(true)
                            .on_press_tx(|s: &mut WvAppState, tx: &mut Tx| {
                                s.set_paused(true);
                                tx.instant();
                            })
                            .child(
                                text("≡")
                                    .font(TextStyle::new(16.0, 500.0))
                                    .color(CHALK),
                            ),
                    ),
            ),
    );

    Some(layer)
}
