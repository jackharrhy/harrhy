//! Procedural Z-up sky pass (`SkyMode::FootbagStylized | TremorNight | DuskGradient`)
//! and batched Z-up `HorizonBackdrop` (`City`, `Arena`, `Surf`) with `> 1.0` HDR floodlights & beacons.

use crate::bsp::SkyMode;
use crate::entities::{EntityMeshData, EntityRenderer};
use bytemuck::{Pod, Zeroable};
use wv_core::{Mat4, UNITS_PER_METRE, Vec3};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HorizonStyle {
    None,
    City,
    Arena,
    Surf,
}

impl HorizonStyle {
    pub fn from_name(name: &str) -> Self {
        match name.trim().to_ascii_lowercase().as_str() {
            "city" => Self::City,
            "arena" => Self::Arena,
            "surf" => Self::Surf,
            _ => Self::None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SkyParams {
    pub mode: SkyMode,
    pub sky_time: f32,
    pub sky_clouds: f32,
    pub sky_aurora: f32,
    pub sky_stars: f32,
    pub sun_azimuth_deg: f32,
    pub time_secs: f32,
}

impl Default for SkyParams {
    fn default() -> Self {
        Self {
            mode: SkyMode::FootbagStylized,
            sky_time: 0.17,
            sky_clouds: 0.56,
            sky_aurora: 0.0,
            sky_stars: 0.0,
            sun_azimuth_deg: 42.0,
            time_secs: 0.0,
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct SkyUniform {
    forward: [f32; 4],
    right: [f32; 4],
    up: [f32; 4],
    params: [f32; 4],
    extra: [f32; 4],
}

pub struct SkyRenderer {
    pipeline: wgpu::RenderPipeline,
    uniform_buf: wgpu::Buffer,
    bg: wgpu::BindGroup,
}

impl SkyRenderer {
    pub fn new(device: &wgpu::Device, color_format: wgpu::TextureFormat) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("wv-sky-shader"),
            source: wgpu::ShaderSource::Wgsl(include_str!("sky.wgsl").into()),
        });

        let bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("wv-sky-bgl"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            }],
        });

        let uniform_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("wv-sky-uniform"),
            size: std::mem::size_of::<SkyUniform>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        let bg = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("wv-sky-bg"),
            layout: &bgl,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: uniform_buf.as_entire_binding(),
            }],
        });

        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("wv-sky-layout"),
            bind_group_layouts: &[Some(&bgl)],
            immediate_size: 0,
        });

        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("wv-sky-pipeline"),
            layout: Some(&layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_sky"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_sky"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: color_format,
                    blend: Some(wgpu::BlendState::REPLACE),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            multiview_mask: None,
            cache: None,
        });

        Self {
            pipeline,
            uniform_buf,
            bg,
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn render_into(
        &self,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        color_view: &wgpu::TextureView,
        size: (u32, u32),
        forward: Vec3,
        fov_y_rad: f32,
        params: &SkyParams,
    ) {
        let fwd = forward.normalize();
        let right = fwd.cross(Vec3::UP).normalize();
        let right = if right.len() < 1e-4 {
            Vec3::new(1.0, 0.0, 0.0)
        } else {
            right
        };
        let up = right.cross(fwd).normalize();
        let aspect = size.0.max(1) as f32 / size.1.max(1) as f32;
        let tan_half_fov = (fov_y_rad * 0.5).tan();

        let uniform = SkyUniform {
            forward: [fwd.x, fwd.y, fwd.z, tan_half_fov],
            right: [right.x, right.y, right.z, aspect],
            up: [up.x, up.y, up.z, params.mode.as_u32() as f32],
            params: [
                params.sky_time,
                params.sky_clouds,
                params.sky_aurora,
                params.sky_stars,
            ],
            extra: [params.sun_azimuth_deg, params.time_secs, 0.0, 0.0],
        };
        queue.write_buffer(&self.uniform_buf, 0, bytemuck::bytes_of(&uniform));

        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("wv-sky-pass"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: color_view,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &self.bg, &[]);
        pass.draw(0..3, 0..1);
    }
}

struct DetRng(u64);

impl DetRng {
    fn new(seed: u64) -> Self {
        Self(seed ^ 0x9e37_79b9_7f4a_7c15)
    }

    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    fn range(&mut self, lo: f32, hi: f32) -> f32 {
        let t = (self.next_u64() & 0x00ff_ffff) as f32 / 16_777_215.0;
        lo + (hi - lo) * t
    }
}

