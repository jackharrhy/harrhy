//! Native World desktop binary: Rune UI + `GpuBackend::Wgpu` + GoldSrc BSP30 + `schmovement`.

use rune::compose::{Compositor, DeviceKey, Frame};
use rune::render::{EffectSite, KIND_EFFECT};
use rune::{
    App, AppSpec, Color, Cx, Drag, El, GpuBackend, Key, KeyEvent, Phase, PhysicalInput,
    PhysicalKeyCode, PointerButton, TextStyle, Tx, col, effect, el, row, spacer, text,
};
use std::collections::HashSet;
use std::time::Duration;
use wv_core::Vec3;
use wv_core::bsp30::Bsp30World;
use wv_core::schmovement::{
    GoldSrcMovementConfig, GoldSrcMovementInput, GoldSrcMovementState, step_goldsrc_player,
};
use wv_render::ViewportBlit;
use wv_render::bsp::{BspRenderer, FirstPersonCamera};

const VIEWPORT_MARK: u32 = 1;
const OFFSCREEN_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8UnormSrgb;
/// GoldSrc standing eye offset above the 72-unit Hull 1 center (64 - 36 = 28 units).
const EYE_HEIGHT_OFFSET: f32 = 28.0;

const HALL_BSP: &[u8] = include_bytes!("../../world/content/hall.bsp");
const SURF_BSP: &[u8] = include_bytes!("../../world/content/surf.bsp");
const GARDEN_BSP: &[u8] = include_bytes!("../../world/content/systems-garden.bsp");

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
    world_rev: u64,
    player: GoldSrcMovementState,
    camera: FirstPersonCamera,
    surf_mode: bool,
    noclip: bool,
    keys: HashSet<String>,
    last_time: Option<f64>,
    drag_last: [f32; 2],
    peak_speed: f32,
}

impl State {
    fn new() -> Self {
        Self::load_room(RoomId::Hall)
    }

