//! Native World desktop binary: full-bleed Rune + `GpuBackend::Wgpu` + GoldSrc BSP30
//! + `schmovement` + macOS raw mouse lock + Escape pause menu with live 90s rendering sauce toggles.

use rune::compose::{Compositor, DeviceKey, Frame};
use rune::render::{EffectSite, KIND_EFFECT};
use rune::{
    App, AppSpec, Color, Cursor, Cx, Drag, El, GpuBackend, Key, KeyEvent, Phase, PhysicalInput,
    PhysicalKeyCode, PointerButton, TextStyle, Tx, col, effect, el, row, text,
};
use std::collections::HashSet;
use std::time::Duration;
use wv_core::Vec3;
use wv_core::bsp30::Bsp30World;
use wv_core::ecs::EcsWorld;
use wv_core::schmovement::{
    GoldSrcMovementConfig, GoldSrcMovementInput, GoldSrcMovementState, step_goldsrc_player,
};
use wv_core::valve_map::populate_ecs_from_bsp;
use wv_render::bsp::{
    BspRenderer, ColorMode, FirstPersonCamera, RenderResolution, RenderSauce, SkyMode, TexelFilter,
};
use wv_render::entities::{EntityRenderer, RenderSceneSnapshot};
use wv_render::hdr::{HDR_FORMAT, HdrConfig, HdrTarget, HdrTonemapper, TonemapMode};
use wv_render::macos_edr::{configure_metal_layer_edr, query_macos_edr_headroom};

const VIEWPORT_MARKS: [u32; 4] = [1, 2, 3, 4];
/// GoldSrc standing eye offset above the 72-unit Hull 1 center (64 - 36 = 28 units).
const EYE_HEIGHT_OFFSET: f32 = 28.0;

const HALL_BSP: &[u8] = include_bytes!("../../world/content/hall.bsp");
const SURF_BSP: &[u8] = include_bytes!("../../world/content/surf.bsp");
const GARDEN_BSP: &[u8] = include_bytes!("../../world/content/systems-garden.bsp");

#[cfg(target_os = "macos")]
mod mac_mouse {
    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGAssociateMouseAndMouseCursorPosition(connected: i32) -> i32;
        fn CGGetLastMouseDelta(delta_x: *mut i32, delta_y: *mut i32);
    }

    pub fn set_locked(locked: bool) {
        unsafe {
            let _ = CGAssociateMouseAndMouseCursorPosition(if locked { 0 } else { 1 });
            // Drain any stale delta right on lock/unlock transition
            let mut dx = 0i32;
            let mut dy = 0i32;
            CGGetLastMouseDelta(&mut dx, &mut dy);
        }
    }

    pub fn drain_delta() -> (f32, f32) {
        let mut dx = 0i32;
        let mut dy = 0i32;
        unsafe {
            CGGetLastMouseDelta(&mut dx, &mut dy);
        }
        (dx as f32, dy as f32)
    }
}

#[cfg(not(target_os = "macos"))]
mod mac_mouse {
    pub fn set_locked(_locked: bool) {}
    pub fn drain_delta() -> (f32, f32) {
        (0.0, 0.0)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RoomId {
    Hall,
    Surf,
    Garden,
}

impl RoomId {
    fn label(self) -> &'static str {
        match self {
            RoomId::Hall => "Pool Hall",
            RoomId::Surf => "Surf Arena",
            RoomId::Garden => "Systems Garden",
        }
    }

    fn bytes(self) -> &'static [u8] {
        match self {
            RoomId::Hall => HALL_BSP,
            RoomId::Surf => SURF_BSP,
            RoomId::Garden => GARDEN_BSP,
        }
    }
}

struct State {
    room: RoomId,
    world: Bsp30World,
    ecs: EcsWorld,
    world_rev: u64,
    player: GoldSrcMovementState,
    camera: FirstPersonCamera,
    surf_mode: bool,
    noclip: bool,
    paused: bool,
    mouse_locked: bool,
    compare_quad: bool,
    sauce: RenderSauce,
    hdr: HdrConfig,
    copied_flash: bool,
    viewport_rect: [f32; 4],
    keys: HashSet<String>,
    last_time: Option<f64>,
    time_secs: f32,
    drag_last: [f32; 2],
    peak_speed: f32,
}

