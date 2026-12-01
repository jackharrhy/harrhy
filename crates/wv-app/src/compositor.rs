//! Unified `wgpu` HDR + Worldview `Compositor<WvAppState>` for Rune `GpuBackend::Wgpu`.

use crate::state::{WvAppState, compare_presets};
use rune::compose::{Compositor, DeviceKey, Frame};
use rune::render::{EffectSite, KIND_EFFECT};
use wv_render::bsp::RenderResolution;
use wv_render::entities::{EntityRenderer, PlayerSnapshot, RenderSceneSnapshot};
use wv_render::hdr::{HDR_FORMAT, HdrConfig, HdrTarget, HdrTonemapper, TonemapMode};
use wv_render::sky::{HorizonRenderer, SkyRenderer};
use wv_render::{ViewportBlit, WorldRenderer};

pub const VIEWPORT_MARKS: [u32; 4] = [1, 2, 3, 4];
const EDITOR_OFFSCREEN_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8UnormSrgb;

struct EditorTarget {
    size: (u32, u32),
    view: wgpu::TextureView,
    blit_bg: wgpu::BindGroup,
}

impl EditorTarget {
    fn new(device: &wgpu::Device, blit: &ViewportBlit, size: (u32, u32)) -> Self {
        let w = size.0.max(1);
        let h = size.1.max(1);
        let tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("wv-editor-offscreen"),
            size: wgpu::Extent3d {
                width: w,
                height: h,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: EDITOR_OFFSCREEN_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let view = tex.create_view(&wgpu::TextureViewDescriptor::default());
        let blit_bg = blit.bind_texture(device, &view);
        Self {
            size: (w, h),
            view,
            blit_bg,
        }
    }

    fn resize(&mut self, device: &wgpu::Device, blit: &ViewportBlit, size: (u32, u32)) {
        let target = (size.0.max(1), size.1.max(1));
        if self.size == target {
            return;
        }
        *self = Self::new(device, blit, target);
    }
}

struct GpuState {
    device_key: DeviceKey,
    sky_renderer: SkyRenderer,
    bsp_renderer: wv_render::bsp::BspRenderer,
    horizon_renderer: HorizonRenderer,
    entity_renderer: EntityRenderer,
    tonemapper: HdrTonemapper,
    hdr_targets: [HdrTarget; 4],
    world_renderer: WorldRenderer,
    world_blit: ViewportBlit,
    editor_target: EditorTarget,
    uploaded_world_rev: u64,
    uploaded_scene_rev: u64,
}

impl GpuState {
    fn new(device: &wgpu::Device, queue: &wgpu::Queue, device_key: DeviceKey) -> Self {
        let sky_renderer = SkyRenderer::new(device, HDR_FORMAT);
        let bsp_renderer = wv_render::bsp::BspRenderer::new(device, HDR_FORMAT);
        let horizon_renderer = HorizonRenderer::new(device, HDR_FORMAT);
        let entity_renderer = EntityRenderer::new(device, HDR_FORMAT);
        let tonemapper = HdrTonemapper::new(device);
        let hdr_targets = std::array::from_fn(|_| HdrTarget::new(device, queue, (64, 64)));
        let world_renderer = WorldRenderer::new(device, EDITOR_OFFSCREEN_FORMAT);
        let world_blit = ViewportBlit::new(device);
        let editor_target = EditorTarget::new(device, &world_blit, (64, 64));
        Self {
            device_key,
            sky_renderer,
            bsp_renderer,
            horizon_renderer,
            entity_renderer,
            tonemapper,
            hdr_targets,
            world_renderer,
            world_blit,
            editor_target,
            uploaded_world_rev: 0,
            uploaded_scene_rev: 0,
        }
    }
}

#[derive(Default)]
pub struct WvCompositor {
    gpu: Option<GpuState>,
}

impl Compositor<WvAppState> for WvCompositor {
    fn render(&mut self, f: &mut Frame<'_, WvAppState>) {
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
        let fallback_size = (f.size.0.max(1), f.size.1.max(1));

        if f.rt.state.editor_active {
            let target_size = slot_rects[0]
                .map(|r| (r[2].round().max(1.0) as u32, r[3].round().max(1.0) as u32))
                .unwrap_or(fallback_size);
            gpu.editor_target
                .resize(f.device, &gpu.world_blit, target_size);
            if gpu.uploaded_scene_rev != f.rt.state.editor.scene_rev {
                let mesh = f.rt.state.editor.scene.build_mesh(
                    f.rt.state.editor.selected,
                    f.rt.state.editor.show_terrain,
                    f.rt.state.editor.show_buildings,
                );
                gpu.world_renderer.upload_mesh(f.device, &mesh);
                gpu.uploaded_scene_rev = f.rt.state.editor.scene_rev;
            }
            gpu.world_renderer.render(
                f.device,
                f.queue,
                f.encoder,
                &gpu.editor_target.view,
                gpu.editor_target.size,
                &f.rt.state.editor.camera,
            );
            gpu.world_blit
                .prepare(f.device, f.queue, f.format, f.srgb_blend());

            let clear = f.rt.clear_color();
            f.ui.prepare(
                f.device,
                f.queue,
                &mut f.rt.text.atlas,
                &f.rt.instances,
                f.size,
            );
            let blit = &gpu.world_blit;
            let blit_bg = &gpu.editor_target.blit_bg;
            f.ui.draw_with(
                f.encoder,
                f.target,
                clear,
                &mut |pass, site: &EffectSite<'_>| {
                    if site.mark != VIEWPORT_MARKS[0] {
                        return;
                    }
                    let r = site.instance.rect;
                    let local_rect = [r[0] - site.origin[0], r[1] - site.origin[1], r[2], r[3]];
                    blit.draw(pass, site.format, blit_bg, local_rect, site.size);
                },
            );
            return;
        }

