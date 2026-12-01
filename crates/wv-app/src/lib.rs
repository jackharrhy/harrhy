//! Shared Rune UI shell, unified HDR compositor, `~` console, demo scrubber,
//! and `F5` Worldview editor for `world-native` and `footbag-native`.

pub mod assets;
pub mod compositor;
pub mod mac_mouse;
pub mod net_bridge;
pub mod state;
pub mod ui;

use crate::assets::MapId;
use crate::compositor::{VIEWPORT_MARKS, WvCompositor};
use crate::state::{AppProfile, LaunchOptions, WvAppState};
use rune::compose::Frame;
use rune::{
    App, AppSpec, Cursor, Cx, Drag, El, GpuBackend, Key, KeyEvent, Phase, PhysicalInput,
    PhysicalKeyCode, PointerButton, Tx, col, effect, el, row,
};
use std::time::Duration;
use wv_render::macos_edr::{configure_metal_layer_edr, query_macos_edr_headroom};

fn physical_key_name(key: PhysicalKeyCode) -> Option<&'static str> {
    match key {
        PhysicalKeyCode::KeyW => Some("w"),
        PhysicalKeyCode::KeyA => Some("a"),
        PhysicalKeyCode::KeyS => Some("s"),
        PhysicalKeyCode::KeyD => Some("d"),
        PhysicalKeyCode::KeyC => Some("c"),
        PhysicalKeyCode::Space => Some("space"),
        PhysicalKeyCode::ShiftLeft | PhysicalKeyCode::ShiftRight => Some("shift"),
        PhysicalKeyCode::ControlLeft | PhysicalKeyCode::ControlRight => Some("ctrl"),
        PhysicalKeyCode::ArrowLeft => Some("left"),
        PhysicalKeyCode::ArrowRight => Some("right"),
        PhysicalKeyCode::ArrowUp => Some("up"),
        PhysicalKeyCode::ArrowDown => Some("down"),
        _ => None,
    }
}

