//! Unified `wgpu` KV3 `.wmap` + 4×4 Shadow Atlas + SSAO + HDR `Compositor<WvAppState>` for Rune `GpuBackend::Wgpu`.

use crate::state::{WvAppState, compare_presets};
use rune::compose::{Compositor, DeviceKey, Frame};
use rune::render::{EffectSite, KIND_EFFECT};
use wv_render::camera::RenderResolution;
use wv_render::entities::{EntityRenderer, PlayerSnapshot, RenderSceneSnapshot};
use wv_render::hdr::{HDR_FORMAT, HdrConfig, HdrTarget, HdrTonemapper, TonemapMode};
use wv_render::sky::{HorizonRenderer, SkyRenderer};
use wv_render::ssao::SsaoPass;
use wv_render::wmap_renderer::{CoopeditOverlay, WmapRenderer};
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
    wmap_renderer: WmapRenderer,
    ssao_pass: SsaoPass,
    horizon_renderer: HorizonRenderer,
    entity_renderer: EntityRenderer,
    tonemapper: HdrTonemapper,
    hdr_targets: [HdrTarget; 4],
    world_renderer: WorldRenderer,
    world_blit: ViewportBlit,
    editor_target: EditorTarget,
    uploaded_world_rev: u64,
    uploaded_scene_rev: u64,
    last_coopedit_overlay: Option<CoopeditOverlay>,
}

impl GpuState {
    fn new(device: &wgpu::Device, queue: &wgpu::Queue, device_key: DeviceKey) -> Self {
        let sky_renderer = SkyRenderer::new(device, HDR_FORMAT);
        let wmap_renderer = WmapRenderer::new(device, HDR_FORMAT);
        let ssao_pass = SsaoPass::new_hdr(device);
        let horizon_renderer = HorizonRenderer::new(device, HDR_FORMAT);
        let mut entity_renderer = EntityRenderer::new(device, HDR_FORMAT);
        entity_renderer.bind_wmap_lighting(
            device,
            wmap_renderer.lights_buf(),
            wmap_renderer.shadow_view(),
        );
        let tonemapper = HdrTonemapper::new(device);
        let hdr_targets = std::array::from_fn(|_| HdrTarget::new(device, queue, (64, 64)));
        let world_renderer = WorldRenderer::new(device, EDITOR_OFFSCREEN_FORMAT);
        let world_blit = ViewportBlit::new(device);
        let editor_target = EditorTarget::new(device, &world_blit, (64, 64));
        Self {
            device_key,
            sky_renderer,
            wmap_renderer,
            ssao_pass,
            horizon_renderer,
            entity_renderer,
            tonemapper,
            hdr_targets,
            world_renderer,
            world_blit,
            editor_target,
            uploaded_world_rev: 0,
            uploaded_scene_rev: 0,
            last_coopedit_overlay: None,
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

        // Upload `.wmap` geometry & lights whenever the room or any coopedit brush changes
        if gpu.uploaded_world_rev != f.rt.state.world_rev {
            gpu.wmap_renderer.upload_wmap(
                f.device,
                f.queue,
                &f.rt.state.level.wmap,
                &f.rt.state.materials,
            );
            gpu.uploaded_world_rev = f.rt.state.world_rev;
            gpu.last_coopedit_overlay = None;
        }

        // Upload dynamic 3D Coopedit overlay (hovered face, wireframe, 6 face handles, remote cursors)
        let overlay = f.rt.state.build_coopedit_overlay();
        if gpu.last_coopedit_overlay.as_ref() != Some(&overlay) {
            gpu.wmap_renderer.set_coopedit_overlay(f.device, &overlay);
            gpu.last_coopedit_overlay = Some(overlay);
        }

        gpu.horizon_renderer.set_style(
            f.device,
            f.rt.state.level.horizon_style,
            f.rt.state.level.units_per_metre,
        );

        // Dynamic entity upload EVERY frame so moving pool balls, chess pieces,
        // and remote players animate smoothly.
        let mut snap = RenderSceneSnapshot::from_ecs(&f.rt.state.level.ecs);
        let focus_tid = f
            .rt
            .state
            .pool
            .active_table_id
            .or_else(|| f.rt.state.pool.is_transitioning().then_some(f.rt.state.pool.last_table_id).flatten());
        if let Some(tid) = focus_tid {
            let upm = snap.units_per_metre.max(1.0);
            for tbl in &mut snap.pool_tables {
                if tbl.state.table_id == tid {
                    tbl.hide_pendant = true;
                    tbl.cutaway = f.rt.state.pool.is_active() && f.rt.state.pool.cutaway;
                    tbl.placement_ghost = if f.rt.state.pool.is_active() {
                        f.rt.state.pool.placement_hover
                    } else {
                        None
                    };
                    // Render local player's canonical octagonal wooden pawn at seat 0 beside the table
                    let (stand_pos, stand_yaw) =
                        wv_render::entities::pool_table_stand_world(tbl.pos, tbl.yaw, 0, upm);
                    let player_turn = !tbl.state.players[tbl.state.turn]
                        .as_deref()
                        .is_some_and(|p| p.eq_ignore_ascii_case("House Bot") || p.eq_ignore_ascii_case("bot"));
                    snap.players.push(PlayerSnapshot {
                        pos: stand_pos,
                        yaw: stand_yaw,
                        parry_active: false,
                        is_bot: false,
                        active_turn: player_turn,
                    });
                    break;
                }
            }
        }
        if let Some(ref net) = f.rt.state.net {
            for rp in net.client.remote_players.values() {
                snap.players.push(PlayerSnapshot {
                    pos: rp.pos,
                    yaw: rp.yaw,
                    parry_active: false,
                    is_bot: rp.is_bot,
                    active_turn: false,
                });
            }
        }
        let ent_mesh = snap.build_mesh(f.rt.state.camera.eye);
        gpu.entity_renderer.upload_mesh(f.device, &ent_mesh);
        gpu.entity_renderer
            .set_light_count(gpu.wmap_renderer.light_count());

        let compare_quad = f.rt.state.compare_quad;
        let presets = compare_presets(f.rt.state.sauce);
        let active_slots = if compare_quad { 4 } else { 1 };
        let hdr_cfg = f.rt.state.hdr;
        let ssao_cfg = f.rt.state.ssao;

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

            // Pass 1 (4×4 shadow atlas including opaque entities) + Pass 2 (triplanar forward + Coopedit gizmos)
            gpu.wmap_renderer.render_into_slot_with_depth_and_entities(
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
                gpu.entity_renderer.shadow_mesh_buffers(),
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

            // Pass 3: Lightweight Depth SSAO contact shadows (before bloom + tonemap)
            if ssao_cfg.enabled {
                gpu.ssao_pass.execute_slot(
                    slot,
                    f.device,
                    f.queue,
                    f.encoder,
                    &target.hdr_view,
                    &target.depth_view,
                    target.size.0,
                    target.size.1,
                    cam.proj_matrix(aspect),
                    &ssao_cfg,
                );
            }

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
