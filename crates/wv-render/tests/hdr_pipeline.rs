use std::path::{Path, PathBuf};
use wv_core::bsp30::Bsp30World;
use wv_core::collision::CollisionWorld;
use wv_core::ecs::{EcsWorld, EntityKind, FootbagBall, FootbagState};
use wv_core::entities::footbag::compute_aim_preview;
use wv_core::valve_map::populate_ecs_from_bsp;
use wv_core::{UNITS_PER_METRE, Vec3};
use wv_render::bsp::{
    BspRenderer, ColorMode, FirstPersonCamera, RenderResolution, RenderSauce, SkyMode, TexelFilter,
};
use wv_render::entities::{EntityRenderer, RenderSceneSnapshot};
use wv_render::hdr::{HDR_FORMAT, HdrConfig, HdrTarget, HdrTonemapper, TonemapMode};
use wv_render::macos_edr::{configure_metal_layer_edr, query_macos_edr_headroom};
use wv_render::sky::{HorizonRenderer, HorizonStyle, SkyParams, SkyRenderer, build_horizon_mesh};

fn workspace_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .to_path_buf()
}

fn create_headless_device() -> Option<(wgpu::Device, wgpu::Queue)> {
    let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
    let adapter = pollster_block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        ..Default::default()
    }))
    .ok()?;
    pollster_block_on(adapter.request_device(&wgpu::DeviceDescriptor::default())).ok()
}

fn pollster_block_on<F: std::future::Future>(fut: F) -> F::Output {
    use std::pin::pin;
    use std::task::{Context, Poll, RawWaker, RawWakerVTable, Waker};
    fn dummy_raw() -> RawWaker {
        fn no_op(_: *const ()) {}
        fn clone(p: *const ()) -> RawWaker {
            RawWaker::new(p, &VTABLE)
        }
        static VTABLE: RawWakerVTable = RawWakerVTable::new(clone, no_op, no_op, no_op);
        RawWaker::new(std::ptr::null(), &VTABLE)
    }
    let waker = unsafe { Waker::from_raw(dummy_raw()) };
    let mut cx = Context::from_waker(&waker);
    let mut fut = pin!(fut);
    loop {
        match fut.as_mut().poll(&mut cx) {
            Poll::Ready(out) => return out,
            Poll::Pending => std::thread::yield_now(),
        }
    }
}

fn f16_to_f32(bits: u16) -> f32 {
    let sign = ((bits & 0x8000) as u32) << 16;
    let exp = (bits >> 10) & 0x1F;
    let mant = (bits & 0x03FF) as u32;
    let u = if exp == 0 {
        if mant == 0 {
            sign
        } else {
            let mut m = mant;
            let mut e = 127 - 14;
            while (m & 0x0400) == 0 {
                m <<= 1;
                e -= 1;
            }
            m &= 0x03FF;
            sign | ((e as u32) << 23) | (m << 13)
        }
    } else if exp == 31 {
        sign | 0x7F80_0000 | (mant << 13)
    } else {
        sign | (((exp as u32) + (127 - 15)) << 23) | (mant << 13)
    };
    f32::from_bits(u)
}

fn readback_rgba16f(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    tex: &wgpu::Texture,
    width: u32,
    height: u32,
) -> Vec<[f32; 4]> {
    let bpp = 8u32;
    let unpadded = width * bpp;
    let align = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    let padded = unpadded.div_ceil(align) * align;
    let buf = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("test-readback-16f"),
        size: (padded * height) as u64,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut enc = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
    enc.copy_texture_to_buffer(
        tex.as_image_copy(),
        wgpu::TexelCopyBufferInfo {
            buffer: &buf,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(padded),
                rows_per_image: Some(height),
            },
        },
        wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
    );
    queue.submit(std::iter::once(enc.finish()));
    let slice = buf.slice(..);
    slice.map_async(wgpu::MapMode::Read, |_| {});
    let _ = device.poll(wgpu::PollType::Wait {
        submission_index: None,
        timeout: None,
    });
    let data = slice.get_mapped_range().unwrap();
    let mut out = Vec::with_capacity((width * height) as usize);
    for y in 0..height as usize {
        let row = &data[y * padded as usize..y * padded as usize + unpadded as usize];
        for x in 0..width as usize {
            let o = x * 8;
            out.push([
                f16_to_f32(u16::from_le_bytes([row[o], row[o + 1]])),
                f16_to_f32(u16::from_le_bytes([row[o + 2], row[o + 3]])),
                f16_to_f32(u16::from_le_bytes([row[o + 4], row[o + 5]])),
                f16_to_f32(u16::from_le_bytes([row[o + 6], row[o + 7]])),
            ]);
        }
    }
    out
}