fn compare_presets(current: RenderSauce) -> [(&'static str, RenderSauce); 4] {
    [
        (
            "Clean Modern · Linear 24-bit",
            RenderSauce {
                texel_filter: TexelFilter::Linear,
                resolution: RenderResolution::Native,
                color_mode: ColorMode::TrueColor,
                dark_floor: false,
                sky_mode: SkyMode::DuskGradient,
                overbright_glow: false,
                liquid_swell: false,
            },
        ),
        ("Your Sauce · Live", current),
        (
            "90s Software · 640×360 Quake",
            RenderSauce {
                texel_filter: TexelFilter::Nearest,
                resolution: RenderResolution::Retro640x360,
                color_mode: ColorMode::QuakeBandsBayer,
                dark_floor: true,
                sky_mode: SkyMode::TremorNight,
                overbright_glow: true,
                liquid_swell: true,
            },
        ),
        (
            "DOS 1996 · 320×200 RGB565",
            RenderSauce {
                texel_filter: TexelFilter::Nearest,
                resolution: RenderResolution::Retro320x200,
                color_mode: ColorMode::Rgb565Bayer,
                dark_floor: true,
                sky_mode: SkyMode::TremorNight,
                overbright_glow: true,
                liquid_swell: true,
            },
        ),
    ]
}

impl State {
    fn new() -> Self {
        Self::load_room(RoomId::Hall, RenderSauce::default(), HdrConfig::default(), false)
    }

    fn load_room(room: RoomId, sauce: RenderSauce, hdr: HdrConfig, paused: bool) -> Self {
        let world = Bsp30World::parse(room.bytes()).expect("embedded BSP30 map should parse");
        let mut ecs = EcsWorld::new_with_scale(60.0);
        populate_ecs_from_bsp(&world, &mut ecs, 60.0);
        let spawn = world.render.spawn_origin;
        let yaw = world.render.spawn_yaw;
        let mut camera = FirstPersonCamera::new(
            Vec3::new(spawn.x, spawn.y, spawn.z + EYE_HEIGHT_OFFSET),
            yaw,
        );
        camera.pitch = -0.04;
        Self {
            room,
            world,
            ecs,
            world_rev: 1,
            player: GoldSrcMovementState::new(spawn),
            camera,
            surf_mode: true,
            noclip: false,
            paused,
            mouse_locked: false,
            compare_quad: false,
            sauce,
            hdr,
            copied_flash: false,
            viewport_rect: [0.0, 0.0, 1280.0, 800.0],
            keys: HashSet::new(),
            last_time: None,
            time_secs: 0.0,
            drag_last: [0.0, 0.0],
            peak_speed: 0.0,
        }
    }

    fn set_paused(&mut self, paused: bool) {
        self.paused = paused;
        self.copied_flash = false;
        if paused {
            self.keys.clear();
            if self.mouse_locked {
                mac_mouse::set_locked(false);
                self.mouse_locked = false;
            }
        } else if !self.mouse_locked {
            mac_mouse::set_locked(true);
            self.mouse_locked = true;
        }
    }

    fn switch_room(&mut self, room: RoomId) {
        if self.room == room {
            return;
        }
        let next_rev = self.world_rev + 1;
        let surf_mode = self.surf_mode;
        let sauce = self.sauce;
        let hdr = self.hdr;
        let paused = self.paused;
        let locked = self.mouse_locked;
        let compare_quad = self.compare_quad;
        let rect = self.viewport_rect;
        *self = Self::load_room(room, sauce, hdr, paused);
        self.world_rev = next_rev;
        self.surf_mode = surf_mode;
        self.mouse_locked = locked;
        self.compare_quad = compare_quad;
        self.viewport_rect = rect;
    }

    fn respawn(&mut self) {
        let spawn = self.world.render.spawn_origin;
        let yaw = self.world.render.spawn_yaw;
        self.player = GoldSrcMovementState::new(spawn);
        self.camera.eye = Vec3::new(spawn.x, spawn.y, spawn.z + EYE_HEIGHT_OFFSET);
        self.camera.yaw = yaw;
        self.camera.pitch = -0.04;
        self.peak_speed = 0.0;
    }

    fn step(&mut self, now_secs: f64) -> bool {
        let dt = match self.last_time {
            Some(prev) => ((now_secs - prev) as f32).clamp(0.0, 0.05),
            None => 0.0,
        };
        self.last_time = Some(now_secs);
        self.time_secs = now_secs as f32;

        if self.paused || dt <= 0.0 {
            return false;
        }

        // Raw macOS mouse delta when cursor-locked (true 360° FPS air-strafing)
        if self.mouse_locked {
            let (dx, dy) = mac_mouse::drain_delta();
            if dx != 0.0 || dy != 0.0 {
                self.camera.look(dx, dy, 0.0028);
            }
        }

        // Keyboard look support (arrow keys)
        let look_speed = 2.1 * dt;
        if self.keys.contains("left") {
            self.camera.yaw += look_speed;
        }
        if self.keys.contains("right") {
            self.camera.yaw -= look_speed;
        }
        if self.keys.contains("up") {
            self.camera.pitch = (self.camera.pitch + look_speed * 0.8).clamp(-1.52, 1.52);
        }
        if self.keys.contains("down") {
            self.camera.pitch = (self.camera.pitch - look_speed * 0.8).clamp(-1.52, 1.52);
        }

        let forward =
            (i32::from(self.keys.contains("w")) - i32::from(self.keys.contains("s"))) as f32;
        let side = (i32::from(self.keys.contains("d")) - i32::from(self.keys.contains("a"))) as f32;
        let jump = self.keys.contains("space");

        if self.noclip {
            let speed = 520.0 * dt;
            let fwd = self.camera.forward();
            let right = self.camera.right();
            let up = if jump { 1.0 } else { 0.0 }
                - if self.keys.contains("c") { 1.0 } else { 0.0 };
            self.player.origin = self.player.origin
                + fwd.scale(forward * speed)
                + right.scale(side * speed)
                + Vec3::UP.scale(up * speed);
            self.player.velocity = Vec3::ZERO;
            self.camera.eye = Vec3::new(
                self.player.origin.x,
                self.player.origin.y,
                self.player.origin.z + EYE_HEIGHT_OFFSET,
            );
            return true;
        }

        let cfg = if self.surf_mode {
            GoldSrcMovementConfig::surf()
        } else {
            GoldSrcMovementConfig::default()
        };
        let input = GoldSrcMovementInput {
            forward,
            side,
            yaw: self.camera.yaw,
            jump,
            speed_scale: 1.0,
        };
        self.player = step_goldsrc_player(
            |a, b| self.world.collision.trace_hull(a, b),
            self.player,
            input,
            dt,
            &cfg,
        );
        self.camera.eye = Vec3::new(
            self.player.origin.x,
            self.player.origin.y,
            self.player.origin.z + EYE_HEIGHT_OFFSET,
        );
        self.peak_speed = self.peak_speed.max(self.player.horizontal_speed());
        true
    }
}

impl Drop for State {
    fn drop(&mut self) {
        if self.mouse_locked {
            mac_mouse::set_locked(false);
        }
    }
}

struct GpuState {
    device_key: DeviceKey,
    renderer: BspRenderer,
    entity_renderer: EntityRenderer,
    tonemapper: HdrTonemapper,
    hdr_targets: [HdrTarget; 4],
    uploaded_rev: u64,
}

impl GpuState {
    fn new(device: &wgpu::Device, queue: &wgpu::Queue, device_key: DeviceKey) -> Self {
        let renderer = BspRenderer::new(device, HDR_FORMAT);
        let entity_renderer = EntityRenderer::new(device, HDR_FORMAT);
        let tonemapper = HdrTonemapper::new(device);
        let hdr_targets = std::array::from_fn(|_| HdrTarget::new(device, queue, (64, 64)));
        Self {
            device_key,
            renderer,
            entity_renderer,
            tonemapper,
            hdr_targets,
            uploaded_rev: 0,
        }
    }
}

#[derive(Default)]
struct WorldNativeCompositor {
    gpu: Option<GpuState>,
}

impl Compositor<State> for WorldNativeCompositor {
    fn render(&mut self, f: &mut Frame<'_, State>) {
        let mut slot_rects: [Option<[f32; 4]>; 4] = [None; 4];
        for (idx, inst) in f.rt.instances.iter().enumerate() {
            if inst.params[1] == KIND_EFFECT
                && let Some(mark) = f.rt.marks.get(idx).copied()
                && let Some(slot) = VIEWPORT_MARKS.iter().position(|&m| m == mark)
            {
                slot_rects[slot] = Some(inst.rect);
            }
        }

        let device_key = f.device_key();
        let needs_init = self.gpu.as_ref().is_none_or(|g| g.device_key != device_key);
        if needs_init {
            self.gpu = Some(GpuState::new(f.device, f.queue, device_key));
        }

        let gpu = self.gpu.as_mut().expect("gpu initialized");
        if gpu.uploaded_rev != f.rt.state.world_rev {
            gpu.renderer
                .upload_bsp(f.device, f.queue, &f.rt.state.world.render);
            let snap = RenderSceneSnapshot::from_ecs(&f.rt.state.ecs);
            let ent_mesh = snap.build_mesh(f.rt.state.camera.eye);
            gpu.entity_renderer.upload_mesh(f.device, &ent_mesh);
            gpu.uploaded_rev = f.rt.state.world_rev;
        }

        let compare_quad = f.rt.state.compare_quad;
        let presets = compare_presets(f.rt.state.sauce);
        let active_slots = if compare_quad { 4 } else { 1 };
        let fallback_size = (f.size.0.max(1), f.size.1.max(1));
        let hdr_cfg = f.rt.state.hdr;

        gpu.tonemapper
            .prepare_pipeline(f.device, f.format, true);

        for slot in 0..active_slots {
            let sauce = if compare_quad {
                presets[slot].1
            } else {
                f.rt.state.sauce
            };
            let native_size = slot_rects[slot]
                .map(|r| (r[2].round().max(1.0) as u32, r[3].round().max(1.0) as u32))
                .unwrap_or(fallback_size);
            let target_size = sauce.resolution.target_size(native_size);
            let use_nearest = sauce.resolution != RenderResolution::Native;
            let slot_hdr = if compare_quad && slot == 0 {
                HdrConfig {
                    tonemap: TonemapMode::Aces,
                    bloom_enabled: false,
                    ..hdr_cfg
                }
            } else {
                hdr_cfg
            };

            let target = &mut gpu.hdr_targets[slot];
            target.resize(f.device, target_size);
            gpu.renderer.render_into_slot_with_depth(
                slot,
                f.queue,
                f.encoder,
                &target.hdr_view,
                &target.depth_view,
                target.size.0,
                target.size.1,
                &f.rt.state.camera,
                &sauce,
                f.rt.state.time_secs,
                true,
            );
            let aspect = target.size.0.max(1) as f32 / target.size.1.max(1) as f32;
            gpu.entity_renderer.render_into_slot(
                slot,
                f.queue,
                f.encoder,
                &target.hdr_view,
                &target.depth_view,
                f.rt.state.camera.view_proj(aspect),
                f.rt.state.camera.eye,
                false,
            );
            target.run_bloom(f.device, f.queue, f.encoder, &slot_hdr);
            gpu.tonemapper.update_target_uniforms(
                f.device,
                f.queue,
                target,
                &slot_hdr,
                f.format,
                f.srgb_blend(),
                use_nearest,
            );
        }

        let clear = f.rt.clear_color();
        f.ui.prepare(
            f.device,
            f.queue,
            &mut f.rt.text.atlas,
            &f.rt.instances,
            f.size,
        );
        let tonemapper = &gpu.tonemapper;
        let hdr_targets = &gpu.hdr_targets;
        f.ui.draw_with(
            f.encoder,
            f.target,
            clear,
            &mut |pass, site: &EffectSite<'_>| {
                let Some(slot) = VIEWPORT_MARKS.iter().position(|&m| m == site.mark) else {
                    return;
                };
                if slot >= active_slots {
                    return;
                }
                let r = site.instance.rect;
                let local_rect = [r[0] - site.origin[0], r[1] - site.origin[1], r[2], r[3]];
                tonemapper.draw_into_pass(
                    pass,
                    &hdr_targets[slot],
                    site.format,
                    true,
                    hdr_cfg.bloom_enabled && !(compare_quad && slot == 0),
                    local_rect,
                    site.size,
                );
            },
        );
    }
}