pub fn handle_physical_input(s: &mut WvAppState, ev: &PhysicalInput, tx: &mut Tx) -> bool {
    match *ev {
        PhysicalInput::FocusLost => {
            s.keys.clear();
            tx.instant();
            false
        }
        PhysicalInput::Modifiers(_) => false,
        PhysicalInput::Key {
            key,
            mods,
            pressed,
            repeat,
        } => {
            if mods.cmd && pressed && key == PhysicalKeyCode::KeyQ {
                s.set_paused(true);
                tx.quit();
                return true;
            }

            if pressed && !repeat && key == PhysicalKeyCode::Backquote {
                s.set_console_open(!s.console_open);
                tx.instant();
                return true;
            }

            if pressed
                && !repeat
                && key == PhysicalKeyCode::F5
                && s.profile == AppProfile::World
                && !s.console_open
            {
                s.toggle_editor();
                tx.instant();
                return true;
            }

            // When console is open, yield all other keys so TextEdit + on_input_key own them.
            if s.console_open {
                return false;
            }

            if pressed && !repeat && key == PhysicalKeyCode::Escape {
                if s.editor_active {
                    s.toggle_editor();
                } else {
                    s.set_paused(!s.paused);
                    if !s.paused {
                        tx.wake_after(Duration::from_millis(8));
                    }
                }
                tx.instant();
                return true;
            }

            if s.paused || s.editor_active {
                return false;
            }

            // Demo playback hotkeys
            if s.demo_player.is_some() {
                if pressed && !repeat {
                    match key {
                        PhysicalKeyCode::Space => {
                            if let Some(p) = s.demo_player.as_mut() {
                                p.paused = !p.paused;
                            }
                            tx.instant();
                            return true;
                        }
                        PhysicalKeyCode::ArrowLeft => {
                            if let Some(p) = s.demo_player.as_mut() {
                                p.seek_time(p.current_time - 1.0);
                            }
                            tx.instant();
                            return true;
                        }
                        PhysicalKeyCode::ArrowRight => {
                            if let Some(p) = s.demo_player.as_mut() {
                                p.seek_time(p.current_time + 1.0);
                            }
                            tx.instant();
                            return true;
                        }
                        PhysicalKeyCode::KeyK => {
                            let t = s
                                .demo_player
                                .as_ref()
                                .map(|p| p.current_time)
                                .unwrap_or(0.0);
                            s.demo_spline.add_keyframe(wv_core::demo::CameraKeyframe {
                                time: t,
                                pos: s.camera.eye,
                                yaw: s.camera.yaw,
                                pitch: s.camera.pitch,
                                roll: 0.0,
                                fov_deg: s.camera.fov_y_rad.to_degrees(),
                            });
                            tx.instant();
                            return true;
                        }
                        PhysicalKeyCode::KeyF => {
                            s.demo_free_mouse = !s.demo_free_mouse;
                            if s.demo_free_mouse {
                                s.lock_mouse();
                            } else {
                                s.unlock_mouse();
                            }
                            tx.instant();
                            return true;
                        }
                        PhysicalKeyCode::KeyI => {
                            if let Some(p) = s.demo_player.as_mut() {
                                let cur = p.current_time;
                                let out = p.trim_out.max(cur);
                                p.set_trim(cur, out);
                            }
                            tx.instant();
                            return true;
                        }
                        PhysicalKeyCode::KeyO => {
                            if let Some(p) = s.demo_player.as_mut() {
                                let cur = p.current_time;
                                let inn = p.trim_in.min(cur);
                                p.set_trim(inn, cur);
                            }
                            tx.instant();
                            return true;
                        }
                        _ => {}
                    }
                }
                if let Some(name) = physical_key_name(key) {
                    if pressed {
                        s.keys.insert(name.to_string());
                    } else {
                        s.keys.remove(name);
                    }
                    tx.instant();
                    return true;
                }
                return false;
            }

            if pressed && !repeat {
                match key {
                    PhysicalKeyCode::Digit1 => {
                        let target = if s.profile == AppProfile::World {
                            MapId::Hall
                        } else {
                            MapId::AlleyYard
                        };
                        s.switch_map(target);
                        tx.instant();
                        return true;
                    }
                    PhysicalKeyCode::Digit2 => {
                        let target = if s.profile == AppProfile::World {
                            MapId::Surf
                        } else {
                            MapId::ArenaTest
                        };
                        s.switch_map(target);
                        tx.instant();
                        return true;
                    }
                    PhysicalKeyCode::Digit3 => {
                        let target = if s.profile == AppProfile::World {
                            MapId::SystemsGarden
                        } else {
                            MapId::DevMap
                        };
                        s.switch_map(target);
                        tx.instant();
                        return true;
                    }
                    PhysicalKeyCode::Digit4 if s.profile == AppProfile::World => {
                        s.switch_map(MapId::AlleyYard);
                        tx.instant();
                        return true;
                    }
                    PhysicalKeyCode::Digit5 if s.profile == AppProfile::World => {
                        s.switch_map(MapId::ArenaTest);
                        tx.instant();
                        return true;
                    }
                    PhysicalKeyCode::Digit6 if s.profile == AppProfile::World => {
                        s.switch_map(MapId::DevMap);
                        tx.instant();
                        return true;
                    }
                    PhysicalKeyCode::KeyR => {
                        s.respawn();
                        tx.instant();
                        return true;
                    }
                    PhysicalKeyCode::KeyB => {
                        s.set_surf_mode(!s.surf_mode);
                        tx.instant();
                        return true;
                    }
                    PhysicalKeyCode::KeyN => {
                        s.noclip = !s.noclip;
                        s.sync_cvars_from_state();
                        tx.instant();
                        return true;
                    }
                    PhysicalKeyCode::KeyE => {
                        s.trigger_primary_action();
                        tx.instant();
                        return true;
                    }
                    PhysicalKeyCode::KeyQ => {
                        s.footbag_ctrl.swap_foot();
                        tx.instant();
                        return true;
                    }
                    PhysicalKeyCode::Tab => {
                        s.compare_quad = !s.compare_quad;
                        tx.instant();
                        return true;
                    }
                    _ => {}
                }
            }

            if key == PhysicalKeyCode::KeyF && !repeat {
                s.set_aiming(pressed);
                tx.instant();
                return true;
            }

            if let Some(name) = physical_key_name(key) {
                if pressed {
                    s.keys.insert(name.to_string());
                    tx.wake_after(Duration::from_millis(8));
                } else {
                    s.keys.remove(name);
                }
                tx.instant();
                return true;
            }
            false
        }
    }
}