        // Upload static BSP / Valve .map geometry when level changes
        if gpu.uploaded_world_rev != f.rt.state.world_rev {
            gpu.bsp_renderer
                .upload_bsp(f.device, f.queue, &f.rt.state.level.render);
            gpu.uploaded_world_rev = f.rt.state.world_rev;
        }

        gpu.horizon_renderer.set_style(
            f.device,
            f.rt.state.level.horizon_style,
            f.rt.state.level.units_per_metre,
        );

        // Dynamic entity upload EVERY frame so moving footbags, aim-arc ribbons,
        // pool balls, chess pieces, and remote players animate smoothly.
        let mut snap = RenderSceneSnapshot::from_ecs(&f.rt.state.level.ecs);
        if let Some(ref aim) = f.rt.state.aim_preview {
            snap.aim_previews.push(aim.clone());
        }
        if let Some(ref net) = f.rt.state.net {
            for rp in net.client.remote_players.values() {
                snap.players.push(PlayerSnapshot {
                    pos: rp.pos,
                    yaw: rp.yaw,
                    parry_active: false,
                    is_bot: rp.is_bot,
                });
            }
        }
        let ent_mesh = snap.build_mesh(f.rt.state.camera.eye);
        gpu.entity_renderer.upload_mesh(f.device, &ent_mesh);

        let compare_quad = f.rt.state.compare_quad;
        let presets = compare_presets(f.rt.state.sauce);
        let active_slots = if compare_quad { 4 } else { 1 };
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

            let cam = f.rt.state.camera;
            let sky_params = f.rt.state.level.sky_params(
                sauce.sky_mode,
                f.rt.state.time_secs,
                f.rt.state.sky_time_override,
                f.rt.state.sky_clouds_override,
            );
            gpu.sky_renderer.render_into(
                f.queue,
                f.encoder,
                &target.hdr_view,
                target.size,
                cam.forward(),
                cam.fov_y_rad,
                &sky_params,
            );

            gpu.bsp_renderer.render_into_slot_with_depth(
                slot,
                f.queue,
                f.encoder,
                &target.hdr_view,
                &target.depth_view,
                target.size.0,
                target.size.1,
                &cam,
                &sauce,
                f.rt.state.time_secs,
                false,
            );

            let aspect = target.size.0.max(1) as f32 / target.size.1.max(1) as f32;
            let view_proj = cam.view_proj(aspect);
            gpu.horizon_renderer.render_into(
                f.queue,
                f.encoder,
                &target.hdr_view,
                &target.depth_view,
                view_proj,
                cam.eye,
            );

            gpu.entity_renderer.render_into_slot(
                slot,
                f.queue,
                f.encoder,
                &target.hdr_view,
                &target.depth_view,
                view_proj,
                cam.eye,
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