fn rgba(r: f32, g: f32, b: f32, a: f32) -> Color {
    Color { r, g, b, a }
}

fn rgb(r: f32, g: f32, b: f32) -> Color {
    Color { r, g, b, a: 1.0 }
}

fn pill(label: &str, active: bool, on_press: impl Fn(&mut State) + 'static) -> El {
    let bg = if active {
        rgb(0.24, 0.50, 0.86)
    } else {
        rgb(0.16, 0.18, 0.22)
    };
    el().px(10.0)
        .py(5.0)
        .radius(5.0)
        .fill(bg)
        .cursor(Cursor::Pointer)
        .preserve_focus_on_press(true)
        .on_press(on_press)
        .child(
            text(label)
                .font(TextStyle::new(12.0, 500.0))
                .color(Color::WHITE),
        )
}

fn section_label(label: &str) -> El {
    text(label)
        .font(TextStyle::new(11.0, 600.0))
        .color(rgb(0.55, 0.60, 0.70))
}

fn physical_key_name(key: PhysicalKeyCode) -> Option<&'static str> {
    match key {
        PhysicalKeyCode::KeyW => Some("w"),
        PhysicalKeyCode::KeyA => Some("a"),
        PhysicalKeyCode::KeyS => Some("s"),
        PhysicalKeyCode::KeyD => Some("d"),
        PhysicalKeyCode::KeyC => Some("c"),
        PhysicalKeyCode::Space => Some("space"),
        PhysicalKeyCode::ArrowLeft => Some("left"),
        PhysicalKeyCode::ArrowRight => Some("right"),
        PhysicalKeyCode::ArrowUp => Some("up"),
        PhysicalKeyCode::ArrowDown => Some("down"),
        _ => None,
    }
}