/// Builds Z-up `HorizonBackdrop` geometry (`City`, `Arena`, `Surf`) ported from
/// `footbag/gameplay/world/horizon_backdrop.gd` with `> 1.0` HDR floodlights (`3.2x`) & beacons.
pub fn build_horizon_mesh(style: HorizonStyle, units_per_metre: f32) -> EntityMeshData {
    let mut mesh = EntityMeshData::default();
    let upm = if units_per_metre > 0.0 {
        units_per_metre
    } else {
        UNITS_PER_METRE
    };

    match style {
        HorizonStyle::None => {}
        HorizonStyle::City => {
            let bot = -340.0 * upm;
            // Omega Citadel at Godot (310, 0, -250) -> Z-up (250, -310, 0)
            let oc_x = 250.0 * upm;
            let oc_y = -310.0 * upm;
            mesh.push_box(
                false,
                Vec3::new(oc_x - 32.0 * upm, oc_y - 32.0 * upm, bot),
                Vec3::new(oc_x + 32.0 * upm, oc_y + 32.0 * upm, 542.0 * upm),
                [0.14, 0.15, 0.18, 1.0],
                [0.0; 3],
            );
            // Red emissive beacon (0.90, 0.22, 0.18) * 2.8
            mesh.push_box(
                true,
                Vec3::new(oc_x - 4.0 * upm, oc_y - 4.0 * upm, 542.0 * upm),
                Vec3::new(oc_x + 4.0 * upm, oc_y + 4.0 * upm, 550.0 * upm),
                [0.95, 0.30, 0.24, 1.0],
                [0.90 * 2.8, 0.22 * 2.8, 0.18 * 2.8],
            );

            let mut rng = DetRng::new(90917);
            for i in 0..18 {
                let ang = (i as f32 / 18.0) * std::f32::consts::TAU + rng.range(-0.12, 0.12);
                let r = rng.range(48.0, 70.0) * upm;
                let w = rng.range(7.0, 14.0) * upm;
                let h = rng.range(18.0, 44.0) * upm;
                let cx = ang.cos() * r;
                let cy = ang.sin() * r;
                let shade = rng.range(0.18, 0.28);
                mesh.push_box(
                    false,
                    Vec3::new(cx - w, cy - w, bot),
                    Vec3::new(cx + w, cy + w, h),
                    [shade, shade * 1.02, shade * 1.08, 1.0],
                    [0.0; 3],
                );
            }

            let mut rng_mid = DetRng::new(17017);
            for i in 0..38 {
                let ang = (i as f32 / 38.0) * std::f32::consts::TAU + rng_mid.range(-0.08, 0.08);
                let r = rng_mid.range(78.0, 175.0) * upm;
                let w = rng_mid.range(10.0, 22.0) * upm;
                let h = rng_mid.range(38.0, 118.0) * upm;
                let cx = ang.cos() * r;
                let cy = ang.sin() * r;
                let shade = rng_mid.range(0.14, 0.22);
                mesh.push_box(
                    false,
                    Vec3::new(cx - w, cy - w, bot),
                    Vec3::new(cx + w, cy + w, h),
                    [shade, shade * 1.03, shade * 1.10, 1.0],
                    [0.0; 3],
                );
            }
        }
        HorizonStyle::Arena => {
            let bot = -380.0 * upm;
            let cx0 = 0.0;
            let cy0 = -4.5 * upm;
            // 12-segment coliseum ring at r = 56m
            for i in 0..12 {
                let ang = (i as f32 / 12.0) * std::f32::consts::TAU;
                let r = 56.0 * upm;
                let px = cx0 + ang.cos() * r;
                let py = cy0 + ang.sin() * r;
                let h = if i % 2 == 0 { 22.0 * upm } else { 14.0 * upm };
                mesh.push_rotated_box(
                    false,
                    Vec3::new(px, py, 0.0),
                    ang,
                    Vec3::new(-5.0 * upm, -14.0 * upm, bot),
                    Vec3::new(5.0 * upm, 14.0 * upm, h),
                    [0.24, 0.25, 0.28, 1.0],
                    [0.0; 3],
                );
            }
            // 4 corner floodlight pylons at 45 + 90*i deg, r = 74m, h = 102..137m
            for i in 0..4 {
                let ang = (45.0f32 + 90.0 * i as f32).to_radians();
                let r = 74.0 * upm;
                let px = cx0 + ang.cos() * r;
                let py = cy0 + ang.sin() * r;
                let h = (102.0 + i as f32 * 9.0) * upm;
                mesh.push_box(
                    false,
                    Vec3::new(px - 3.5 * upm, py - 3.5 * upm, bot),
                    Vec3::new(px + 3.5 * upm, py + 3.5 * upm, h),
                    [0.18, 0.19, 0.22, 1.0],
                    [0.0; 3],
                );
                // Floodlight emissive (0.92, 0.95, 1.0) * 3.2
                mesh.push_box(
                    true,
                    Vec3::new(px - 5.0 * upm, py - 5.0 * upm, h - 4.0 * upm),
                    Vec3::new(px + 5.0 * upm, py + 5.0 * upm, h),
                    [0.92, 0.95, 1.0, 1.0],
                    [0.92 * 3.2, 0.95 * 3.2, 1.0 * 3.2],
                );
                // Top beacon (0.92, 0.22, 0.18) * 2.8
                mesh.push_box(
                    true,
                    Vec3::new(px - 1.5 * upm, py - 1.5 * upm, h),
                    Vec3::new(px + 1.5 * upm, py + 1.5 * upm, h + 3.0 * upm),
                    [0.92, 0.22, 0.18, 1.0],
                    [0.92 * 2.8, 0.22 * 2.8, 0.18 * 2.8],
                );
            }
            let mut rng = DetRng::new(77719);
            for i in 0..26 {
                let ang = (i as f32 / 26.0) * std::f32::consts::TAU;
                let r = rng.range(140.0, 290.0) * upm;
                let w = rng.range(12.0, 26.0) * upm;
                let h = rng.range(35.0, 120.0) * upm;
                let px = cx0 + ang.cos() * r;
                let py = cy0 + ang.sin() * r;
                mesh.push_box(
                    false,
                    Vec3::new(px - w, py - w, bot),
                    Vec3::new(px + w, py + w, h),
                    [0.15, 0.16, 0.20, 1.0],
                    [0.0; 3],
                );
            }
        }
        HorizonStyle::Surf => {
            let bot = -950.0 * upm;
            let mut rng = DetRng::new(40407);
            for i in 0..28 {
                let ang = (i as f32 / 28.0) * std::f32::consts::TAU;
                let r = rng.range(790.0, 1040.0) * upm;
                let w = rng.range(32.0, 75.0) * upm;
                let h = rng.range(120.0, 420.0) * upm;
                let px = ang.cos() * r;
                let py = -280.0 * upm + ang.sin() * r;
                mesh.push_box(
                    false,
                    Vec3::new(px - w, py - w, bot),
                    Vec3::new(px + w, py + w, h),
                    [0.16, 0.17, 0.20, 1.0],
                    [0.0; 3],
                );
                if i % 4 == 0 {
                    mesh.push_box(
                        true,
                        Vec3::new(px - w * 0.3, py - w * 0.3, h),
                        Vec3::new(px + w * 0.3, py + w * 0.3, h + 14.0 * upm),
                        [0.96, 0.52, 0.18, 1.0],
                        [0.96 * 2.4, 0.52 * 2.4, 0.18 * 2.4],
                    );
                }
            }
        }
    }
    mesh
}

pub struct HorizonRenderer {
    inner: EntityRenderer,
    style: HorizonStyle,
}

impl HorizonRenderer {
    pub fn new(device: &wgpu::Device, color_format: wgpu::TextureFormat) -> Self {
        Self {
            inner: EntityRenderer::new(device, color_format),
            style: HorizonStyle::None,
        }
    }

    pub fn set_style(
        &mut self,
        device: &wgpu::Device,
        style: HorizonStyle,
        units_per_metre: f32,
    ) {
        if self.style == style {
            return;
        }
        self.style = style;
        let mesh = build_horizon_mesh(style, units_per_metre);
        self.inner.upload_mesh(device, &mesh);
    }

    pub fn render_into(
        &self,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        color_view: &wgpu::TextureView,
        depth_view: &wgpu::TextureView,
        view_proj: Mat4,
        eye_pos: Vec3,
    ) {
        if self.style == HorizonStyle::None {
            return;
        }
        self.inner
            .render_into(queue, encoder, color_view, depth_view, view_proj, eye_pos, false);
    }
}