fn handle_window_key(s: &mut WvAppState, e: &KeyEvent, tx: &mut Tx) -> bool {
    if let Key::Command('q') = e.key {
        s.set_paused(true);
        tx.quit();
        return true;
    }
    let is_backquote = tx.physical_key() == Some(PhysicalKeyCode::Backquote)
        || matches!(&e.key, Key::Text(t) if t == "`" || t == "~");
    if is_backquote && !tx.key_repeat() {
        s.set_console_open(!s.console_open);
        tx.instant();
        return true;
    }
    if e.key == Key::Function(5) && s.profile == AppProfile::World && !s.console_open {
        s.toggle_editor();
        tx.instant();
        return true;
    }
    if e.key == Key::Escape {
        if s.console_open {
            s.set_console_open(false);
        } else if s.editor_active {
            s.toggle_editor();
        } else {
            s.set_paused(!s.paused);
            if !s.paused {
                tx.wake_after(Duration::from_millis(8));
            }
        }
        tx.instant();
        return true;
    }
    if s.console_open {
        return false;
    }
    false
}

fn handle_window_key_up(s: &mut WvAppState, e: &KeyEvent, tx: &mut Tx) -> bool {
    if s.console_open {
        return false;
    }
    if let Some(code) = tx.physical_key()
        && let Some(name) = physical_key_name(code)
        && s.keys.remove(name)
    {
        tx.instant();
        return true;
    }
    let logical_name = match &e.key {
        Key::Text(t) => match t.to_ascii_lowercase().as_str() {
            "w" => Some("w"),
            "a" => Some("a"),
            "s" => Some("s"),
            "d" => Some("d"),
            "c" => Some("c"),
            " " => Some("space"),
            _ => None,
        },
        Key::Left => Some("left"),
        Key::Right => Some("right"),
        Key::Up => Some("up"),
        Key::Down => Some("down"),
        _ => None,
    };
    if let Some(name) = logical_name
        && s.keys.remove(name)
    {
        tx.instant();
        return true;
    }
    false
}

pub fn view(s: &WvAppState, _: &mut Cx<WvAppState>) -> El {
    if s.editor_active {
        let mut ed = el()
            .w_full()
            .h_full()
            .on_window_focus(|s: &mut WvAppState, focused: bool, tx: &mut Tx| {
                if !focused {
                    s.set_paused(true);
                    tx.instant();
                }
            })
            .child(ui::editor::view(s));
        if s.console_open {
            ed = ed.child(ui::console::view(s));
        }
        return ed;
    }

    let surface = if s.compare_quad {
        let pane = |slot: usize| {
            el().grow(1.0)
                .h_full()
                .child(effect(VIEWPORT_MARKS[slot]).w_full().h_full())
        };
        col()
            .w_full()
            .h_full()
            .gap(2.0)
            .fill(rune::Color {
                r: 0.03,
                g: 0.04,
                b: 0.05,
                a: 1.0,
            })
            .child(row().grow(1.0).w_full().gap(2.0).child(pane(0)).child(pane(1)))
            .child(row().grow(1.0).w_full().gap(2.0).child(pane(2)).child(pane(3)))
    } else {
        effect(VIEWPORT_MARKS[0]).w_full().h_full()
    };

    let viewport = el()
        .key("world-viewport")
        .w_full()
        .h_full()
        .on_layout(|s: &mut WvAppState, r| s.viewport_rect = r)
        .focusable(true)
        .no_focus_ring()
        .cursor(
            if !s.paused && !s.console_open && s.mouse_locked {
                Cursor::Hidden
            } else {
                Cursor::Crosshair
            },
        )
        .on_physical_input(handle_physical_input)
        .on_window_focus(|s: &mut WvAppState, focused: bool, tx: &mut Tx| {
            if !focused {
                s.set_paused(true);
                tx.instant();
            }
        })
        .pointer_buttons([PointerButton::Primary, PointerButton::Secondary])
        .on_press_tx(|s: &mut WvAppState, tx: &mut Tx| {
            if s.console_open || s.paused || s.demo_player.is_some() {
                return;
            }
            if !s.mouse_locked {
                s.set_paused(false);
                tx.wake_after(Duration::from_millis(8));
                tx.instant();
            } else if tx.button() == PointerButton::Primary {
                s.trigger_primary_action();
                tx.instant();
            }
        })
        .on_drag(|s: &mut WvAppState, d: &mut Drag, tx: &mut Tx| match d.phase {
            Phase::Down => {
                s.drag_last = [d.dx, d.dy];
                if !s.paused && !s.console_open && s.demo_player.is_none() {
                    if !s.mouse_locked {
                        s.set_paused(false);
                        tx.wake_after(Duration::from_millis(8));
                    } else if tx.button() == PointerButton::Secondary {
                        s.set_aiming(true);
                    }
                }
                tx.instant();
            }
            Phase::Move => {
                if !s.paused && !s.console_open && !s.mouse_locked {
                    let ddx = d.dx - s.drag_last[0];
                    let ddy = d.dy - s.drag_last[1];
                    s.drag_last = [d.dx, d.dy];
                    s.camera.look(ddx, ddy, 0.0045);
                    tx.instant();
                }
            }
            Phase::Up => {
                if tx.button() == PointerButton::Secondary && s.footbag_ctrl.aiming {
                    s.set_aiming(false);
                    tx.instant();
                }
            }
        })
        .child(surface);

    let mut root = el()
        .w_full()
        .h_full()
        .fill(rune::Color {
            r: 0.05,
            g: 0.06,
            b: 0.08,
            a: 1.0,
        })
        .on_key_up(handle_window_key_up)
        .child(viewport);

    if !s.paused {
        root = root.child(ui::hud::view(s));
        if let Some(scrubber) = ui::demo_scrubber::view(s) {
            root = root.child(scrubber);
        }
    } else {
        root = root.child(ui::pause_menu::view(s));
    }

    if s.console_open {
        root = root.child(ui::console::view(s));
    }

    root
}

