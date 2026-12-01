//! Minimal matte obsidian / warm chalk Pool HUD:
//! - Proximity `[e] play pool` prompt when standing near a table
//! - Top-center compact turn/status pill with remaining solids (1–7) and stripes (9–15) dots
//! - Bottom-center 240×6px power meter + lowercase key legend

use crate::state::WvAppState;
use crate::ui::theme::{
    BG_OBSIDIAN, BORDER_NORMAL, CHALK, CHALK_MUTED, CHALK_SUBTLE, OCHRE, RADIUS, SAGE, TEAL,
    TERRACOTTA, srgb, with_alpha,
};
use rune::{Color, El, TextStyle, col, el, row, text};
use wv_core::entities::pool::{PoolGroup, PoolPhase, PoolTableState};

fn ball_swatch_color(id: u8) -> Color {
    match id {
        1 | 9 => srgb(0.95, 0.78, 0.14, 1.0),  // yellow
        2 | 10 => srgb(0.18, 0.42, 0.86, 1.0), // blue
        3 | 11 => srgb(0.86, 0.22, 0.20, 1.0), // red
        4 | 12 => srgb(0.56, 0.24, 0.76, 1.0), // purple
        5 | 13 => srgb(0.92, 0.48, 0.14, 1.0), // orange
        6 | 14 => srgb(0.16, 0.64, 0.34, 1.0), // green
        7 | 15 => srgb(0.58, 0.16, 0.18, 1.0), // maroon
        8 => srgb(0.16, 0.16, 0.18, 1.0),      // eight ball
        _ => CHALK,
    }
}

fn active_pool_table(s: &WvAppState) -> Option<PoolTableState> {
    let tid = s.pool.active_table_id?;
    s.level
        .ecs
        .world
        .query::<&PoolTableState>()
        .iter()
        .find(|(_, st)| st.table_id == tid)
        .map(|(_, st)| st.clone())
}

fn turn_status_label(tbl: &PoolTableState) -> (String, Color) {
    if tbl.phase == PoolPhase::Finished {
        let winner = tbl
            .winner
            .as_deref()
            .unwrap_or("p1")
            .to_ascii_lowercase();
        return (format!("{winner} wins"), SAGE);
    }

    let raw_player = tbl.players[tbl.turn]
        .as_deref()
        .unwrap_or(if tbl.turn == 0 { "p1" } else { "p2" });
    let player_lower = raw_player.to_ascii_lowercase();
    let is_bot = player_lower == "house bot" || player_lower == "bot";

    if tbl.phase == PoolPhase::BallInHand {
        let who = if is_bot { "house bot" } else { player_lower.as_str() };
        return (format!("{who} · ball in hand"), OCHRE);
    }

    if is_bot {
        return ("house bot".to_string(), SAGE);
    }

    let group_str = match tbl.groups[tbl.turn] {
        Some(PoolGroup::Solid) => "solids",
        Some(PoolGroup::Stripe) => "stripes",
        None => "open",
    };

    if tbl.phase == PoolPhase::Rolling {
        (format!("{player_lower} · rolling"), CHALK_MUTED)
    } else {
        (format!("{player_lower} · {group_str}"), CHALK)
    }
}

