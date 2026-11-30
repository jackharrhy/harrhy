//! Native Worldview viewport proof: Rune UI + `GpuBackend::Wgpu` + shared `wv-render` 3D pass.

use rune::compose::{Compositor, DeviceKey, Frame};
use rune::render::{EffectSite, KIND_EFFECT};
use rune::{
    App, AppSpec, Color, Cx, Drag, El, GpuBackend, Key, KeyEvent, Phase, PointerButton, TextStyle,
    Tx, WheelEvent, col, effect, el, row, spacer, text,
};
use std::path::PathBuf;
use wv_core::Scene;
use wv_render::{OrbitCamera, ViewportBlit, WorldRenderer};

const VIEWPORT_MARK: u32 = 1;
const OFFSCREEN_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8UnormSrgb;

struct State {
    scene: Scene,
    scene_rev: u64,
    camera: OrbitCamera,
    selected: Option<u32>,
    show_terrain: bool,
    show_buildings: bool,
    viewport_rect: [f32; 4],
    drag_last: [f32; 2],
    drag_moved: bool,
    status: String,
}

impl State {
    fn new() -> Self {
        Self {
            scene: Scene::qeii_starter_slice(),
            scene_rev: 1,
            camera: OrbitCamera::default(),
            selected: Some(1),
            show_terrain: true,
            show_buildings: true,
            viewport_rect: [0.0, 0.0, 800.0, 600.0],
            drag_last: [0.0, 0.0],
            drag_moved: false,
            status: "Drag to orbit, right-drag to pan, scroll to zoom, click to pick.".into(),
        }
    }

    fn selected_building(&self) -> Option<&wv_core::BuildingSolid> {
        let id = self.selected?;
        self.scene.buildings.iter().find(|b| b.id == id)
    }

    fn adjust_selected_height(&mut self, delta: f32) {
        let Some(id) = self.selected else { return };
        if let Some(b) = self.scene.buildings.iter_mut().find(|b| b.id == id) {
            b.height = (b.height + delta).clamp(2.0, 80.0);
            self.scene_rev += 1;
            self.status = format!("{} height -> {:.1} m", b.name, b.height);
        }
    }

    fn pick_at(&mut self, local_x: f32, local_y: f32) {
        let w = self.viewport_rect[2].max(1.0);
        let h = self.viewport_rect[3].max(1.0);
        let u = (local_x / w).clamp(0.0, 1.0);
        let v = (local_y / h).clamp(0.0, 1.0);
        let ray = self.camera.screen_ray(u, v, w / h);
        let next = self.scene.pick_building(ray).map(|hit| hit.building_id);
        if next != self.selected {
            self.selected = next;
            self.scene_rev += 1;
        }
        self.status = match self.selected_building() {
            Some(b) => format!("Picked #{} {} ({:.1} m)", b.id, b.name, b.height),
            None => "Cleared selection".into(),
        };
    }

    fn export_maps(&mut self) {
        let dir = std::env::temp_dir().join("worldview-native-qeii");
        match write_two_file_maps(&self.scene, &dir) {
            Ok((shell_path, scene_created)) => {
                let note = if scene_created {
                    "created scene.map + shell.map"
                } else {
                    "updated shell.map (scene.map untouched)"
                };
                self.status = format!(
                    "{note} in {}",
                    shell_path.parent().unwrap_or(&dir).display()
                );
            }
            Err(err) => {
                self.status = format!("Export failed: {err}");
            }
        }
    }
}

fn write_two_file_maps(scene: &Scene, dir: &std::path::Path) -> std::io::Result<(PathBuf, bool)> {
    std::fs::create_dir_all(dir)?;
    let shell_path = dir.join("shell.map");
    let scene_path = dir.join("scene.map");
    std::fs::write(&shell_path, scene.emit_shell_map())?;
    let mut created_scene = false;
    if !scene_path.exists() {
        std::fs::write(&scene_path, Scene::emit_scene_map("shell.map"))?;
        created_scene = true;
    }
    Ok((shell_path, created_scene))
}

struct GpuState {
    device_key: DeviceKey,
    renderer: WorldRenderer,
    blit: ViewportBlit,
    offscreen_size: (u32, u32),
    offscreen_view: wgpu::TextureView,
    blit_bg: wgpu::BindGroup,
    uploaded_rev: u64,
}

