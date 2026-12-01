use std::path::{Path, PathBuf};
use wv_core::wmap::{WorldLight, WorldLightKind, WorldMap};
use wv_core::wmat::MaterialRegistry;
use wv_core::{Mat4, Vec3};
use wv_render::bsp::{ColorMode, FirstPersonCamera, RenderSauce};
use wv_render::hdr::{HDR_FORMAT, HdrConfig, HdrTarget, HdrTonemapper};
use wv_render::ssao::{SsaoConfig, SsaoPass, invert_mat4};
use wv_render::wmap_renderer::{
    CoopeditOverlay, MAX_SHADOW_TILES, SHADOW_ATLAS_SIZE, SHADOW_TILE_SIZE, WmapRenderer,
    brush_face_centers, build_coopedit_gizmo_mesh, compute_light_view_proj, orthographic_rh,
    shadow_tile_rect, shadow_tile_viewport,
};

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
        label: Some("wmap-test-readback-16f"),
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
        label: Some("wmap-test-readback-8"),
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

fn mat4_mul_vec4(m: Mat4, v: [f32; 4]) -> [f32; 4] {
    let mut out = [0.0f32; 4];
    for (r, cell) in out.iter_mut().enumerate() {
        *cell = m.cols[0][r] * v[0]
            + m.cols[1][r] * v[1]
            + m.cols[2][r] * v[2]
            + m.cols[3][r] * v[3];
    }
    out
}

#[test]
fn shadow_atlas_tile_math_covers_4x4_grid_without_overlap() {
    let mut area = 0.0f32;
    let mut rects = Vec::new();
    for tile in 0..MAX_SHADOW_TILES {
        let r = shadow_tile_rect(tile);
        assert!((r[2] - 0.25).abs() < 1e-6);
        assert!((r[3] - 0.25).abs() < 1e-6);
        assert!(r[0] >= 0.0 && r[0] + r[2] <= 1.0 + 1e-6);
        assert!(r[1] >= 0.0 && r[1] + r[3] <= 1.0 + 1e-6);
        area += r[2] * r[3];

        for prev in &rects {
            let p: &[f32; 4] = prev;
            let overlap_x = r[0] < p[0] + p[2] - 1e-5 && r[0] + r[2] > p[0] + 1e-5;
            let overlap_y = r[1] < p[1] + p[3] - 1e-5 && r[1] + r[3] > p[1] + 1e-5;
            assert!(!(overlap_x && overlap_y), "tiles overlap: {r:?} vs {p:?}");
        }
        rects.push(r);

        let (vx, vy, vw, vh) = shadow_tile_viewport(tile);
        assert_eq!(vw, SHADOW_TILE_SIZE as f32);
        assert_eq!(vh, SHADOW_TILE_SIZE as f32);
        assert!(vx >= 0.0 && vx + vw <= SHADOW_ATLAS_SIZE as f32);
        assert!(vy >= 0.0 && vy + vh <= SHADOW_ATLAS_SIZE as f32);
    }
    assert!((area - 1.0).abs() < 1e-5);
}

#[test]
fn light_view_proj_matrices_are_finite_and_valid_for_sun_point_spot() {
    let bounds = (
        Vec3::new(-512.0, -384.0, -32.0),
        Vec3::new(512.0, 768.0, 256.0),
    );
    let lights = [
        WorldLight {
            id: 1,
            kind: WorldLightKind::Sun,
            position: Vec3::ZERO,
            direction: Vec3::new(0.4, 0.3, -0.85),
            color: [1.0, 0.96, 0.9],
            intensity: 2.0,
            range: 4000.0,
            cast_shadow: true,
        },
        WorldLight {
            id: 2,
            kind: WorldLightKind::Spot,
            position: Vec3::new(-192.0, 0.0, 160.0),
            direction: Vec3::new(0.0, 0.0, -1.0), // straight down tests safe_up
            color: [1.0, 0.85, 0.6],
            intensity: 3.4,
            range: 520.0,
            cast_shadow: true,
        },
        WorldLight {
            id: 3,
            kind: WorldLightKind::Point,
            position: Vec3::new(144.0, 576.0, 152.0),
            direction: Vec3::ZERO, // zero dir falls back to downward
            color: [1.0, 0.8, 0.5],
            intensity: 2.6,
            range: 440.0,
            cast_shadow: true,
        },
    ];

    for light in &lights {
        let vp = compute_light_view_proj(light, bounds);
        for col in vp.cols {
            for val in col {
                assert!(val.is_finite(), "non-finite matrix entry for {:?}", light.kind);
            }
        }
    }

    // Verify orthographic_rh maps view-space z = -near -> 0 and z = -far -> 1
    let ortho = orthographic_rh(-100.0, 100.0, -100.0, 100.0, 10.0, 210.0);
    let p_near = mat4_mul_vec4(ortho, [0.0, 0.0, -10.0, 1.0]);
    let p_far = mat4_mul_vec4(ortho, [0.0, 0.0, -210.0, 1.0]);
    assert!(p_near[2].abs() < 1e-5, "near z should map to 0, got {}", p_near[2]);
    assert!(
        (p_far[2] - 1.0).abs() < 1e-5,
        "far z should map to 1, got {}",
        p_far[2]
    );
}