fn readback_rgba8(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    tex: &wgpu::Texture,
    width: u32,
    height: u32,
) -> Vec<[u8; 4]> {
    let bpp = 4u32;
    let unpadded = width * bpp;
    let align = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    let padded = unpadded.div_ceil(align) * align;
    let buf = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("test-readback-8"),
        size: (padded * height) as u64,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut enc = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
    enc.copy_texture_to_buffer(
        tex.as_image_copy(),
        wgpu::TexelCopyBufferInfo {
            buffer: &buf,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(padded),
                rows_per_image: Some(height),
            },
        },
        wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
    );
    queue.submit(std::iter::once(enc.finish()));
    let slice = buf.slice(..);
    slice.map_async(wgpu::MapMode::Read, |_| {});
    let _ = device.poll(wgpu::PollType::Wait {
        submission_index: None,
        timeout: None,
    });
    let data = slice.get_mapped_range().unwrap();
    let mut out = Vec::with_capacity((width * height) as usize);
    for y in 0..height as usize {
        let row = &data[y * padded as usize..y * padded as usize + unpadded as usize];
        for x in 0..width as usize {
            let o = x * 4;
            out.push([row[o], row[o + 1], row[o + 2], row[o + 3]]);
        }
    }
    out
}

#[test]
fn hdr_rgba16float_sky_entities_bloom_and_agx_aces_edr() {
    let Some((device, queue)) = create_headless_device() else {
        return;
    };

    let (w, h) = (160u32, 96u32);
    let mut hdr_target = HdrTarget::new(&device, &queue, (w, h));
    let sky_renderer = SkyRenderer::new(&device, HDR_FORMAT);
    let mut horizon_renderer = HorizonRenderer::new(&device, HDR_FORMAT);
    horizon_renderer.set_style(&device, HorizonStyle::Arena, UNITS_PER_METRE);
    let mut entity_renderer = EntityRenderer::new(&device, HDR_FORMAT);
    let mut tonemapper = HdrTonemapper::new(&device);

    // Build ECS world with Footbag, PoolTable, ChessBoard, Portal, Player, and AimPreview
    let mut ecs = EcsWorld::new_with_scale(UNITS_PER_METRE);
    ecs.spawn_player(1, Vec3::new(0.0, 0.0, 0.0), 0.0, false);
    let bag_e = ecs.spawn_by_kind(EntityKind::Footbag, Vec3::new(96.0, 0.0, 48.0), 0.0);
    {
        let mut fb = ecs.world.get::<&mut FootbagBall>(bag_e).unwrap();
        fb.combo = 12;
        fb.is_shot = true;
        fb.state = FootbagState::World;
    }
    ecs.spawn_by_kind(EntityKind::PoolTable, Vec3::new(160.0, 96.0, 0.0), 0.0);
    ecs.spawn_by_kind(EntityKind::ChessBoard, Vec3::new(160.0, -96.0, 0.0), 0.0);
    ecs.spawn_by_kind(EntityKind::Portal, Vec3::new(220.0, 0.0, 0.0), 0.0);

    let mut snap = RenderSceneSnapshot::from_ecs(&ecs);
    let aim = compute_aim_preview(
        Vec3::new(32.0, 0.0, 56.0),
        Vec3::new(1.0, 0.0, 0.15),
        Vec3::ZERO,
        20,
        &CollisionWorld::Empty,
        &[],
        UNITS_PER_METRE,
    );
    snap.aim_previews.push(aim);

    let mut cam = FirstPersonCamera::new(Vec3::new(-40.0, 0.0, 64.0), 0.0);
    cam.pitch = 0.05;
    let mesh = snap.build_mesh(cam.eye);
    entity_renderer.upload_mesh(&device, &mesh);

    let mut enc = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
    sky_renderer.render_into(
        &queue,
        &mut enc,
        &hdr_target.hdr_view,
        (w, h),
        cam.forward(),
        cam.fov_y_rad,
        &SkyParams::default(),
    );
    let vp = cam.view_proj(w as f32 / h as f32);
    horizon_renderer.render_into(
        &queue,
        &mut enc,
        &hdr_target.hdr_view,
        &hdr_target.depth_view,
        vp,
        cam.eye,
    );
    entity_renderer.render_into(
        &queue,
        &mut enc,
        &hdr_target.hdr_view,
        &hdr_target.depth_view,
        vp,
        cam.eye,
        false,
    );
    queue.submit(std::iter::once(enc.finish()));

    // 1. Inspect raw pre-tonemap Rgba16Float pixels: finite and containing >1.0 HDR values
    let hdr_pixels = readback_rgba16f(&device, &queue, &hdr_target.hdr_tex, w, h);
    let mut max_channel = 0.0f32;
    for px in &hdr_pixels {
        for &c in px {
            assert!(c.is_finite(), "Rgba16Float HDR buffer must have no NaN/Inf");
        }
        max_channel = max_channel.max(px[0]).max(px[1]).max(px[2]);
    }
    assert!(
        max_channel > 1.0,
        "HDR pre-tonemap buffer must contain > 1.0 emissive/sky values, got max={max_channel}"
    );

    // 2. Run multi-pass Bloom + AgX and ACES into SDR Rgba8Unorm target
    let sdr_tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("test-sdr-dst"),
        size: wgpu::Extent3d {
            width: w,
            height: h,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8UnormSrgb,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let sdr_view = sdr_tex.create_view(&wgpu::TextureViewDescriptor::default());

    for mode in [TonemapMode::Agx, TonemapMode::Aces] {
        let cfg = HdrConfig {
            tonemap: mode,
            bloom_enabled: true,
            hdr_headroom: 1.0,
            ..HdrConfig::default()
        };
        let mut enc2 = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
        tonemapper.render_to_view(
            &device,
            &queue,
            &mut enc2,
            &mut hdr_target,
            &sdr_view,
            wgpu::TextureFormat::Rgba8UnormSrgb,
            (w, h),
            &cfg,
            false,
            false,
        );
        queue.submit(std::iter::once(enc2.finish()));
        let sdr_px = readback_rgba8(&device, &queue, &sdr_tex, w, h);
        let first = sdr_px[0];
        assert!(
            sdr_px.iter().any(|&p| p != first),
            "{mode:?} tonemapped image must have non-uniform rendered content"
        );
    }

    // 3. Run EDR pass-through into Rgba16Float target with hdr_headroom = 4.0
    let edr_tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("test-edr-dst"),
        size: wgpu::Extent3d {
            width: w,
            height: h,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: HDR_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let edr_view = edr_tex.create_view(&wgpu::TextureViewDescriptor::default());
    let edr_cfg = HdrConfig {
        tonemap: TonemapMode::Agx,
        bloom_enabled: true,
        hdr_headroom: 4.0,
        ..HdrConfig::default()
    };
    let mut enc3 = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
    tonemapper.render_to_view(
        &device,
        &queue,
        &mut enc3,
        &mut hdr_target,
        &edr_view,
        HDR_FORMAT,
        (w, h),
        &edr_cfg,
        false,
        false,
    );
    queue.submit(std::iter::once(enc3.finish()));
    let edr_px = readback_rgba16f(&device, &queue, &edr_tex, w, h);
    let mut edr_peak = 0.0f32;
    for px in &edr_px {
        for &c in px {
            assert!(c.is_finite());
        }
        edr_peak = edr_peak.max(px[0]).max(px[1]).max(px[2]);
    }
    assert!(
        edr_peak > 1.0,
        "Rgba16Float EDR composite with headroom=4.0 must preserve >1.0 highlights, got {edr_peak}"
    );
}

#[test]
fn bsp_4_slot_hdr_render_and_macos_edr_fallbacks() {
    // 1. Safe EDR query / config fallbacks without window handle
    let caps = query_macos_edr_headroom(None);
    assert_eq!(caps.max_headroom, 1.0);
    assert!(!caps.supported);
    assert!(!configure_metal_layer_edr(None, true));

    // 2. Horizon meshes build cleanly with >1.0 emissive beacons
    for style in [HorizonStyle::City, HorizonStyle::Arena, HorizonStyle::Surf] {
        let hm = build_horizon_mesh(style, UNITS_PER_METRE);
        assert!(!hm.opaque_indices.is_empty());
        assert!(!hm.emissive_indices.is_empty());
        assert!(
            hm.emissive_vertices
                .iter()
                .any(|v| v.emissive[0] > 1.0 || v.emissive[1] > 1.0 || v.emissive[2] > 1.0)
        );
    }

    // 3. BSP30 4-slot HDR render on hall.bsp
    let Some((device, queue)) = create_headless_device() else {
        return;
    };
    let hall_bytes = std::fs::read(workspace_root().join("apps/world/content/hall.bsp")).unwrap();
    let hall = Bsp30World::parse(&hall_bytes).unwrap();
    let mut ecs = EcsWorld::new_with_scale(60.0);
    populate_ecs_from_bsp(&hall, &mut ecs, 60.0);

    let mut bsp_renderer = BspRenderer::new(&device, HDR_FORMAT);
    bsp_renderer.upload_bsp(&device, &queue, &hall.render);

    let mut entity_renderer = EntityRenderer::new(&device, HDR_FORMAT);
    let cam = FirstPersonCamera::new(
        hall.render.spawn_origin + Vec3::new(0.0, 0.0, 28.0),
        hall.render.spawn_yaw,
    );
    entity_renderer.upload_mesh(
        &device,
        &RenderSceneSnapshot::from_ecs(&ecs).build_mesh(cam.eye),
    );

    let mut target = HdrTarget::new(&device, &queue, (96, 64));
    let mut tonemapper = HdrTonemapper::new(&device);
    let dst_tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("test-bsp-sdr"),
        size: wgpu::Extent3d {
            width: 96,
            height: 64,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8UnormSrgb,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let dst_view = dst_tex.create_view(&wgpu::TextureViewDescriptor::default());

    let sauces = [
        RenderSauce {
            texel_filter: TexelFilter::Linear,
            resolution: RenderResolution::Native,
            color_mode: ColorMode::TrueColor,
            dark_floor: false,
            sky_mode: SkyMode::FootbagStylized,
            overbright_glow: true,
            liquid_swell: false,
        },
        RenderSauce::default(),
        RenderSauce {
            color_mode: ColorMode::Rgb565Bayer,
            ..RenderSauce::default()
        },
        RenderSauce {
            sky_mode: SkyMode::DuskGradient,
            ..RenderSauce::default()
        },
    ];

    for (slot, sauce) in sauces.iter().enumerate() {
        let mut enc = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
        bsp_renderer.render_into_slot_with_depth(
            slot,
            &queue,
            &mut enc,
            &target.hdr_view,
            &target.depth_view,
            96,
            64,
            &cam,
            sauce,
            1.2,
            true,
        );
        entity_renderer.render_into_slot(
            slot,
            &queue,
            &mut enc,
            &target.hdr_view,
            &target.depth_view,
            cam.view_proj(96.0 / 64.0),
            cam.eye,
            false,
        );
        tonemapper.render_to_view(
            &device,
            &queue,
            &mut enc,
            &mut target,
            &dst_view,
            wgpu::TextureFormat::Rgba8UnormSrgb,
            (96, 64),
            &HdrConfig::default(),
            false,
            false,
        );
        queue.submit(std::iter::once(enc.finish()));
        let pixels = readback_rgba8(&device, &queue, &dst_tex, 96, 64);
        assert!(pixels.iter().any(|&p| p != pixels[0]));
    }
}

#[test]
fn hdr_f16_overflow_and_nan_config_never_emit_nan_and_4slot_entities_are_isolated() {
    let Some((device, queue)) = create_headless_device() else {
        return;
    };
    let (w, h) = (32u32, 32u32);
    let mut target = HdrTarget::new(&device, &queue, (w, h));
    let mut tonemapper = HdrTonemapper::new(&device);

    let edr_tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("test-overflow-edr"),
        size: wgpu::Extent3d {
            width: w,
            height: h,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: HDR_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let edr_view = edr_tex.create_view(&wgpu::TextureViewDescriptor::default());

    let sdr_tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("test-overflow-sdr"),
        size: wgpu::Extent3d {
            width: w,
            height: h,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8UnormSrgb,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let sdr_view = sdr_tex.create_view(&wgpu::TextureViewDescriptor::default());

    let configs = [
        // 1. Finite headroom=4.0 over f16 overflow (>65504 -> +Inf in Rgba16Float)
        HdrConfig {
            tonemap: TonemapMode::Agx,
            exposure: 1.0,
            hdr_headroom: 4.0,
            bloom_enabled: true,
            ..HdrConfig::default()
        },
        // 2. Non-finite HdrConfig fields (NaN / +Inf)
        HdrConfig {
            tonemap: TonemapMode::Aces,
            exposure: f32::INFINITY,
            hdr_headroom: f32::NAN,
            bloom_enabled: true,
            bloom_threshold: f32::NAN,
            bloom_knee: f32::NAN,
            bloom_intensity: f32::NAN,
            bloom_radius: f32::INFINITY,
        },
    ];

    for cfg in &configs {
        let mut enc = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
        {
            let _clear_pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("clear-overflow"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &target.hdr_view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color {
                            r: 70000.0,
                            g: 2.0,
                            b: 1.0,
                            a: 1.0,
                        }),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
        }
        tonemapper.render_to_view(
            &device,
            &queue,
            &mut enc,
            &mut target,
            &edr_view,
            HDR_FORMAT,
            (w, h),
            cfg,
            false,
            false,
        );
        tonemapper.render_to_view(
            &device,
            &queue,
            &mut enc,
            &mut target,
            &sdr_view,
            wgpu::TextureFormat::Rgba8UnormSrgb,
            (w, h),
            cfg,
            false,
            false,
        );
        queue.submit(std::iter::once(enc.finish()));

        let edr_px = readback_rgba16f(&device, &queue, &edr_tex, w, h);
        for px in &edr_px {
            for &c in px {
                assert!(c.is_finite(), "EDR output must be finite, got {px:?}");
            }
        }
    }

    // 3. EntityRenderer::render_into_slot isolates all 4 slots within a single submission
    let mut ecs = EcsWorld::new_with_scale(UNITS_PER_METRE);
    ecs.spawn_by_kind(EntityKind::PoolTable, Vec3::new(160.0, 0.0, 0.0), 0.0);
    let cam = FirstPersonCamera::new(Vec3::new(0.0, 0.0, 64.0), 0.0);
    let mut entity_renderer = EntityRenderer::new(&device, HDR_FORMAT);
    entity_renderer.upload_mesh(
        &device,
        &RenderSceneSnapshot::from_ecs(&ecs).build_mesh(cam.eye),
    );

    let slot_targets: [HdrTarget; 4] =
        std::array::from_fn(|_| HdrTarget::new(&device, &queue, (64, 64)));
    let aspects = [1.0f32, 1.5, 1.778, 3.0];
    let mut enc = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
    for slot in 0..4 {
        entity_renderer.render_into_slot(
            slot,
            &queue,
            &mut enc,
            &slot_targets[slot].hdr_view,
            &slot_targets[slot].depth_view,
            cam.view_proj(aspects[slot]),
            cam.eye,
            true,
        );
    }
    queue.submit(std::iter::once(enc.finish()));

    let slot0_px = readback_rgba16f(&device, &queue, &slot_targets[0].hdr_tex, 64, 64);
    let slot3_px = readback_rgba16f(&device, &queue, &slot_targets[3].hdr_tex, 64, 64);
    assert_ne!(
        slot0_px, slot3_px,
        "slot 0 (aspect 1.0) and slot 3 (aspect 3.0) must not share/clobber camera uniforms"
    );
}