fn handle_physical_input(s: &mut State, ev: &PhysicalInput, tx: &mut Tx) -> bool {
    match *ev {
        PhysicalInput::FocusLost => {
            s.set_paused(true);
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
            if pressed && !repeat && key == PhysicalKeyCode::Escape {
                s.set_paused(!s.paused);
                if !s.paused {
                    tx.wake_after(Duration::from_millis(8));
                }
                tx.instant();
                return true;
            }
            if s.paused {
                return false;
            }
            if pressed && !repeat {
                match key {
                    PhysicalKeyCode::Digit1 => {
                        s.switch_room(RoomId::Hall);
                        tx.instant();
                        return true;
                    }
                    PhysicalKeyCode::Digit2 => {
                        s.switch_room(RoomId::Surf);
                        tx.instant();
                        return true;
                    }
                    PhysicalKeyCode::Digit3 => {
                        s.switch_room(RoomId::Garden);
                        tx.instant();
                        return true;
                    }
                    PhysicalKeyCode::KeyR => {
                        s.respawn();
                        tx.instant();
                        return true;
                    }
                    PhysicalKeyCode::KeyB => {
                        s.surf_mode = !s.surf_mode;
                        tx.instant();
                        return true;
                    }
                    PhysicalKeyCode::KeyN => {
                        s.noclip = !s.noclip;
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

fn handle_window_key(s: &mut State, e: &KeyEvent, tx: &mut Tx) -> bool {
    if let Key::Command('q') = e.key {
        s.set_paused(true);
        tx.quit();
        return true;
    }
    if e.key == Key::Escape {
        s.set_paused(!s.paused);
        if !s.paused {
            tx.wake_after(Duration::from_millis(8));
        }
        tx.instant();
        return true;
    }
    if let Some(code) = tx.physical_key() {
        return handle_physical_input(
            s,
            &PhysicalInput::Key {
                key: code,
                mods: e.mods,
                pressed: true,
                repeat: tx.key_repeat(),
            },
            tx,
        );
    }
    false
}

fn pause_menu(s: &State) -> El {
    let menu_w = 430.0;
    let left = ((s.viewport_rect[2] - menu_w) * 0.5).max(16.0);
    let top = ((s.viewport_rect[3] - 490.0) * 0.5).max(16.0);

    let copy_label = if s.copied_flash {
        "Copied preset!"
    } else {
        "Copy Preset JSON"
    };

    col()
        .absolute(left, top)
        .w(menu_w)
        .padding(18.0)
        .gap(12.0)
        .radius(10.0)
        .fill(rgba(0.07, 0.08, 0.11, 0.92))
        .child(
            row()
                .w_full()
                .gap(8.0)
                .child(
                    text(format!("PAUSED · {}", s.room.label()))
                        .font(TextStyle::new(15.0, 700.0))
                        .color(Color::WHITE),
                )
                .child(
                    el().grow(1.0),
                )
                .child(
                    el().px(12.0)
                        .py(6.0)
                        .radius(6.0)
                        .fill(rgb(0.22, 0.54, 0.90))
                        .cursor(Cursor::Pointer)
                        .preserve_focus_on_press(true)
                        .on_press_tx(|s: &mut State, tx: &mut Tx| {
                            s.set_paused(false);
                            tx.wake_after(Duration::from_millis(8));
                            tx.instant();
                        })
                        .child(
                            text("Resume (Esc)")
                                .font(TextStyle::new(12.0, 600.0))
                                .color(Color::WHITE),
                        ),
                ),
        )
        .child(section_label("ROOM"))
        .child(
            row()
                .gap(6.0)
                .child(pill("1 Pool Hall", s.room == RoomId::Hall, |s| {
                    s.switch_room(RoomId::Hall)
                }))
                .child(pill("2 Surf Arena", s.room == RoomId::Surf, |s| {
                    s.switch_room(RoomId::Surf)
                }))
                .child(pill("3 Systems Garden", s.room == RoomId::Garden, |s| {
                    s.switch_room(RoomId::Garden)
                })),
        )
        .child(section_label("MOVEMENT"))
        .child(
            row()
                .gap(6.0)
                .child(pill("Surf Bhop", s.surf_mode, |s| {
                    s.surf_mode = true
                }))
                .child(pill("Stock", !s.surf_mode, |s| {
                    s.surf_mode = false
                }))
                .child(pill("Noclip", s.noclip, |s| {
                    s.noclip = !s.noclip
                }))
                .child(pill("Respawn", false, |s| s.respawn())),
        )
        .child(section_label("VIEW"))
        .child(
            row()
                .gap(6.0)
                .child(pill("Single", !s.compare_quad, |s| {
                    s.compare_quad = false
                }))
                .child(pill("4-Way Compare (Tab)", s.compare_quad, |s| {
                    s.compare_quad = true
                })),
        )
        .child(section_label("90s RENDER SAUCE"))
        .child(
            row()
                .gap(6.0)
                .child(pill(
                    "Nearest Texels",
                    s.sauce.texel_filter == TexelFilter::Nearest,
                    |s| s.sauce.texel_filter = TexelFilter::Nearest,
                ))
                .child(pill(
                    "Linear Texels",
                    s.sauce.texel_filter == TexelFilter::Linear,
                    |s| s.sauce.texel_filter = TexelFilter::Linear,
                )),
        )
        .child(
            row()
                .gap(6.0)
                .child(pill(
                    RenderResolution::Native.label(),
                    s.sauce.resolution == RenderResolution::Native,
                    |s| s.sauce.resolution = RenderResolution::Native,
                ))
                .child(pill(
                    RenderResolution::Retro640x360.label(),
                    s.sauce.resolution == RenderResolution::Retro640x360,
                    |s| s.sauce.resolution = RenderResolution::Retro640x360,
                ))
                .child(pill(
                    RenderResolution::Retro320x200.label(),
                    s.sauce.resolution == RenderResolution::Retro320x200,
                    |s| s.sauce.resolution = RenderResolution::Retro320x200,
                )),
        )
        .child(
            row()
                .gap(6.0)
                .child(pill(
                    ColorMode::TrueColor.label(),
                    s.sauce.color_mode == ColorMode::TrueColor,
                    |s| s.sauce.color_mode = ColorMode::TrueColor,
                ))
                .child(pill(
                    ColorMode::Rgb565Bayer.label(),
                    s.sauce.color_mode == ColorMode::Rgb565Bayer,
                    |s| s.sauce.color_mode = ColorMode::Rgb565Bayer,
                ))
                .child(pill(
                    ColorMode::QuakeBandsBayer.label(),
                    s.sauce.color_mode == ColorMode::QuakeBandsBayer,
                    |s| s.sauce.color_mode = ColorMode::QuakeBandsBayer,
                )),
        )
        .child(
            row()
                .gap(6.0)
                .child(pill("Moody Dark", s.sauce.dark_floor, |s| {
                    s.sauce.dark_floor = !s.sauce.dark_floor
                }))
                .child(pill(
                    s.sauce.sky_mode.label(),
                    s.sauce.sky_mode != SkyMode::DuskGradient,
                    |s| {
                        s.sauce.sky_mode = match s.sauce.sky_mode {
                            SkyMode::TremorNight => SkyMode::DuskGradient,
                            SkyMode::DuskGradient => SkyMode::FootbagStylized,
                            SkyMode::FootbagStylized => SkyMode::TremorNight,
                        }
                    },
                ))
                .child(pill("Overbright", s.sauce.overbright_glow, |s| {
                    s.sauce.overbright_glow = !s.sauce.overbright_glow
                }))
                .child(pill("Liquid", s.sauce.liquid_swell, |s| {
                    s.sauce.liquid_swell = !s.sauce.liquid_swell
                })),
        )
        .child(
            row()
                .w_full()
                .gap(8.0)
                .child(
                    el().px(12.0)
                        .py(6.0)
                        .radius(6.0)
                        .fill(if s.copied_flash {
                            rgb(0.18, 0.62, 0.36)
                        } else {
                            rgb(0.18, 0.21, 0.27)
                        })
                        .cursor(Cursor::Pointer)
                        .preserve_focus_on_press(true)
                        .on_press_tx(|s: &mut State, tx: &mut Tx| {
                            tx.copy(s.sauce.to_preset_json());
                            s.copied_flash = true;
                            tx.instant();
                        })
                        .child(
                            text(copy_label)
                                .font(TextStyle::new(12.0, 600.0))
                                .color(Color::WHITE),
                        ),
                )
                .child(el().grow(1.0))
                .child(
                    text("WASD · Space · Tab · Esc")
                        .font(TextStyle::new(11.0, 400.0))
                        .color(rgb(0.50, 0.56, 0.66)),
                ),
        )
}

fn view(s: &State, _: &mut Cx<State>) -> El {
    let presets = compare_presets(s.sauce);
    let surface = if s.compare_quad {
        let pane = |slot: usize| {
            let label = presets[slot].0;
            el().grow(1.0)
                .h_full()
                .child(effect(VIEWPORT_MARKS[slot]).w_full().h_full())
                .child(
                    el().absolute(10.0, 10.0)
                        .px(8.0)
                        .py(4.0)
                        .radius(4.0)
                        .fill(rgba(0.04, 0.05, 0.08, 0.72))
                        .child(
                            text(label)
                                .font(TextStyle::new(11.0, 600.0))
                                .color(if slot == 1 {
                                    rgb(0.45, 0.78, 1.0)
                                } else {
                                    rgba(1.0, 1.0, 1.0, 0.88)
                                }),
                        ),
                )
        };
        col()
            .w_full()
            .h_full()
            .gap(2.0)
            .fill(rgb(0.03, 0.04, 0.06))
            .child(row().grow(1.0).w_full().gap(2.0).child(pane(0)).child(pane(1)))
            .child(row().grow(1.0).w_full().gap(2.0).child(pane(2)).child(pane(3)))
    } else {
        effect(VIEWPORT_MARKS[0]).w_full().h_full()
    };

    let viewport = el()
        .key("world-viewport")
        .w_full()
        .h_full()
        .on_layout(|s: &mut State, r| s.viewport_rect = r)
        .focusable(true)
        .focus_selected(true)
        .no_focus_ring()
        .cursor(if !s.paused && s.mouse_locked {
            Cursor::Hidden
        } else {
            Cursor::Crosshair
        })
        .on_physical_input(handle_physical_input)
        .on_window_focus(|s: &mut State, focused: bool, tx: &mut Tx| {
            if !focused {
                s.set_paused(true);
                tx.instant();
            }
        })
        .on_press_tx(|s: &mut State, tx: &mut Tx| {
            if s.paused || !s.mouse_locked {
                s.set_paused(false);
                tx.wake_after(Duration::from_millis(8));
                tx.instant();
            }
        })
        .pointer_buttons([PointerButton::Primary, PointerButton::Secondary])
        .on_drag(|s: &mut State, d: &mut Drag, tx: &mut Tx| match d.phase {
            Phase::Down => {
                s.drag_last = [d.dx, d.dy];
                if !s.paused && !s.mouse_locked {
                    s.set_paused(false);
                    tx.wake_after(Duration::from_millis(8));
                }
                tx.instant();
            }
            Phase::Move => {
                if !s.paused && !s.mouse_locked {
                    let ddx = d.dx - s.drag_last[0];
                    let ddy = d.dy - s.drag_last[1];
                    s.drag_last = [d.dx, d.dy];
                    s.camera.look(ddx, ddy, 0.0045);
                    tx.instant();
                }
            }
            Phase::Up => {}
        })
        .child(surface);

    let mut root = el()
        .w_full()
        .h_full()
        .fill(rgb(0.05, 0.06, 0.09))
        .child(viewport);

    if s.paused {
        root = root.child(pause_menu(s));
    } else {
        if !s.compare_quad {
            let cx = (s.viewport_rect[2] * 0.5 - 2.0).max(0.0);
            let cy = (s.viewport_rect[3] * 0.5 - 2.0).max(0.0);
            let crosshair = el()
                .absolute(cx, cy)
                .size(4.0, 4.0)
                .radius(2.0)
                .fill(rgba(1.0, 1.0, 1.0, 0.85));
            root = root.child(crosshair);
        }

        let speed = s.player.horizontal_speed();
        let speed_color = if speed > 450.0 {
            rgb(0.35, 0.94, 0.64)
        } else if speed > 325.0 {
            rgb(0.98, 0.82, 0.32)
        } else {
            rgba(1.0, 1.0, 1.0, 0.92)
        };
        let speed_left = (s.viewport_rect[2] * 0.5 - 46.0).max(12.0);
        let speed_top = (s.viewport_rect[3] - 42.0).max(12.0);
        let speed_pill = el()
            .absolute(speed_left, speed_top)
            .px(10.0)
            .py(4.0)
            .radius(5.0)
            .fill(rgba(0.04, 0.05, 0.08, 0.55))
            .child(
                text(format!("{speed:4.0} u/s"))
                    .font(TextStyle::new(13.0, 700.0))
                    .color(speed_color),
            );

        root = root.child(speed_pill);

        if !s.mouse_locked {
            let hint_left = (s.viewport_rect[2] * 0.5 - 92.0).max(12.0);
            let hint_top = if s.compare_quad {
                (s.viewport_rect[3] - 74.0).max(12.0)
            } else {
                (s.viewport_rect[3] * 0.5 + 18.0).max(12.0)
            };
            root = root.child(
                el().absolute(hint_left, hint_top)
                    .px(10.0)
                    .py(4.0)
                    .radius(5.0)
                    .fill(rgba(0.04, 0.05, 0.08, 0.65))
                    .cursor(Cursor::Pointer)
                    .preserve_focus_on_press(true)
                    .on_press_tx(|s: &mut State, tx: &mut Tx| {
                        s.set_paused(false);
                        tx.wake_after(Duration::from_millis(8));
                        tx.instant();
                    })
                    .child(
                        text("Click to lock mouse · Esc menu")
                            .font(TextStyle::new(11.0, 500.0))
                            .color(rgba(1.0, 1.0, 1.0, 0.82)),
                    ),
            );
        }
    }

    root
}

fn poll(s: &mut State, now: f64, tx: &mut Tx) -> bool {
    let active = s.step(now);
    if !s.paused && (active || s.mouse_locked) {
        tx.instant();
        tx.wake_after(Duration::from_millis(8));
    }
    active
}

fn main() {
    let spec = AppSpec {
        poll: Some(poll),
        on_key: Some(handle_window_key),
        min_size: Some((800.0, 520.0)),
        scenes: &[
            ("paused", |s: &mut State| {
                s.paused = true;
            }),
            ("compare", |s: &mut State| {
                s.compare_quad = true;
            }),
        ],
        ..AppSpec::new("World", (1280.0, 800.0), State::new, view)
    };
    App::new(spec)
        .gpu_backend(GpuBackend::Wgpu)
        .on_window(|handle| {
            let _ = handle.with_raw_handle(|raw| {
                let caps = query_macos_edr_headroom(Some(raw.as_raw()));
                if caps.supported {
                    let _ = configure_metal_layer_edr(Some(raw.as_raw()), true);
                }
            });
        })
        .compositor(WorldNativeCompositor::default())
        .run();
}