#[test]
fn invert_mat4_recovers_identity_for_camera_projection() {
    let cam = FirstPersonCamera::new(Vec3::new(0.0, -288.0, 64.0), 1.57);
    let proj = cam.proj_matrix(16.0 / 9.0);
    let inv = invert_mat4(proj);
    let prod = proj * inv;
    for c in 0..4 {
        for r in 0..4 {
            let expected = if c == r { 1.0 } else { 0.0 };
            assert!(
                (prod.cols[c][r] - expected).abs() < 1e-4,
                "proj * inv_proj mismatch at ({c},{r}): {}",
                prod.cols[c][r]
            );
        }
    }
}

#[test]
fn coopedit_gizmo_mesh_builds_face_handles_and_remote_cursors() {
    let empty = build_coopedit_gizmo_mesh(&CoopeditOverlay::default(), None, None);
    assert!(empty.is_empty());

    let min = Vec3::new(-64.0, -64.0, 0.0);
    let max = Vec3::new(64.0, 64.0, 96.0);
    let handles = brush_face_centers(min, max);
    assert_eq!(handles[0], Vec3::new(-64.0, 0.0, 48.0));
    assert_eq!(handles[1], Vec3::new(64.0, 0.0, 48.0));
    assert_eq!(handles[5], Vec3::new(0.0, 0.0, 96.0));

    let overlay = CoopeditOverlay {
        hovered_brush_id: Some(1),
        hovered_face: Some(5),
        selected_brush_id: Some(1),
        face_handles: handles,
        remote_cursors: vec![
            (Vec3::new(120.0, 40.0, 32.0), [0.2, 0.9, 1.0]),
            (Vec3::new(-120.0, 80.0, 48.0), [1.0, 0.35, 0.75]),
        ],
    };

    let mesh = build_coopedit_gizmo_mesh(&overlay, Some((min, max)), Some((min, max)));
    assert!(!mesh.is_empty());
    assert_eq!(mesh.indices.len() % 3, 0);
    // Must contain HDR emissive colors (> 1.0) for hovered face handle / remote cursors
    assert!(
        mesh.vertices
            .iter()
            .any(|v| v.color[0] > 1.5 || v.color[1] > 1.5 || v.color[2] > 1.5),
        "expected HDR emissive gizmo vertices"
    );
    // Hovered quad (2 tris) + 12 wireframe edge boxes (12*12=144 tris) + 6 octa handles (6*8=48 tris) + 2 remote cursors (2*(8+12)=40 tris) = 234 tris
    assert_eq!(mesh.indices.len() / 3, 2 + 144 + 48 + 40);
}