    fn load_room(room: RoomId) -> Self {
        let world = Bsp30World::parse(room.bytes()).expect("embedded BSP30 map should parse");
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
            world_rev: 1,
            player: GoldSrcMovementState::new(spawn),
            camera,
            surf_mode: true,
            noclip: false,
            keys: HashSet::new(),
            last_time: None,
            drag_last: [0.0, 0.0],
            peak_speed: 0.0,
        }
    }

    fn switch_room(&mut self, room: RoomId) {
        if self.room == room {
            return;
        }
        let next_rev = self.world_rev + 1;
        let surf_mode = self.surf_mode;
        *self = Self::load_room(room);
        self.world_rev = next_rev;
        self.surf_mode = surf_mode;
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

    fn has_active_input(&self) -> bool {
        !self.keys.is_empty()
            || !self.player.on_ground
            || self.player.velocity.len() > 0.5
    }

    fn step(&mut self, now_secs: f64) -> bool {
        let dt = match self.last_time {
            Some(prev) => ((now_secs - prev) as f32).clamp(0.0, 0.05),
            None => 0.0,
        };
        self.last_time = Some(now_secs);
        if dt <= 0.0 {
            return false;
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

        let forward = (i32::from(self.keys.contains("w")) - i32::from(self.keys.contains("s"))) as f32;
        let side = (i32::from(self.keys.contains("d")) - i32::from(self.keys.contains("a"))) as f32;
        let jump = self.keys.contains("space");

        if self.noclip {
            let speed = 520.0 * dt;
            let fwd = self.camera.forward();
            let right = self.camera.right();
            let up = if jump { 1.0 } else { 0.0 } - if self.keys.contains("c") { 1.0 } else { 0.0 };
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
            return forward != 0.0 || side != 0.0 || up != 0.0 || !self.keys.is_empty();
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
        self.has_active_input()
    }
}

struct GpuState {
    device_key: DeviceKey,
    renderer: BspRenderer,
    blit: ViewportBlit,
    offscreen_size: (u32, u32),
    offscreen_view: wgpu::TextureView,
    blit_bg: wgpu::BindGroup,
    uploaded_rev: u64,
}

impl GpuState {
    fn new(device: &wgpu::Device, device_key: DeviceKey, size: (u32, u32)) -> Self {
        let renderer = BspRenderer::new(device, OFFSCREEN_FORMAT);
        let blit = ViewportBlit::new(device);
        let (offscreen_view, blit_bg) = create_offscreen(device, &blit, size);
        Self {
            device_key,
            renderer,
            blit,
            offscreen_size: size,
            offscreen_view,
            blit_bg,
            uploaded_rev: 0,
        }
    }

    fn resize(&mut self, device: &wgpu::Device, size: (u32, u32)) {
        if self.offscreen_size == size {
            return;
        }
        let (view, bg) = create_offscreen(device, &self.blit, size);
        self.offscreen_size = size;
        self.offscreen_view = view;
        self.blit_bg = bg;
    }
}

fn create_offscreen(
    device: &wgpu::Device,
    blit: &ViewportBlit,
    size: (u32, u32),
) -> (wgpu::TextureView, wgpu::BindGroup) {
    let w = size.0.max(1);
    let h = size.1.max(1);
    let tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("world-native-offscreen"),
        size: wgpu::Extent3d {
            width: w,
            height: h,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: OFFSCREEN_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
        view_formats: &[],
    });
    let view = tex.create_view(&wgpu::TextureViewDescriptor::default());
    let bg = blit.bind_texture(device, &view);
    (view, bg)
}

#[derive(Default)]
struct WorldNativeCompositor {
    gpu: Option<GpuState>,
}

impl Compositor<State> for WorldNativeCompositor {
    fn render(&mut self, f: &mut Frame<'_, State>) {
        let mut slot_rect: Option<[f32; 4]> = None;
        for (idx, inst) in f.rt.instances.iter().enumerate() {
            if inst.params[1] == KIND_EFFECT && f.rt.marks.get(idx).copied() == Some(VIEWPORT_MARK)
            {
                slot_rect = Some(inst.rect);
                break;
            }
        }
        let target_size = slot_rect
            .map(|r| (r[2].round().max(1.0) as u32, r[3].round().max(1.0) as u32))
            .unwrap_or((f.size.0.max(1), f.size.1.max(1)));

        let device_key = f.device_key();
        let needs_init = self.gpu.as_ref().is_none_or(|g| g.device_key != device_key);
        if needs_init {
            self.gpu = Some(GpuState::new(f.device, device_key, target_size));
        }

        let gpu = self.gpu.as_mut().expect("gpu initialized");
        gpu.resize(f.device, target_size);

        if gpu.uploaded_rev != f.rt.state.world_rev {
            gpu.renderer
                .upload_bsp(f.device, f.queue, &f.rt.state.world.render);
            gpu.uploaded_rev = f.rt.state.world_rev;
        }

        gpu.renderer.render_into(
            f.device,
            f.queue,
            f.encoder,
            &gpu.offscreen_view,
            gpu.offscreen_size.0,
            gpu.offscreen_size.1,
            &f.rt.state.camera,
        );

        gpu.blit
            .prepare(f.device, f.queue, f.format, f.srgb_blend());

        let clear = f.rt.clear_color();
        f.ui.prepare(
            f.device,
            f.queue,
            &mut f.rt.text.atlas,
            &f.rt.instances,
            f.size,
        );
        let blit = &gpu.blit;
        let blit_bg = &gpu.blit_bg;
        f.ui.draw_with(
            f.encoder,
            f.target,
            clear,
            &mut |pass, site: &EffectSite<'_>| {
                if site.mark != VIEWPORT_MARK {
                    return;
                }
                let r = site.instance.rect;
                let local_rect = [r[0] - site.origin[0], r[1] - site.origin[1], r[2], r[3]];
                blit.draw(pass, site.format, blit_bg, local_rect, site.size);
            },
        );
    }
}

fn rgb(r: f32, g: f32, b: f32) -> Color {
    Color { r, g, b, a: 1.0 }
}