fn poll(s: &mut WvAppState, now: f64, tx: &mut Tx) -> bool {
    if s.should_quit {
        tx.quit();
        return false;
    }
    let active = s.step(now);
    let demo_playing = s.demo_player.as_ref().is_some_and(|p| !p.paused);
    let running_live = !s.paused
        && !s.console_open
        && !s.editor_active
        && (active || s.mouse_locked || demo_playing || s.net.is_some());
    if running_live {
        if active {
            tx.instant();
        }
        tx.wake_after(Duration::from_millis(8));
    }
    active
}

pub fn run(profile: AppProfile) {
    let launch = LaunchOptions::from_env();

    let spec = AppSpec {
        poll: Some(poll),
        on_key: Some(handle_window_key),
        min_size: Some((800.0, 520.0)),
        scenes: &[
            ("hud", |s: &mut WvAppState| s.apply_scene("hud")),
            ("console", |s: &mut WvAppState| s.apply_scene("console")),
            ("paused", |s: &mut WvAppState| s.apply_scene("paused")),
            ("scrubber", |s: &mut WvAppState| s.apply_scene("scrubber")),
            ("editor", |s: &mut WvAppState| s.apply_scene("editor")),
            ("compare", |s: &mut WvAppState| s.apply_scene("compare")),
            ("juggle", |s: &mut WvAppState| s.apply_scene("juggle")),
        ],
        ..AppSpec::new(
            profile.title(),
            (1280.0, 800.0),
            || WvAppState::new(AppProfile::World, LaunchOptions::default()),
            view,
        )
    };

    let app = App::new(spec).gpu_backend(GpuBackend::Wgpu);
    let handle = app.handle();
    let init_handle = handle.clone();
    let app = app.init(move || {
        let mut st = WvAppState::new(profile, launch);
        st.ui_handle = Some(init_handle);
        st
    });

    app.on_window(move |win| {
        let _ = win.with_raw_handle(|raw| {
            let caps = query_macos_edr_headroom(Some(raw.as_raw()));
            if caps.supported {
                let _ = configure_metal_layer_edr(Some(raw.as_raw()), true);
            }
            let supported = caps.supported;
            let max_headroom = caps.max_headroom;
            handle.update(move |s, _| {
                s.edr_supported = supported;
                s.edr_max_headroom = max_headroom;
                if supported && max_headroom > 1.0 {
                    s.hdr.hdr_headroom = max_headroom;
                    s.sync_cvars_from_state();
                }
            });
        });
    })
    .compositor(WvCompositor::default())
    .run();
}

