//! Translucent `Esc` pause / settings / server-browser modal (`max_h(vh - 48)` + inner scroll).

use crate::assets::MapId;
use crate::state::{AppProfile, PauseTab, WvAppState};
use crate::ui::theme::{
    AMBER_ACCENT, BONE_INK, BORDER_STRONG, BORDER_SUBTLE, DARK_INK, MINT_ACCENT, MUTED_INK,
    RADIUS, SCRIM_BG, SURFACE_DARK, danger_pill, mint_pill, pill, rgba, section_label,
};
use rune::{Cursor, El, ScrollSpec, TextStyle, Tx, col, el, row, text, text_input};
use std::time::Duration;
use wv_render::bsp::{ColorMode, RenderResolution, SkyMode, TexelFilter};
use wv_render::hdr::TonemapMode;

pub fn view(s: &WvAppState) -> El {
    let vw = s.viewport_rect[2].max(320.0);
    let vh = s.viewport_rect[3].max(240.0);
    let modal_w = (vw - 32.0).clamp(320.0, 560.0);
    let modal_h = (vh - 48.0).clamp(240.0, 440.0);

    let header = row()
        .w_full()
        .gap(8.0)
        .child(
            col()
                .gap(2.0)
                .child(
                    text(format!("{} · {}", s.profile.title().to_uppercase(), s.level.map_id.label()))
                        .font(TextStyle::new(14.5, 700.0))
                        .color(BONE_INK),
                )
                .child(
                    text(format!(
                        "{} · {:.0} u/m",
                        s.level.map_id.slug(),
                        s.level.units_per_metre
                    ))
                    .font(TextStyle::new(10.5, 500.0).mono())
                    .color(MUTED_INK),
                ),
        )
        .child(el().grow(1.0))
        .child(
            el().px(12.0)
                .py(6.0)
                .radius(RADIUS)
                .fill(MINT_ACCENT)
                .cursor(Cursor::Pointer)
                .preserve_focus_on_press(true)
                .on_press_tx(|s: &mut WvAppState, tx: &mut Tx| {
                    s.set_paused(false);
                    tx.wake_after(Duration::from_millis(8));
                    tx.instant();
                })
                .child(
                    text("Resume (Esc)")
                        .font(TextStyle::new(11.5, 700.0))
                        .color(DARK_INK),
                ),
        );

    let tabs = row()
        .w_full()
        .gap(6.0)
        .child(pill("Play & Maps", s.pause_tab == PauseTab::Play, |s| {
            s.pause_tab = PauseTab::Play;
        }))
        .child(pill("Physics & Spawn", s.pause_tab == PauseTab::Physics, |s| {
            s.pause_tab = PauseTab::Physics;
        }))
        .child(pill("Render & HDR", s.pause_tab == PauseTab::Render, |s| {
            s.pause_tab = PauseTab::Render;
        }))
        .child(pill("Servers", s.pause_tab == PauseTab::Servers, |s| {
            s.pause_tab = PauseTab::Servers;
            s.refresh_server_browser(None);
        }));

    let mut body = col()
        .key("pause-scroll")
        .w_full()
        .min_h(0.0)
        .grow(1.0)
        .scroll(ScrollSpec {
            stick_bottom: false,
        });

    let tab_key = match s.pause_tab {
        PauseTab::Play => "pause-tab-play",
        PauseTab::Physics => "pause-tab-physics",
        PauseTab::Render => "pause-tab-render",
        PauseTab::Servers => "pause-tab-servers",
    };
    let mut tab_col = col().key(tab_key).w_full().gap(12.0);

    match s.pause_tab {
        PauseTab::Play => {
            if s.profile == AppProfile::World {
                tab_col = tab_col.child(section_label("WORLD MAPS (BSP30)")).child(
                    row()
                        .w_full()
                        .gap(6.0)
                        .child(pill("Pool Hall", s.level.map_id == MapId::Hall, |s| {
                            s.switch_map(MapId::Hall)
                        }))
                        .child(pill("Surf Arena", s.level.map_id == MapId::Surf, |s| {
                            s.switch_map(MapId::Surf)
                        }))
                        .child(pill(
                            "Systems Garden",
                            s.level.map_id == MapId::SystemsGarden,
                            |s| s.switch_map(MapId::SystemsGarden),
                        )),
                );
            }

            tab_col = tab_col.child(section_label("FOOTBAG MAPS (VALVE 220 .MAP)")).child(
                row()
                    .w_full()
                    .gap(6.0)
                    .child(pill("Alley Yard", s.level.map_id == MapId::AlleyYard, |s| {
                        s.switch_map(MapId::AlleyYard)
                    }))
                    .child(pill("Arena Test", s.level.map_id == MapId::ArenaTest, |s| {
                        s.switch_map(MapId::ArenaTest)
                    }))
                    .child(pill("Dev Hub", s.level.map_id == MapId::DevMap, |s| {
                        s.switch_map(MapId::DevMap)
                    })),
            );

            let mut mode_row = row()
                .w_full()
                .gap(6.0)
                .child(pill("Single View", !s.compare_quad, |s| {
                    s.compare_quad = false
                }))
                .child(pill("4-Way Compare (Tab)", s.compare_quad, |s| {
                    s.compare_quad = true
                }))
                .child(mint_pill("~ Console", s.console_open, |s| {
                    s.set_paused(false);
                    s.set_console_open(true);
                }));

            if s.profile == AppProfile::World {
                mode_row = mode_row.child(mint_pill(
                    "Worldview Editor (F5)",
                    s.editor_active,
                    |s| s.toggle_editor(),
                ));
            }

            tab_col = tab_col
                .child(section_label("VIEW & TOOLS"))
                .child(mode_row)
                .child(
                    row()
                        .w_full()
                        .gap(6.0)
                        .child(pill("Respawn (R)", false, |s| s.respawn()))
                        .child(danger_pill("Quit", |s| s.should_quit = true)),
                );
        }
        PauseTab::Physics => {
            tab_col = tab_col
                .child(section_label("SCHMOVEMENT"))
                .child(
                    row()
                        .w_full()
                        .gap(6.0)
                        .child(pill("Surf Bhop (aa 100)", s.surf_mode, |s| {
                            s.set_surf_mode(true);
                        }))
                        .child(pill("Stock (aa 10)", !s.surf_mode, |s| {
                            s.set_surf_mode(false);
                        }))
                        .child(mint_pill("Noclip (N)", s.noclip, |s| {
                            s.noclip = !s.noclip;
                            s.sync_cvars_from_state();
                        }))
                        .child(pill("Respawn", false, |s| s.respawn())),
                )
                .child(section_label("SPAWN ECS ENTITIES"))
                .child(
                    row()
                        .w_full()
                        .gap(6.0)
                        .child(pill("+ Footbag", false, |s| {
                            s.spawn_entity_in_front("footbag", None)
                        }))
                        .child(pill("+ Pool Table", false, |s| {
                            s.spawn_entity_in_front("pool_table", None)
                        }))
                        .child(pill("+ Chess Board", false, |s| {
                            s.spawn_entity_in_front("chess", None)
                        }))
                        .child(pill("+ Portal", false, |s| {
                            s.spawn_entity_in_front("portal", None)
                        })),
                );
        }
        PauseTab::Render => {
            let copy_label = if s.copied_flash {
                "Copied Preset JSON!"
            } else {
                "Copy Preset JSON"
            };
            tab_col = tab_col
                .child(section_label("90s RENDER SAUCE"))
                .child(
                    row()
                        .w_full()
                        .gap(6.0)
                        .child(pill(
                            "Nearest",
                            s.sauce.texel_filter == TexelFilter::Nearest,
                            |s| {
                                s.sauce.texel_filter = TexelFilter::Nearest;
                                s.sync_cvars_from_state();
                            },
                        ))
                        .child(pill(
                            "Linear",
                            s.sauce.texel_filter == TexelFilter::Linear,
                            |s| {
                                s.sauce.texel_filter = TexelFilter::Linear;
                                s.sync_cvars_from_state();
                            },
                        ))
                        .child(pill(
                            RenderResolution::Native.label(),
                            s.sauce.resolution == RenderResolution::Native,
                            |s| {
                                s.sauce.resolution = RenderResolution::Native;
                                s.sync_cvars_from_state();
                            },
                        ))
                        .child(pill(
                            RenderResolution::Retro640x360.label(),
                            s.sauce.resolution == RenderResolution::Retro640x360,
                            |s| {
                                s.sauce.resolution = RenderResolution::Retro640x360;
                                s.sync_cvars_from_state();
                            },
                        ))
                        .child(pill(
                            RenderResolution::Retro320x200.label(),
                            s.sauce.resolution == RenderResolution::Retro320x200,
                            |s| {
                                s.sauce.resolution = RenderResolution::Retro320x200;
                                s.sync_cvars_from_state();
                            },
                        )),
                )
                .child(
                    row()
                        .w_full()
                        .gap(6.0)
                        .child(pill(
                            ColorMode::TrueColor.label(),
                            s.sauce.color_mode == ColorMode::TrueColor,
                            |s| {
                                s.sauce.color_mode = ColorMode::TrueColor;
                                s.sync_cvars_from_state();
                            },
                        ))
                        .child(pill(
                            ColorMode::Rgb565Bayer.label(),
                            s.sauce.color_mode == ColorMode::Rgb565Bayer,
                            |s| {
                                s.sauce.color_mode = ColorMode::Rgb565Bayer;
                                s.sync_cvars_from_state();
                            },
                        ))
                        .child(pill(
                            ColorMode::QuakeBandsBayer.label(),
                            s.sauce.color_mode == ColorMode::QuakeBandsBayer,
                            |s| {
                                s.sauce.color_mode = ColorMode::QuakeBandsBayer;
                                s.sync_cvars_from_state();
                            },
                        )),
                )
                .child(
                    row()
                        .w_full()
                        .gap(6.0)
                        .child(pill("Moody Dark", s.sauce.dark_floor, |s| {
                            s.sauce.dark_floor = !s.sauce.dark_floor;
                            s.sync_cvars_from_state();
                        }))
                        .child(pill(
                            s.sauce.sky_mode.label(),
                            s.sauce.sky_mode != SkyMode::DuskGradient,
                            |s| {
                                s.sauce.sky_mode = match s.sauce.sky_mode {
                                    SkyMode::TremorNight => SkyMode::DuskGradient,
                                    SkyMode::DuskGradient => SkyMode::FootbagStylized,
                                    SkyMode::FootbagStylized => SkyMode::TremorNight,
                                };
                                s.sync_cvars_from_state();
                            },
                        ))
                        .child(pill("Overbright", s.sauce.overbright_glow, |s| {
                            s.sauce.overbright_glow = !s.sauce.overbright_glow;
                            s.sync_cvars_from_state();
                        }))
                        .child(pill("Liquid", s.sauce.liquid_swell, |s| {
                            s.sauce.liquid_swell = !s.sauce.liquid_swell;
                            s.sync_cvars_from_state();
                        })),
                )
                .child(section_label("HDR & APPLE XDR / BLOOM"))
                .child(
                    row()
                        .w_full()
                        .gap(6.0)
                        .child(mint_pill("HDR Bloom", s.hdr.bloom_enabled, |s| {
                            s.hdr.bloom_enabled = !s.hdr.bloom_enabled;
                            s.sync_cvars_from_state();
                        }))
                        .child(pill(
                            "AgX",
                            s.hdr.tonemap == TonemapMode::Agx,
                            |s| s.hdr.tonemap = TonemapMode::Agx,
                        ))
                        .child(pill(
                            "ACES",
                            s.hdr.tonemap == TonemapMode::Aces,
                            |s| s.hdr.tonemap = TonemapMode::Aces,
                        ))
                        .child(pill(
                            "1.0x SDR",
                            (s.hdr.hdr_headroom - 1.0).abs() < 0.1,
                            |s| {
                                s.hdr.hdr_headroom = 1.0;
                                s.sync_cvars_from_state();
                            },
                        ))
                        .child(pill(
                            "2.0x EDR",
                            (s.hdr.hdr_headroom - 2.0).abs() < 0.1,
                            |s| {
                                s.hdr.hdr_headroom = 2.0;
                                s.sync_cvars_from_state();
                            },
                        ))
                        .child(pill(
                            "4.0x XDR",
                            (s.hdr.hdr_headroom - 4.0).abs() < 0.1,
                            |s| {
                                s.hdr.hdr_headroom = 4.0;
                                s.sync_cvars_from_state();
                            },
                        )),
                )
                .child(
                    row()
                        .w_full()
                        .gap(8.0)
                        .child(
                            el().px(10.0)
                                .py(5.0)
                                .radius(RADIUS)
                                .fill(if s.copied_flash {
                                    rgba(0.451, 0.941, 0.780, 0.22)
                                } else {
                                    rgba(0.14, 0.15, 0.18, 0.95)
                                })
                                .border(1.0, BORDER_SUBTLE)
                                .cursor(Cursor::Pointer)
                                .preserve_focus_on_press(true)
                                .on_press_tx(|s: &mut WvAppState, tx: &mut Tx| {
                                    tx.copy(s.sauce.to_preset_json());
                                    s.copied_flash = true;
                                    tx.instant();
                                })
                                .child(
                                    text(copy_label)
                                        .font(TextStyle::new(11.5, 600.0))
                                        .color(if s.copied_flash {
                                            MINT_ACCENT
                                        } else {
                                            BONE_INK
                                        }),
                                ),
                        )
                        .child(el().grow(1.0))
                        .child(
                            text(if s.edr_supported {
                                format!("Apple EDR max {:.1}x", s.edr_max_headroom)
                            } else {
                                "SDR display (AgX fallback)".to_string()
                            })
                            .font(TextStyle::new(10.5, 500.0).mono())
                            .color(MUTED_INK),
                        ),
                );
        }
        PauseTab::Servers => {
            let browser = s
                .server_browser
                .lock()
                .map(|g| g.clone())
                .unwrap_or_default();

            tab_col = tab_col
                .child(section_label("DIRECT CONNECT (UDP OR WS://)"))
                .child(
                    row()
                        .w_full()
                        .gap(6.0)
                        .child(
                            row()
                                .grow(1.0)
                                .h(28.0)
                                .px(8.0)
                                .fill(rgba(0.028, 0.030, 0.034, 0.9))
                                .border(1.0, BORDER_SUBTLE)
                                .radius(RADIUS)
                                .child(
                                    text_input(
                                        &s.connect_addr_input,
                                        TextStyle::new(12.0, 400.0).mono(),
                                    )
                                    .key("connect-addr-input")
                                    .color(BONE_INK)
                                    .single_line()
                                    .grow(1.0)
                                    .placeholder("127.0.0.1:7777 or ws://127.0.0.1:7778", MUTED_INK)
                                    .on_edit(|s: &mut WvAppState| &mut s.connect_addr_input)
                                    .on_submit(|s: &mut WvAppState, tx: &mut Tx| {
                                        let addr = s.connect_addr_input.text.clone();
                                        s.connect_to(&addr);
                                        tx.instant();
                                    }),
                                ),
                        )
                        .child(mint_pill("Connect", s.net.is_some(), |s| {
                            let addr = s.connect_addr_input.text.clone();
                            s.connect_to(&addr);
                        }))
                        .child(pill("Refresh", browser.loading, |s| {
                            s.refresh_server_browser(None);
                        })),
                );

            if let Some(ref net) = s.net {
                tab_col = tab_col.child(
                    row()
                        .w_full()
                        .gap(8.0)
                        .child(
                            text(net.status_label())
                                .grow(1.0)
                                .font(TextStyle::new(11.0, 600.0).mono())
                                .color(MINT_ACCENT)
                                .truncate(),
                        )
                        .child(danger_pill("Disconnect", |s| s.disconnect_net())),
                );
            }

            tab_col = tab_col.child(section_label("WORLD-SERVER FLEET (/INSTANCES & /TELEMETRY)"));
            if browser.loading {
                tab_col = tab_col.child(
                    text("Querying world-server...")
                        .font(TextStyle::new(11.5, 400.0).mono())
                        .color(AMBER_ACCENT),
                );
            } else if let Some(ref err) = browser.error {
                tab_col = tab_col.child(
                    text(format!("{} unreachable: {err}", browser.endpoint))
                        .font(TextStyle::new(11.0, 400.0).mono())
                        .color(MUTED_INK)
                        .wrap(),
                );
            } else if browser.instances.is_empty() {
                tab_col = tab_col.child(
                    text("No active instances reported. Click Refresh to poll 127.0.0.1:7770.")
                        .font(TextStyle::new(11.0, 400.0).mono())
                        .color(MUTED_INK)
                        .wrap(),
                );
            } else {
                for inst in &browser.instances {
                    let udp_target = format!("{}:{}", browser.public_host, inst.port);
                    let target_clone = udp_target.clone();
                    tab_col = tab_col.child(
                        row()
                            .key(format!("srv-{}", inst.id))
                            .w_full()
                            .px(8.0)
                            .py(6.0)
                            .gap(8.0)
                            .radius(RADIUS)
                            .fill(rgba(0.10, 0.11, 0.13, 0.95))
                            .border(1.0, BORDER_SUBTLE)
                            .child(
                                col()
                                    .grow(1.0)
                                    .gap(2.0)
                                    .child(
                                        text(format!("{} · {} ({})", inst.id, inst.map, inst.mode))
                                            .font(TextStyle::new(11.5, 600.0).mono())
                                            .color(BONE_INK)
                                            .truncate(),
                                    )
                                    .child(
                                        text(format!(
                                            "{} · {}p/{}b · {}",
                                            udp_target, inst.players, inst.bots, inst.status
                                        ))
                                        .font(TextStyle::new(10.5, 400.0).mono())
                                        .color(MUTED_INK)
                                        .truncate(),
                                    ),
                            )
                            .child(mint_pill("Join UDP", false, move |s| {
                                s.connect_addr_input.replace_text(&target_clone);
                                s.connect_to(&target_clone);
                            })),
                    );
                }
            }
        }
    }

    body = body.child(tab_col);

    let modal = col()
        .key("pause-modal")
        .modal(false, |s: &mut WvAppState| s.set_paused(false))
        .focus_return("world-viewport")
        .w(modal_w)
        .h(modal_h)
        .min_h(0.0)
        .padding(16.0)
        .gap(12.0)
        .radius(RADIUS)
        .fill(SURFACE_DARK)
        .border(1.0, BORDER_STRONG)
        .child(header)
        .child(tabs)
        .child(body);

    el().absolute(0.0, 0.0)
        .size(vw, vh)
        .fill(SCRIM_BG)
        .center()
        .child(modal)
}