fn pill(label: &str, active: bool, on_press: impl Fn(&mut State) + 'static) -> El {
    let bg = if active {
        rgb(0.22, 0.48, 0.82)
    } else {
        rgb(0.15, 0.17, 0.21)
    };
    el().px(10.0)
        .py(5.0)
        .radius(6.0)
        .fill(bg)
        .preserve_focus_on_press(true)
        .on_press(on_press)
        .child(
            text(label)
                .font(TextStyle::new(12.0, 500.0))
                .color(Color::WHITE),
        )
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
            s.keys.clear();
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
                tx.quit();
                return true;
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
        tx.quit();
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

fn view(s: &State, _: &mut Cx<State>) -> El {
    let viewport = effect(VIEWPORT_MARK)
        .key("world-viewport")
        .grow(1.0)
        .w_full()
        .focusable(true)
        .focus_selected(true)
        .no_focus_ring()
        .on_physical_input(handle_physical_input)
        .on_press(|_s: &mut State| {})
        .pointer_buttons([PointerButton::Primary, PointerButton::Secondary])
        .on_drag(|s: &mut State, d: &mut Drag, tx: &mut Tx| match d.phase {
            Phase::Down => {
                s.drag_last = [d.dx, d.dy];
                tx.instant();
            }
            Phase::Move => {
                let ddx = d.dx - s.drag_last[0];
                let ddy = d.dy - s.drag_last[1];
                s.drag_last = [d.dx, d.dy];
                s.camera.look(ddx, ddy, 0.0045);
                tx.instant();
            }
            Phase::Up => {}
        });

    let speed = s.player.horizontal_speed();
    let speed_color = if speed > 450.0 {
        rgb(0.35, 0.92, 0.62)
    } else if speed > 325.0 {
        rgb(0.98, 0.80, 0.30)
    } else {
        Color::WHITE
    };

    let state_tag = if s.noclip {
        "NOCLIP"
    } else if s.player.on_ground {
        "GROUND"
    } else {
        "AIR"
    };

    let top_bar = row()
        .w_full()
        .px(12.0)
        .py(8.0)
        .gap(8.0)
        .fill(rgb(0.08, 0.09, 0.12))
        .child(
            text(format!("WORLD // {}", s.room.label()))
                .font(TextStyle::new(13.0, 600.0))
                .color(Color::WHITE),
        )
        .child(pill("1 Hall", s.room == RoomId::Hall, |s| {
            s.switch_room(RoomId::Hall)
        }))
        .child(pill("2 Surf", s.room == RoomId::Surf, |s| {
            s.switch_room(RoomId::Surf)
        }))
        .child(pill("3 Garden", s.room == RoomId::Garden, |s| {
            s.switch_room(RoomId::Garden)
        }))
        .child(spacer())
        .child(pill(
            if s.surf_mode { "Surf Bhop" } else { "Stock" },
            s.surf_mode,
            |s| s.surf_mode = !s.surf_mode,
        ))
        .child(pill("Noclip", s.noclip, |s| s.noclip = !s.noclip))
        .child(pill("Respawn", false, |s| s.respawn()));

    let hud_bar = row()
        .w_full()
        .px(12.0)
        .py(7.0)
        .gap(16.0)
        .fill(rgb(0.08, 0.09, 0.12))
        .child(
            text(format!("{speed:5.0} u/s"))
                .font(TextStyle::new(14.0, 700.0))
                .color(speed_color),
        )
        .child(
            text(format!("peak {:.0}", s.peak_speed))
                .font(TextStyle::new(12.0, 400.0))
                .color(rgb(0.62, 0.68, 0.78)),
        )
        .child(
            text(state_tag)
                .font(TextStyle::new(12.0, 600.0))
                .color(if s.player.on_ground {
                    rgb(0.55, 0.85, 0.65)
                } else {
                    rgb(0.55, 0.78, 0.98)
                }),
        )
        .child(spacer())
        .child(
            text("Click viewport · WASD move · Space jump · Drag/Arrows look · 1/2/3 rooms · B surf · N noclip")
                .font(TextStyle::new(11.0, 400.0))
                .color(rgb(0.56, 0.62, 0.72)),
        );

    col()
        .w_full()
        .h_full()
        .fill(rgb(0.06, 0.07, 0.09))
        .child(top_bar)
        .child(viewport)
        .child(hud_bar)
}

fn poll(s: &mut State, now: f64, tx: &mut Tx) -> bool {
    let active = s.step(now);
    if active {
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
        ..AppSpec::new("World Native (wgpu)", (1280.0, 800.0), State::new, view)
    };
    App::new(spec)
        .gpu_backend(GpuBackend::Wgpu)
        .compositor(WorldNativeCompositor::default())
        .run();
}