#[test]
fn wmap_renderer_full_3_pass_hall_hdr_ssao_bloom_tonemap() {
    let Some((device, queue)) = create_headless_device() else {
        eprintln!("skipping GPU test: no headless wgpu adapter available");
        return;
    };

    let hall_path = workspace_root().join("assets/world/maps/hall.wmap");
    let hall_src = std::fs::read_to_string(&hall_path).expect("read hall.wmap");
    let map = WorldMap::from_kv3_str(&hall_src).expect("parse hall.wmap");
    let materials = MaterialRegistry::with_builtin_defaults();

    let mut renderer = WmapRenderer::new(&device, HDR_FORMAT);
    let ssao = SsaoPass::new_hdr(&device);
    let mut hdr_target = HdrTarget::new(&device, &queue, (256, 144));
    let mut tonemapper = HdrTonemapper::new(&device);

    renderer.upload_wmap(&device, &queue, &map, &materials);
    assert!(renderer.is_shadow_dirty());
    assert_eq!(renderer.light_count(), 6);
    assert_eq!(renderer.shadow_tile_count(), 4);
    assert!(renderer.index_count() > 0);

    // Attach a live Coopedit overlay with 6 face handles + remote cursor
    let brush1 = map.brush(1).expect("brush 1");
    let bb1 = brush1.aabb();
    let overlay = CoopeditOverlay {
        hovered_brush_id: Some(1),
        hovered_face: Some(5),
        selected_brush_id: Some(1),
        face_handles: brush_face_centers(bb1.min, bb1.max),
        remote_cursors: vec![(Vec3::new(0.0, 0.0, 48.0), [0.25, 0.9, 1.0])],
    };
    renderer.set_coopedit_overlay(&device, &overlay);
    assert!(renderer.gizmo_index_count() > 0);

    let (spawn_pos, spawn_yaw) = map.first_player_spawn().expect("player spawn");
    let camera = FirstPersonCamera::new(spawn_pos + Vec3::new(0.0, 0.0, 32.0), spawn_yaw);
    let sauce = RenderSauce::default();
    let aspect = 256.0 / 144.0;

    // Frame 1: shadow atlas renders + forward + SSAO + bloom + tonemap
    let ldr_tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("wmap-test-ldr"),
        size: wgpu::Extent3d {
            width: 256,
            height: 144,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let ldr_view = ldr_tex.create_view(&wgpu::TextureViewDescriptor::default());

    let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
    renderer.render_into_slot_with_depth(
        0,
        &queue,
        &mut encoder,
        &hdr_target.hdr_view,
        &hdr_target.depth_view,
        256,
        144,
        &camera,
        &sauce,
        1.25,
        true,
    );
    // Shadow atlas must now be clean!
    assert!(!renderer.is_shadow_dirty());
    // Subsequent shadow update call must be a 0ms no-op
    assert!(!renderer.update_shadow_atlas(&mut encoder));

    // Pass 3: Depth SSAO onto Rgba16Float HDR target before bloom + tonemap
    ssao.execute(
        &device,
        &queue,
        &mut encoder,
        &hdr_target.hdr_view,
        &hdr_target.depth_view,
        256,
        144,
        camera.proj_matrix(aspect),
        &SsaoConfig::default(),
    );

    let hdr_cfg = HdrConfig::default();
    tonemapper.render_to_view(
        &device,
        &queue,
        &mut encoder,
        &mut hdr_target,
        &ldr_view,
        wgpu::TextureFormat::Rgba8Unorm,
        (256, 144),
        &hdr_cfg,
        true,
        false,
    );
    queue.submit(std::iter::once(encoder.finish()));

    // Verify HDR pixels are finite and non-black (with >1.0 HDR highlights from lamps/gizmos)
    let hdr_pixels = readback_rgba16f(&device, &queue, &hdr_target.hdr_tex, 256, 144);
    let mut non_zero_hdr = 0usize;
    let mut peak_hdr = 0.0f32;
    for px in &hdr_pixels {
        for &ch in px {
            assert!(ch.is_finite(), "non-finite HDR pixel channel");
        }
        let lum = px[0].max(px[1]).max(px[2]);
        if lum > 0.01 {
            non_zero_hdr += 1;
        }
        peak_hdr = peak_hdr.max(lum);
    }
    assert!(
        non_zero_hdr > 1000,
        "expected lit hall geometry in HDR buffer, got {non_zero_hdr} non-zero pixels"
    );
    assert!(
        peak_hdr > 0.5,
        "expected bright lit/emissive HDR pixels, peak={peak_hdr}"
    );

    let ldr_pixels = readback_rgba8(&device, &queue, &ldr_tex, 256, 144);
    let lit_ldr = ldr_pixels
        .iter()
        .filter(|p| p[0] > 8 || p[1] > 8 || p[2] > 8)
        .count();
    assert!(lit_ldr > 1000, "expected visible tonemapped hall pixels, got {lit_ldr}");

    // Test 4-slot rendering in a single encoder (quad comparison mode)
    let slot_targets: Vec<wgpu::Texture> = (0..4)
        .map(|i| {
            device.create_texture(&wgpu::TextureDescriptor {
                label: Some(&format!("wmap-slot-{i}")),
                size: wgpu::Extent3d {
                    width: 128,
                    height: 72,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: HDR_FORMAT,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
                view_formats: &[],
            })
        })
        .collect();
    let slot_views: Vec<wgpu::TextureView> = slot_targets
        .iter()
        .map(|t| t.create_view(&wgpu::TextureViewDescriptor::default()))
        .collect();

    let sauces = [
        RenderSauce {
            color_mode: ColorMode::TrueColor,
            ..RenderSauce::default()
        },
        RenderSauce {
            color_mode: ColorMode::Rgb565Bayer,
            ..RenderSauce::default()
        },
        RenderSauce {
            color_mode: ColorMode::QuakeBandsBayer,
            dark_floor: false,
            ..RenderSauce::default()
        },
        RenderSauce {
            color_mode: ColorMode::QuakeBandsBayer,
            overbright_glow: false,
            ..RenderSauce::default()
        },
    ];

    let mut enc4 = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
    for (slot, (view, sc)) in slot_views.iter().zip(sauces.iter()).enumerate() {
        renderer.render_into_slot(
            slot,
            &device,
            &queue,
            &mut enc4,
            view,
            128,
            72,
            &camera,
            sc,
            2.0,
        );
        if let Some(dv) = renderer.slot_depth_view(slot) {
            ssao.execute_slot(
                slot,
                &device,
                &queue,
                &mut enc4,
                view,
                dv,
                128,
                72,
                camera.proj_matrix(128.0 / 72.0),
                &SsaoConfig::default(),
            );
        }
    }
    queue.submit(std::iter::once(enc4.finish()));

    // Verify re-uploading marks shadows dirty again
    renderer.upload_wmap(&device, &queue, &map, &materials);
    assert!(renderer.is_shadow_dirty());
}
