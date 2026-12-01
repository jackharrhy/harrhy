//! Minimal `Esc` pause card (`310px` matte obsidian, `2px` sharp corners, `1px` chalk hairlines).

use crate::assets::MapId;
use crate::state::WvAppState;
use crate::ui::theme::{
    BG_OBSIDIAN, BG_SCRIM, BORDER_HOVER, CHALK, CHALK_MUTED, CHALK_SUBTLE, OCHRE, RADIUS, SAGE,
    TEAL, TERRACOTTA, action_row, chip, hairline,
};
use rune::{El, TextStyle, col, el, row, text};
use wv_render::bsp::{ColorMode, RenderResolution, TexelFilter};

pub fn view(s: &WvAppState) -> El {
    let vw = s.viewport_rect[2].max(320.0);
    let vh = s.viewport_rect[3].max(240.0);

    let mode_tag = if s.net.is_some() {
        "multiplayer"
    } else {
        "singleplayer"
    };
    let subtitle = format!("{} · {mode_tag}", s.level.map_id.slug());

    let is_90s = s.sauce.color_mode != ColorMode::TrueColor
        || s.sauce.texel_filter == TexelFilter::Nearest;

    let maps_row = row()
        .w_full()
        .gap(5.0)
        .child(
            el().w(38.0).py(4.0).child(
                text("maps")
                    .font(TextStyle::new(10.0, 500.0).mono())
                    .color(CHALK_SUBTLE),
            ),
        )
        .child(chip("sandbox", s.level.map_id == MapId::Sandbox, Some(TEAL), |s| {
            s.switch_map(MapId::Sandbox);
            s.set_paused(false);
        }))
        .child(chip("hall", s.level.map_id == MapId::Hall, Some(TEAL), |s| {
            s.switch_map(MapId::Hall);
            s.set_paused(false);
        }))
        .child(chip("surf", s.level.map_id == MapId::Surf, Some(TEAL), |s| {
            s.switch_map(MapId::Surf);
            s.set_paused(false);
        }))
        .child(chip(
            "garden",
            s.level.map_id == MapId::SystemsGarden,
            Some(TEAL),
            |s| {
                s.switch_map(MapId::SystemsGarden);
                s.set_paused(false);
            },
        ));

    let look_row = row()
        .w_full()
        .gap(5.0)
        .child(
            el().w(38.0).py(4.0).child(
                text("look")
                    .font(TextStyle::new(10.0, 500.0).mono())
                    .color(CHALK_SUBTLE),
            ),
        )
        .child(chip("90s", is_90s, Some(OCHRE), |s| {
            let currently_90s = s.sauce.color_mode != ColorMode::TrueColor
                || s.sauce.texel_filter == TexelFilter::Nearest;
            if currently_90s {
                s.sauce.color_mode = ColorMode::TrueColor;
                s.sauce.texel_filter = TexelFilter::Linear;
                s.sauce.resolution = RenderResolution::Native;
            } else {
                s.sauce.color_mode = ColorMode::QuakeBandsBayer;
                s.sauce.texel_filter = TexelFilter::Nearest;
            }
            s.sync_cvars_from_state();
        }))
        .child(chip("ssao", s.ssao.enabled, Some(SAGE), |s| {
            s.ssao.enabled = !s.ssao.enabled;
            s.sync_cvars_from_state();
        }))
        .child(chip("bloom", s.hdr.bloom_enabled, Some(SAGE), |s| {
            s.hdr.bloom_enabled = !s.hdr.bloom_enabled;
            s.sync_cvars_from_state();
        }))
        .child(chip("4-way", s.compare_quad, Some(TEAL), |s| {
            s.compare_quad = !s.compare_quad;
            s.set_paused(false);
        }));

    let card = col()
        .key("pause-modal")
        .modal(false, |s: &mut WvAppState| s.set_paused(false))
        .focus_return("world-viewport")
        .w(310.0)
        .padding(18.0)
        .gap(10.0)
        .radius(RADIUS)
        .fill(BG_OBSIDIAN)
        .border(1.0, BORDER_HOVER)
        .child(
            col()
                .w_full()
                .gap(2.0)
                .child(
                    text("PAUSED")
                        .font(TextStyle::new(22.0, 700.0))
                        .color(CHALK),
                )
                .child(
                    text(subtitle)
                        .font(TextStyle::new(11.0, 400.0).mono())
                        .color(CHALK_MUTED),
                ),
        )
        .child(hairline())
        .child(
            col()
                .w_full()
                .gap(6.0)
                .child(action_row("resume", None, None, true, |s| {
                    s.set_paused(false);
                }))
                .child(action_row("respawn", Some("[r]"), None, false, |s| {
                    s.respawn();
                    s.set_paused(false);
                }))
                .child(action_row(
                    "build mode",
                    Some("[f5]"),
                    s.coopedit.active.then_some(TEAL),
                    false,
                    |s| {
                        s.toggle_coopedit();
                    },
                ))
                .child(action_row("console", Some("[~]"), None, false, |s| {
                    s.set_paused(false);
                    s.set_console_open(true);
                })),
        )
        .child(hairline())
        .child(col().w_full().gap(6.0).child(maps_row).child(look_row))
        .child(hairline())
        .child(action_row("quit", None, Some(TERRACOTTA), false, |s| {
            s.should_quit = true;
        }));

    el().absolute(0.0, 0.0)
        .size(vw, vh)
        .fill(BG_SCRIM)
        .center()
        .child(card)
}