fn ball_dot(id: u8, remaining: bool, is_stripe: bool) -> El {
    let base = ball_swatch_color(id);
    if !remaining {
        return el()
            .w(7.0)
            .h(7.0)
            .radius(3.5)
            .fill(with_alpha(CHALK, 0.06))
            .border(1.0, with_alpha(CHALK, 0.16));
    }
    if is_stripe {
        el().w(7.0)
            .h(7.0)
            .radius(3.5)
            .fill(base)
            .border(1.5, with_alpha(CHALK, 0.85))
    } else {
        el().w(7.0)
            .h(7.0)
            .radius(3.5)
            .fill(base)
            .border(1.0, with_alpha(BG_OBSIDIAN, 0.65))
    }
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

    let tbl = active_pool_table(s)?;
    let mut layer = el().absolute(0.0, 0.0).size(vw, vh).inert();

    // 2. Top-center compact pill: turn/status + solids (1..=7) & stripes (9..=15) dots
    let (status_str, status_col) = turn_status_label(&tbl);
    let mut solids_row = row().gap(4.0).center();
    for id in 1u8..=7 {
        let on_table = tbl.balls.iter().any(|b| b.id == id && !b.pocketed);
        solids_row = solids_row.child(ball_dot(id, on_table, false));
    }
    let mut stripes_row = row().gap(4.0).center();
    for id in 9u8..=15 {
        let on_table = tbl.balls.iter().any(|b| b.id == id && !b.pocketed);
        stripes_row = stripes_row.child(ball_dot(id, on_table, true));
    }

    let mut top_pill = row()
        .px(12.0)
        .py(6.0)
        .gap(10.0)
        .radius(RADIUS)
        .fill(BG_OBSIDIAN)
        .border(1.0, BORDER_NORMAL)
        .center()
        .child(
            text(status_str)
                .font(TextStyle::new(11.0, 600.0).mono())
                .color(status_col),
        )
        .child(
            text("·")
                .font(TextStyle::new(11.0, 400.0).mono())
                .color(CHALK_SUBTLE),
        )
        .child(solids_row)
        .child(
            text("·")
                .font(TextStyle::new(11.0, 400.0).mono())
                .color(CHALK_SUBTLE),
        )
        .child(stripes_row);

    if tbl.house_bot {
        top_pill = top_pill
            .child(
                text("·")
                    .font(TextStyle::new(11.0, 400.0).mono())
                    .color(CHALK_SUBTLE),
            )
            .child(
                text("moss")
                    .font(TextStyle::new(10.0, 600.0).mono())
                    .color(SAGE),
            );
    }

    if s.pool.cutaway {
        top_pill = top_pill
            .child(
                text("·")
                    .font(TextStyle::new(11.0, 400.0).mono())
                    .color(CHALK_SUBTLE),
            )
            .child(
                text("cutaway")
                    .font(TextStyle::new(10.0, 600.0).mono())
                    .color(OCHRE),
            );
    }

    if !s.pool.sound_enabled {
        top_pill = top_pill
            .child(
                text("·")
                    .font(TextStyle::new(11.0, 400.0).mono())
                    .color(CHALK_SUBTLE),
            )
            .child(
                text("muted")
                    .font(TextStyle::new(10.0, 600.0).mono())
                    .color(CHALK_MUTED),
            );
    }

    layer = layer.child(
        el().absolute(0.0, 16.0)
            .w(vw)
            .center()
            .child(top_pill),
    );

    // 3. Bottom-center sleek power meter (240px × 6px) + subtle lowercase key legend
    let power = s.pool.aim_power.clamp(0.0, 1.0);
    let track_w = 240.0;
    let fill_w = (track_w * power).max(2.0);
    let fill_col = if power > 0.82 {
        TERRACOTTA
    } else if power > 0.50 {
        OCHRE
    } else {
        TEAL
    };
    let pct = (power * 100.0).round() as u32;

    let mut bottom_stack = col().gap(6.0).center();

    if tbl.phase == PoolPhase::BallInHand {
        bottom_stack = bottom_stack.child(
            el().px(10.0)
                .py(4.0)
                .radius(RADIUS)
                .fill(BG_OBSIDIAN)
                .border(1.0, with_alpha(OCHRE, 0.50))
                .child(
                    text("ball in hand · move cursor over felt · click to place")
                        .font(TextStyle::new(10.5, 500.0).mono())
                        .color(OCHRE),
                ),
        );
    } else if matches!(tbl.phase, PoolPhase::Aiming | PoolPhase::Waiting) && (s.pool.charging || power > 0.01) {
        let track = el()
            .w(track_w)
            .h(6.0)
            .radius(RADIUS)
            .fill(with_alpha(BG_OBSIDIAN, 0.94))
            .border(1.0, BORDER_NORMAL)
            .child(el().w(fill_w).h(6.0).radius(RADIUS).fill(fill_col));

        let power_row = row()
            .px(10.0)
            .py(5.0)
            .gap(8.0)
            .radius(RADIUS)
            .fill(BG_OBSIDIAN)
            .border(1.0, BORDER_NORMAL)
            .center()
            .child(track)
            .child(
                text(format!("{pct:>3}%"))
                    .font(TextStyle::new(10.5, 600.0).mono())
                    .color(if s.pool.charging { fill_col } else { CHALK_MUTED }),
            );

        bottom_stack = bottom_stack.child(power_row);
    }

    let legend = "aim mouse · drag back shoot · rmb orbit · scroll zoom · c cutaway · b bot · r rerack · m sound · e leave";
    bottom_stack = bottom_stack.child(
        el().px(10.0)
            .py(4.0)
            .radius(RADIUS)
            .fill(with_alpha(BG_OBSIDIAN, 0.84))
            .border(1.0, BORDER_NORMAL)
            .child(
                text(legend)
                    .font(TextStyle::new(10.0, 400.0).mono())
                    .color(CHALK_MUTED),
            ),
    );

    layer = layer.child(
        el().absolute(0.0, (vh - 68.0).max(12.0))
            .w(vw)
            .center()
            .child(bottom_stack),
    );

    Some(layer)
}