impl GpuState {
    fn new(device: &wgpu::Device, device_key: DeviceKey, size: (u32, u32)) -> Self {
        let renderer = WorldRenderer::new(device, OFFSCREEN_FORMAT);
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
        label: Some("wv-offscreen-color"),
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
struct WorldCompositor {
    gpu: Option<GpuState>,
}

impl Compositor<State> for WorldCompositor {
    fn render(&mut self, f: &mut Frame<'_, State>) {
        // Locate the viewport effect slot's device-pixel bounds.
        let mut slot_rect: Option<[f32; 4]> = None;
        for (idx, inst) in f.rt.instances.iter().enumerate() {
            if inst.params[1] == KIND_EFFECT && f.rt.marks.get(idx).copied() == Some(VIEWPORT_MARK)
            {
                slot_rect = Some(inst.rect);
                break;
            }
        }

        let target_size = slot_rect
            .map(|r| {
                (
                    (r[2].round().max(1.0)) as u32,
                    (r[3].round().max(1.0)) as u32,
                )
            })
            .unwrap_or((f.size.0.max(1), f.size.1.max(1)));

        let device_key = f.device_key();
        let needs_init = self.gpu.as_ref().is_none_or(|g| g.device_key != device_key);
        if needs_init {
            self.gpu = Some(GpuState::new(f.device, device_key, target_size));
        }

        let gpu = self.gpu.as_mut().expect("gpu initialized");
        gpu.resize(f.device, target_size);

        if gpu.uploaded_rev != f.rt.state.scene_rev {
            let mesh = f.rt.state.scene.build_mesh(
                f.rt.state.selected,
                f.rt.state.show_terrain,
                f.rt.state.show_buildings,
            );
            gpu.renderer.upload_mesh(f.device, &mesh);
            gpu.uploaded_rev = f.rt.state.scene_rev;
        }

        // 1. Render 3D scene offscreen with full depth buffer.
        gpu.renderer.render(
            f.device,
            f.queue,
            f.encoder,
            &gpu.offscreen_view,
            gpu.offscreen_size,
            &f.rt.state.camera,
        );

        // 2. Prepare blit pipeline for Rune's target format & sRGB blend mode.
        gpu.blit
            .prepare(f.device, f.queue, f.format, f.srgb_blend());

        // 3. Draw Rune UI and composite the 3D texture at the `VIEWPORT_MARK` effect slot.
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

fn button(label: &str, active: bool, on_press: impl Fn(&mut State) + 'static) -> El {
    let bg = if active {
        rgb(0.24, 0.45, 0.78)
    } else {
        rgb(0.18, 0.20, 0.25)
    };
    el().px(10.0)
        .py(6.0)
        .radius(6.0)
        .fill(bg)
        .on_press(on_press)
        .child(
            text(label)
                .font(TextStyle::new(12.0, 500.0))
                .color(Color::WHITE),
        )
}

fn view(s: &State, _: &mut Cx<State>) -> El {
    let viewport = effect(VIEWPORT_MARK)
        .key("viewport")
        .grow(1.0)
        .h_full()
        .on_layout(|s: &mut State, r| s.viewport_rect = r)
        .pointer_buttons([
            PointerButton::Primary,
            PointerButton::Secondary,
            PointerButton::Middle,
        ])
        .on_drag(|s: &mut State, d: &mut Drag, tx: &mut Tx| match d.phase {
            Phase::Down => {
                s.drag_last = [d.dx, d.dy];
                s.drag_moved = false;
            }
            Phase::Move => {
                let ddx = d.dx - s.drag_last[0];
                let ddy = d.dy - s.drag_last[1];
                s.drag_last = [d.dx, d.dy];
                if d.dx.abs() > 3.0 || d.dy.abs() > 3.0 {
                    s.drag_moved = true;
                }
                if tx.button() == PointerButton::Primary {
                    s.camera.orbit(ddx, ddy);
                } else {
                    s.camera.pan(ddx, ddy);
                }
            }
            Phase::Up => {
                if !s.drag_moved && tx.button() == PointerButton::Primary {
                    s.pick_at(d.x, d.y);
                }
            }
        })
        .on_wheel(|s: &mut State, e: WheelEvent, _| {
            s.camera.zoom(e.dy);
            true
        });

    let selected_block = if let Some(b) = s.selected_building() {
        col()
            .gap(8.0)
            .padding(10.0)
            .radius(8.0)
            .fill(rgb(0.13, 0.15, 0.19))
            .child(
                text(format!("#{} {}", b.id, b.name))
                    .font(TextStyle::new(13.0, 600.0))
                    .color(Color::WHITE),
            )
            .child(
                text(format!(
                    "Height: {:.1} m  ({:.0} Quake u)",
                    b.height,
                    b.height * wv_core::UNITS_PER_METRE
                ))
                .font(TextStyle::new(12.0, 400.0))
                .color(rgb(0.75, 0.78, 0.84)),
            )
            .child(
                row()
                    .gap(6.0)
                    .child(button("- 2m", false, |s| s.adjust_selected_height(-2.0)))
                    .child(button("+ 2m", false, |s| s.adjust_selected_height(2.0))),
            )
    } else {
        col()
            .padding(10.0)
            .radius(8.0)
            .fill(rgb(0.13, 0.15, 0.19))
            .child(
                text("Click a building in 3D to pick it.")
                    .font(TextStyle::new(12.0, 400.0))
                    .color(rgb(0.65, 0.70, 0.78)),
            )
    };

    let sidebar = col()
        .w(268.0)
        .h_full()
        .padding(14.0)
        .gap(12.0)
        .fill(rgb(0.09, 0.10, 0.13))
        .child(
            text("Worldview Native")
                .font(TextStyle::new(16.0, 600.0))
                .color(Color::WHITE),
        )
        .child(
            text("Rune + wgpu shared 3D renderer\nQEII 96 m starter slice")
                .font(TextStyle::new(11.0, 400.0))
                .color(rgb(0.62, 0.67, 0.75))
                .wrap(),
        )
        .child(
            row()
                .gap(6.0)
                .child(button("Terrain", s.show_terrain, |s| {
                    s.show_terrain = !s.show_terrain;
                    s.scene_rev += 1;
                }))
                .child(button("Buildings", s.show_buildings, |s| {
                    s.show_buildings = !s.show_buildings;
                    s.scene_rev += 1;
                })),
        )
        .child(selected_block)
        .child(
            row()
                .gap(6.0)
                .child(button("Export Valve 220", true, |s| s.export_maps()))
                .child(button("Reset Cam", false, |s| {
                    s.camera = OrbitCamera::default()
                })),
        )
        .child(spacer())
        .child(
            text(format!(
                "Brushes: {} terrain + {} buildings",
                s.scene.terrain.brush_count(),
                s.scene.buildings.len()
            ))
            .font(TextStyle::new(11.0, 400.0))
            .color(rgb(0.58, 0.63, 0.71)),
        )
        .child(
            text(&s.status)
                .font(TextStyle::new(11.0, 400.0))
                .color(rgb(0.76, 0.81, 0.89))
                .wrap(),
        );

    row()
        .w_full()
        .h_full()
        .fill(rgb(0.07, 0.08, 0.10))
        .child(viewport)
        .child(sidebar)
}

fn on_key(s: &mut State, e: &KeyEvent, tx: &mut Tx) -> bool {
    match e.key {
        Key::Command('q') => {
            tx.quit();
            true
        }
        Key::Text(ref t) if t == "r" => {
            s.camera = OrbitCamera::default();
            true
        }
        _ => false,
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("--emit-smoke") {
        let dir = args
            .get(1)
            .map(PathBuf::from)
            .unwrap_or_else(|| std::env::temp_dir().join("worldview-native-smoke"));
        let scene = Scene::qeii_starter_slice();
        let (shell_path, created) = write_two_file_maps(&scene, &dir).expect("write two-file maps");
        println!(
            "Wrote {} ({} terrain + {} building brushes); scene.map created={created}",
            shell_path.display(),
            scene.terrain.brush_count(),
            scene.buildings.len()
        );
        return;
    }

    let spec = AppSpec {
        on_key: Some(on_key),
        min_size: Some((720.0, 480.0)),
        ..AppSpec::new("Worldview Native", (1120.0, 740.0), State::new, view)
    };
    App::new(spec)
        .gpu_backend(GpuBackend::Wgpu)
        .compositor(WorldCompositor::default())
        .run();
}