// Re-export Frame for downstream inspection if needed
pub type AppFrame<'a> = Frame<'a, WvAppState>;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assets::load_map_level;
    use crate::state::{compute_bag_wisp, project_world_to_screen};
    use crate::ui::hud::build_juggle_bezier_points;
    use rune::Mods;
    use wv_core::{Mat4, Vec3};
    use wv_render::bsp::{ColorMode, RenderResolution, SkyMode, TexelFilter};

    #[test]
    fn world_profile_defaults_match_baked_90s_sauce_preset() {
        let state = WvAppState::new(AppProfile::World, LaunchOptions::default());
        assert_eq!(state.level.map_id, MapId::Hall);
        assert_eq!(state.sauce.texel_filter, TexelFilter::Nearest);
        assert_eq!(state.sauce.resolution, RenderResolution::Native);
        assert_eq!(state.sauce.color_mode, ColorMode::QuakeBandsBayer);
        assert!(state.sauce.dark_floor);
        assert_eq!(state.sauce.sky_mode, SkyMode::TremorNight);
        assert!(state.sauce.overbright_glow);
        assert!(state.sauce.liquid_swell);

        let json = state.sauce.to_preset_json();
        assert!(json.contains("\"texel_filter\": \"nearest\""));
        assert!(json.contains("\"color_mode\": \"quake_bands_bayer\""));
        assert!(json.contains("\"sky_mode\": \"tremor_night\""));
    }

    #[test]
    fn footbag_profile_defaults_match_stylized_alley_yard_and_spawns_bag() {
        let state = WvAppState::new(AppProfile::Footbag, LaunchOptions::default());
        assert_eq!(state.level.map_id, MapId::AlleyYard);
        assert_eq!(state.sauce.sky_mode, SkyMode::FootbagStylized);
        assert_eq!(state.sauce.texel_filter, TexelFilter::Linear);
        assert!(!state.sauce.dark_floor);
        assert!(state.hdr.bloom_enabled);
        let bag_count = state
            .level
            .ecs
            .world
            .query::<&wv_core::ecs::FootbagBall>()
            .iter()
            .count();
        assert!(bag_count >= 1, "footbag profile should spawn a FootbagBall");
    }

    #[test]
    fn all_embedded_bsp_and_map_levels_load_cleanly() {
        for &map_id in MapId::WORLD_MAPS {
            let loaded = load_map_level(map_id).expect("map should load");
            assert!(
                !loaded.render.vertices.is_empty(),
                "map {:?} should have vertices",
                map_id
            );
            assert!(
                !loaded.render.indices.is_empty(),
                "map {:?} should have indices",
                map_id
            );
        }
    }

    #[test]
    fn console_commands_and_cvars_mutate_engine_state() {
        let mut state = WvAppState::new(AppProfile::World, LaunchOptions::default());
        state.execute_console_line("sv_cheats 1; noclip 1; r_sauce_res 640x360; r_bloom 0; r_hdr_headroom 3.5");
        assert!(state.noclip);
        assert_eq!(state.sauce.resolution, RenderResolution::Retro640x360);
        assert!(!state.hdr.bloom_enabled);
        assert!((state.hdr.hdr_headroom - 3.5).abs() < 1e-3);

        state.execute_console_line("map alley_yard");
        assert_eq!(state.level.map_id, MapId::AlleyYard);

        let before_bags = state
            .level
            .ecs
            .world
            .query::<&wv_core::ecs::FootbagBall>()
            .iter()
            .count();
        state.execute_console_line("spawn footbag");
        let after_bags = state
            .level
            .ecs
            .world
            .query::<&wv_core::ecs::FootbagBall>()
            .iter()
            .count();
        assert_eq!(after_bags, before_bags + 1);

        state.execute_console_line("record test_rec");
        assert!(state.demo_recorder.is_recording());
        state.step(0.1);
        state.step(0.2);
        state.execute_console_line("stop");
        assert!(!state.demo_recorder.is_recording());
        assert!(state.saved_demos.contains_key("test_rec"));

        state.execute_console_line("playdemo test_rec");
        assert!(state.demo_player.is_some());
    }

    #[test]
    fn input_routing_isolates_console_from_gameplay_and_toggles_f5_editor() {
        let mut state = WvAppState::new(AppProfile::World, LaunchOptions::default());
        let mut tx = Tx::default();

        // Toggle console open via Backquote
        let took = handle_physical_input(
            &mut state,
            &PhysicalInput::Key {
                key: PhysicalKeyCode::Backquote,
                mods: Mods::default(),
                pressed: true,
                repeat: false,
            },
            &mut tx,
        );
        assert!(took);
        assert!(state.console_open);
        assert!(state.console_input.focused);

        // Movement key W should NOT be consumed by physical input while console is open
        let took_w = handle_physical_input(
            &mut state,
            &PhysicalInput::Key {
                key: PhysicalKeyCode::KeyW,
                mods: Mods::default(),
                pressed: true,
                repeat: false,
            },
            &mut tx,
        );
        assert!(!took_w);
        assert!(!state.keys.contains("w"));

        // Close console and toggle F5 Worldview Editor
        state.set_console_open(false);
        let took_f5 = handle_physical_input(
            &mut state,
            &PhysicalInput::Key {
                key: PhysicalKeyCode::F5,
                mods: Mods::default(),
                pressed: true,
                repeat: false,
            },
            &mut tx,
        );
        assert!(took_f5);
        assert!(state.editor_active);
    }

    #[test]
    fn hud_projection_bag_wisp_and_bezier_tether_are_accurate() {
        let eye = Vec3::new(0.0, 0.0, 28.0);
        let target = Vec3::new(100.0, 0.0, 28.0);
        let view = Mat4::look_at_rh(eye, target, Vec3::UP);
        let proj = Mat4::perspective_rh(78.0f32.to_radians(), 1280.0 / 800.0, 2.0, 12000.0);
        let vp = proj * view;

        let center = project_world_to_screen(target, vp, 1280.0, 800.0)
            .expect("point in front should project");
        assert!((center[0] - 640.0).abs() < 1.0);
        assert!((center[1] - 400.0).abs() < 1.0);

        let behind = project_world_to_screen(Vec3::new(-100.0, 0.0, 28.0), vp, 1280.0, 800.0);
        assert!(behind.is_none());

        // Bag to the right of camera forward (+X forward, -Y right in Z-up)
        let wisp = compute_bag_wisp(
            eye,
            Vec3::new(1.0, 0.0, 0.0),
            Vec3::new(0.0, -1.0, 0.0),
            Vec3::new(10.0, -40.0, 28.0),
        );
        assert!(wisp.is_some());

        let pts = build_juggle_bezier_points([700.0, 440.0], [680.0, 430.0], [650.0, 410.0], [640.0, 390.0], 12);
        assert_eq!(pts.len(), 13);
        assert_eq!(pts[0], [700.0, 440.0]);
        assert_eq!(pts[12], [640.0, 390.0]);
    }

    #[test]
    fn scene_presets_and_demo_scrubber_controls_work() {
        let mut state = WvAppState::new(AppProfile::Footbag, LaunchOptions::default());
        state.apply_scene("scrubber");
        assert!(state.demo_player.is_some());
        assert_eq!(state.demo_spline.keyframes.len(), 3);
        let p = state.demo_player.as_mut().unwrap();
        p.seek_time(6.0);
        assert!((p.current_time - 6.0).abs() < 1e-4);

        state.apply_scene("juggle");
        assert!(state.footbag_ctrl.holding_bag_net_id.is_some());
        assert_eq!(state.held_bag_combo(), 7);
        assert!(!state.footbag_ctrl.aiming);
    }

    #[test]
    fn physical_focus_lost_does_not_pause_when_console_open_and_clears_keys() {
        let mut state = WvAppState::new(AppProfile::World, LaunchOptions::default());
        let mut tx = Tx::default();
        state.keys.insert("w".into());
        state.set_console_open(true);
        assert!(!state.paused);

        let consumed = handle_physical_input(&mut state, &PhysicalInput::FocusLost, &mut tx);
        assert!(!consumed);
        assert!(
            !state.paused,
            "internal focus shift to console-input must not open pause menu"
        );
        assert!(state.keys.is_empty(), "FocusLost must clear held movement keys");
    }

    #[test]
    fn record_stopdemo_and_playdemo_preserve_custom_clip_name() {
        let mut state = WvAppState::new(AppProfile::World, LaunchOptions::default());
        state.execute_console_line("record custom_clip");
        assert!(state.demo_recorder.is_recording());
        state.step(0.1);
        state.step(0.2);
        state.execute_console_line("stopdemo");
        assert!(!state.demo_recorder.is_recording());
        assert!(state.saved_demos.contains_key("custom_clip"));
        assert!(!state.saved_demos.contains_key("demo_1"));

        state.execute_console_line("playdemo custom_clip");
        assert!(state.demo_player.is_some());
    }

    #[test]
    fn exec_cfg_loads_valid_script_and_rejects_missing_or_traversal_paths() {
        struct CleanDir(std::path::PathBuf);
        impl Drop for CleanDir {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }

        let dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../target/wv_app_exec_test");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create test cfg dir");
        let _guard = CleanDir(dir.clone());

        std::fs::write(
            dir.join("test_autoexec.cfg"),
            "sv_cheats 1\nsv_airaccelerate 77\nsky_time 0.75\nsky_clouds 0.25\n",
        )
        .expect("write cfg");

        let mut state = WvAppState::new(AppProfile::World, LaunchOptions::default());
        state.cfg_base_dir = Some(dir.clone());
        state.execute_console_line("exec test_autoexec.cfg");
        assert_eq!(state.console.get_f32("sv_airaccelerate"), Some(77.0));
        assert_eq!(state.sky_time_override, Some(0.75));
        assert_eq!(state.sky_clouds_override, Some(0.25));

        let lines_before = state.console.lines().len();
        state.execute_console_line("exec ../escape.cfg");
        assert!(
            state
                .console
                .lines()
                .iter()
                .skip(lines_before)
                .any(|l| l.is_error && l.channel == "cfg"),
            "path traversal must log a cfg error"
        );

        let lines_before = state.console.lines().len();
        state.execute_console_line("exec missing_file.cfg");
        assert!(
            state
                .console
                .lines()
                .iter()
                .skip(lines_before)
                .any(|l| l.is_error && l.channel == "cfg"),
            "missing cfg must log a cfg error"
        );
    }

    #[test]
    fn nan_and_inf_safety_for_bag_wisp_and_editor_height() {
        let eye = Vec3::new(0.0, 0.0, 28.0);
        let fwd = Vec3::new(1.0, 0.0, 0.0);
        let right = Vec3::new(0.0, -1.0, 0.0);

        assert!(
            compute_bag_wisp(eye, fwd, right, Vec3::new(f32::INFINITY, 0.0, 28.0)).is_none(),
            "infinite bag position must return None"
        );
        assert!(
            compute_bag_wisp(eye, fwd, right, Vec3::new(f32::NAN, 0.0, 28.0)).is_none(),
            "NaN bag position must return None"
        );

        let mut ed = crate::state::WorldviewEditorState::default();
        let prev_height = ed.selected_building().expect("selected building").height;
        let prev_rev = ed.scene_rev;
        ed.adjust_selected_height(f32::NAN);
        assert_eq!(
            ed.selected_building().expect("selected building").height,
            prev_height
        );
        assert_eq!(ed.scene_rev, prev_rev);
    }

    #[test]
    fn custom_sv_airaccelerate_preserved_across_noclip_toggle() {
        let mut state = WvAppState::new(AppProfile::World, LaunchOptions::default());
        state.execute_console_line("sv_cheats 1; sv_airaccelerate 50");
        assert_eq!(state.console.get_f32("sv_airaccelerate"), Some(50.0));

        let mut tx = Tx::default();
        handle_physical_input(
            &mut state,
            &PhysicalInput::Key {
                key: PhysicalKeyCode::KeyN,
                mods: Mods::default(),
                pressed: true,
                repeat: false,
            },
            &mut tx,
        );
        assert!(state.noclip);
        assert_eq!(state.console.get_f32("sv_airaccelerate"), Some(50.0));
    }

    #[test]
    fn wired_cvars_and_profile_guards_and_unknown_map_log() {
        let mut state = WvAppState::new(
            AppProfile::Footbag,
            LaunchOptions {
                map: Some("nonexistent_map".into()),
                ..Default::default()
            },
        );
        assert_eq!(state.level.map_id, MapId::AlleyYard);
        assert!(
            state
                .console
                .lines()
                .iter()
                .any(|l| l.is_error && l.text.contains("nonexistent_map"))
        );

        state.apply_scene("editor");
        assert!(
            !state.editor_active,
            "editor scene must remain disabled on Footbag profile"
        );

        state.execute_console_line("sv_cheats 1; sv_jump 600; sv_timescale 2.0");
        let cfg = state.movement_config();
        let jump_vel = (2.0 * 800.0 * cfg.jump_height).sqrt();
        assert!((jump_vel - 600.0).abs() < 0.5);
    }
}
