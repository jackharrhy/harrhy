//! GoldSrc BSP30 textured + lightmapped `wgpu` renderer, 90s Plush/Quake sauce toggles,
//! and first-person camera.

use bytemuck::{Pod, Zeroable};
use wgpu::util::DeviceExt as _;
use wv_core::bsp30::{BspBatch, BspRenderData, BspVertex, RgbaImage};
use wv_core::{Mat4, Vec3};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TexelFilter {
    Nearest,
    Linear,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RenderResolution {
    Native,
    Retro640x360,
    Retro320x200,
}

impl RenderResolution {
    pub fn label(self) -> &'static str {
        match self {
            Self::Native => "Native",
            Self::Retro640x360 => "640x360",
            Self::Retro320x200 => "320x200",
        }
    }

    pub fn target_size(self, native: (u32, u32)) -> (u32, u32) {
        match self {
            Self::Native => (native.0.max(1), native.1.max(1)),
            Self::Retro640x360 => (640, 360),
            Self::Retro320x200 => (320, 200),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ColorMode {
    TrueColor,
    Rgb565Bayer,
    QuakeBandsBayer,
}

impl ColorMode {
    pub fn label(self) -> &'static str {
        match self {
            Self::TrueColor => "24-bit",
            Self::Rgb565Bayer => "RGB565 + Bayer",
            Self::QuakeBandsBayer => "Quake Bands",
        }
    }

    fn as_u32(self) -> u32 {
        match self {
            Self::TrueColor => 0,
            Self::Rgb565Bayer => 1,
            Self::QuakeBandsBayer => 2,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SkyMode {
    TremorNight,
    DuskGradient,
    FootbagStylized,
}

impl SkyMode {
    pub fn label(self) -> &'static str {
        match self {
            Self::TremorNight => "Moon & Stars",
            Self::DuskGradient => "Dusk",
            Self::FootbagStylized => "Footbag Stylized",
        }
    }

    pub fn as_u32(self) -> u32 {
        match self {
            Self::TremorNight => 0,
            Self::DuskGradient => 1,
            Self::FootbagStylized => 2,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RenderSauce {
    pub texel_filter: TexelFilter,
    pub resolution: RenderResolution,
    pub color_mode: ColorMode,
    pub dark_floor: bool,
    pub sky_mode: SkyMode,
    pub overbright_glow: bool,
    pub liquid_swell: bool,
}

impl Default for RenderSauce {
    fn default() -> Self {
        Self {
            texel_filter: TexelFilter::Nearest,
            resolution: RenderResolution::Native,
            color_mode: ColorMode::QuakeBandsBayer,
            dark_floor: true,
            sky_mode: SkyMode::TremorNight,
            overbright_glow: true,
            liquid_swell: true,
        }
    }
}

impl RenderSauce {
    pub fn to_preset_json(self) -> String {
        format!(
            concat!(
                "{{\n",
                "  \"texel_filter\": \"{}\",\n",
                "  \"resolution\": \"{}\",\n",
                "  \"color_mode\": \"{}\",\n",
                "  \"dark_floor\": {},\n",
                "  \"sky_mode\": \"{}\",\n",
                "  \"overbright_glow\": {},\n",
                "  \"liquid_swell\": {}\n",
                "}}"
            ),
            match self.texel_filter {
                TexelFilter::Nearest => "nearest",
                TexelFilter::Linear => "linear",
            },
            match self.resolution {
                RenderResolution::Native => "native",
                RenderResolution::Retro640x360 => "640x360",
                RenderResolution::Retro320x200 => "320x200",
            },
            match self.color_mode {
                ColorMode::TrueColor => "true_color",
                ColorMode::Rgb565Bayer => "rgb565_bayer",
                ColorMode::QuakeBandsBayer => "quake_bands_bayer",
            },
            self.dark_floor,
            match self.sky_mode {
                SkyMode::TremorNight => "tremor_night",
                SkyMode::DuskGradient => "dusk_gradient",
                SkyMode::FootbagStylized => "footbag_stylized",
            },
            self.overbright_glow,
            self.liquid_swell,
        )
    }
}

#[derive(Clone, Copy, Debug)]
pub struct FirstPersonCamera {
    pub eye: Vec3,
    pub yaw: f32,
    pub pitch: f32,
    pub fov_y_rad: f32,
}

impl FirstPersonCamera {
    pub fn new(eye: Vec3, yaw: f32) -> Self {
        Self {
            eye,
            yaw,
            pitch: 0.0,
            fov_y_rad: 78.0f32.to_radians(),
        }
    }

    pub fn forward(&self) -> Vec3 {
        let cp = self.pitch.cos();
        Vec3::new(self.yaw.cos() * cp, self.yaw.sin() * cp, self.pitch.sin()).normalize()
    }

    pub fn right(&self) -> Vec3 {
        Vec3::new(self.yaw.sin(), -self.yaw.cos(), 0.0).normalize()
    }

    pub fn look(&mut self, dx: f32, dy: f32, sensitivity: f32) {
        if !dx.is_finite() || !dy.is_finite() || !sensitivity.is_finite() {
            return;
        }
        let d_yaw = dx * sensitivity;
        let d_pitch = dy * sensitivity;
        if !d_yaw.is_finite() || !d_pitch.is_finite() {
            return;
        }
        self.yaw -= d_yaw;
        self.pitch = (self.pitch - d_pitch).clamp(-1.52, 1.52);
    }

    pub fn view_proj(&self, aspect: f32) -> Mat4 {
        let target = self.eye + self.forward();
        let view = Mat4::look_at_rh(self.eye, target, Vec3::UP);
        let proj = Mat4::perspective_rh(self.fov_y_rad, aspect.max(1e-3), 2.0, 12000.0);
        proj * view
    }
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct BspCameraUniform {
    view_proj: [[f32; 4]; 4],
    eye_pos: [f32; 4],
    fog_color: [f32; 4],
    sauce_flags: [u32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct BspMaterialUniform {
    flags: [u32; 4],
}

struct UploadedBatch {
    index_start: u32,
    index_count: u32,
    material_bg: wgpu::BindGroup,
}

pub struct BspRenderer {
    color_format: wgpu::TextureFormat,
    pipeline: wgpu::RenderPipeline,
    global_bgl: wgpu::BindGroupLayout,
    material_bgl: wgpu::BindGroupLayout,
    camera_bufs: [wgpu::Buffer; 4],
    lightmap_sampler: wgpu::Sampler,
    albedo_sampler_nearest: wgpu::Sampler,
    albedo_sampler_linear: wgpu::Sampler,
    global_bgs_nearest: [Option<wgpu::BindGroup>; 4],
    global_bgs_linear: [Option<wgpu::BindGroup>; 4],
    vertex_buf: Option<wgpu::Buffer>,
    index_buf: Option<wgpu::Buffer>,
    batches: Vec<UploadedBatch>,
    depth_sizes: [(u32, u32); 4],
    depth_views: [Option<wgpu::TextureView>; 4],
}

fn upload_rgba_texture(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    img: &RgbaImage,
    format: wgpu::TextureFormat,
) -> wgpu::TextureView {
    let tex = device.create_texture_with_data(
        queue,
        &wgpu::TextureDescriptor {
            label: Some(&img.name),
            size: wgpu::Extent3d {
                width: img.width.max(1),
                height: img.height.max(1),
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        },
        wgpu::util::TextureDataOrder::LayerMajor,
        &img.data,
    );
    tex.create_view(&wgpu::TextureViewDescriptor::default())
}

impl BspRenderer {
    pub const DEPTH_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;

    pub fn new(device: &wgpu::Device, color_format: wgpu::TextureFormat) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("wv-bsp-shader"),
            source: wgpu::ShaderSource::Wgsl(include_str!("bsp.wgsl").into()),
        });

        let global_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("wv-bsp-global-bgl"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 3,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });

        let material_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("wv-bsp-material-bgl"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
            ],
        });

        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("wv-bsp-pipeline-layout"),
            bind_group_layouts: &[Some(&global_bgl), Some(&material_bgl)],
            immediate_size: 0,
        });

        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("wv-bsp-pipeline"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_main"),
                compilation_options: Default::default(),
                buffers: &[Some(wgpu::VertexBufferLayout {
                    array_stride: std::mem::size_of::<BspVertex>() as u64,
                    step_mode: wgpu::VertexStepMode::Vertex,
                    attributes: &[
                        wgpu::VertexAttribute {
                            offset: 0,
                            shader_location: 0,
                            format: wgpu::VertexFormat::Float32x3,
                        },
                        wgpu::VertexAttribute {
                            offset: 12,
                            shader_location: 1,
                            format: wgpu::VertexFormat::Float32x3,
                        },
                        wgpu::VertexAttribute {
                            offset: 24,
                            shader_location: 2,
                            format: wgpu::VertexFormat::Float32x2,
                        },
                        wgpu::VertexAttribute {
                            offset: 32,
                            shader_location: 3,
                            format: wgpu::VertexFormat::Float32x2,
                        },
                    ],
                })],
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_main"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: color_format,
                    blend: Some(wgpu::BlendState::REPLACE),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleList,
                front_face: wgpu::FrontFace::Ccw,
                cull_mode: Some(wgpu::Face::Back),
                ..Default::default()
            },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: Self::DEPTH_FORMAT,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: wgpu::MultisampleState::default(),
            multiview_mask: None,
            cache: None,
        });

        let camera_bufs = std::array::from_fn(|_| {
            device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("wv-bsp-camera-buf"),
                contents: bytemuck::bytes_of(&BspCameraUniform {
                    view_proj: [[0.0; 4]; 4],
                    eye_pos: [0.0; 4],
                    fog_color: [0.10, 0.12, 0.17, 1.0],
                    sauce_flags: [0; 4],
                }),
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            })
        });

        let lightmap_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("wv-bsp-lm-sampler"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });

        let albedo_sampler_nearest = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("wv-bsp-albedo-nearest"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::Repeat,
            mag_filter: wgpu::FilterMode::Nearest,
            min_filter: wgpu::FilterMode::Nearest,
            ..Default::default()
        });

        let albedo_sampler_linear = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("wv-bsp-albedo-linear"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::Repeat,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });

        Self {
            color_format,
            pipeline,
            global_bgl,
            material_bgl,
            camera_bufs,
            lightmap_sampler,
            albedo_sampler_nearest,
            albedo_sampler_linear,
            global_bgs_nearest: [None, None, None, None],
            global_bgs_linear: [None, None, None, None],
            vertex_buf: None,
            index_buf: None,
            batches: Vec::new(),
            depth_sizes: [(0, 0); 4],
            depth_views: [None, None, None, None],
        }
    }

    pub fn color_format(&self) -> wgpu::TextureFormat {
        self.color_format
    }

    pub fn upload_bsp(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, data: &BspRenderData) {
        let lm_view = upload_rgba_texture(
            device,
            queue,
            &data.lightmap,
            wgpu::TextureFormat::Rgba8UnormSrgb,
        );
        let make_global = |slot: usize, sampler: &wgpu::Sampler, label: &str| {
            device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some(label),
                layout: &self.global_bgl,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: self.camera_bufs[slot].as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::TextureView(&lm_view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: wgpu::BindingResource::Sampler(&self.lightmap_sampler),
                    },
                    wgpu::BindGroupEntry {
                        binding: 3,
                        resource: wgpu::BindingResource::Sampler(sampler),
                    },
                ],
            })
        };
        for slot in 0..4 {
            self.global_bgs_nearest[slot] = Some(make_global(
                slot,
                &self.albedo_sampler_nearest,
                "wv-bsp-global-nearest",
            ));
            self.global_bgs_linear[slot] = Some(make_global(
                slot,
                &self.albedo_sampler_linear,
                "wv-bsp-global-linear",
            ));
        }

        if data.vertices.is_empty() || data.indices.is_empty() {
            self.vertex_buf = None;
            self.index_buf = None;
            self.batches.clear();
            return;
        }

        self.vertex_buf = Some(
            device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("wv-bsp-vbuf"),
                contents: bytemuck::cast_slice(&data.vertices),
                usage: wgpu::BufferUsages::VERTEX,
            }),
        );
        self.index_buf = Some(
            device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("wv-bsp-ibuf"),
                contents: bytemuck::cast_slice(&data.indices),
                usage: wgpu::BufferUsages::INDEX,
            }),
        );

        let tex_views: Vec<wgpu::TextureView> = data
            .textures
            .iter()
            .map(|t| upload_rgba_texture(device, queue, t, wgpu::TextureFormat::Rgba8UnormSrgb))
            .collect();

        self.batches = data
            .batches
            .iter()
            .map(|b: &BspBatch| {
                let mat_buf = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label: Some("wv-bsp-mat-buf"),
                    contents: bytemuck::bytes_of(&BspMaterialUniform {
                        flags: [u32::from(b.is_sky), u32::from(b.is_liquid), 0, 0],
                    }),
                    usage: wgpu::BufferUsages::UNIFORM,
                });
                let bg = device.create_bind_group(&wgpu::BindGroupDescriptor {
                    label: Some("wv-bsp-mat-bg"),
                    layout: &self.material_bgl,
                    entries: &[
                        wgpu::BindGroupEntry {
                            binding: 0,
                            resource: wgpu::BindingResource::TextureView(
                                &tex_views[b.texture_index],
                            ),
                        },
                        wgpu::BindGroupEntry {
                            binding: 1,
                            resource: mat_buf.as_entire_binding(),
                        },
                    ],
                });
                UploadedBatch {
                    index_start: b.index_start,
                    index_count: b.index_count,
                    material_bg: bg,
                }
            })
            .collect();
    }

    fn ensure_depth(&mut self, slot: usize, device: &wgpu::Device, width: u32, height: u32) {
        let w = width.max(1);
        let h = height.max(1);
        if self.depth_sizes[slot] == (w, h) && self.depth_views[slot].is_some() {
            return;
        }
        let tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("wv-bsp-depth"),
            size: wgpu::Extent3d {
                width: w,
                height: h,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: Self::DEPTH_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
        });
        self.depth_views[slot] = Some(tex.create_view(&wgpu::TextureViewDescriptor::default()));
        self.depth_sizes[slot] = (w, h);
    }

    #[allow(clippy::too_many_arguments)]
    pub fn render_into(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        target_view: &wgpu::TextureView,
        width: u32,
        height: u32,
        camera: &FirstPersonCamera,
        sauce: &RenderSauce,
        time_secs: f32,
    ) {
        self.render_into_slot(
            0,
            device,
            queue,
            encoder,
            target_view,
            width,
            height,
            camera,
            sauce,
            time_secs,
        );
    }

    #[allow(clippy::too_many_arguments)]
    pub fn render_into_slot(
        &mut self,
        slot: usize,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        target_view: &wgpu::TextureView,
        width: u32,
        height: u32,
        camera: &FirstPersonCamera,
        sauce: &RenderSauce,
        time_secs: f32,
    ) {
        let slot = slot % 4;
        self.ensure_depth(slot, device, width, height);
        let Some(depth_view) = self.depth_views[slot].as_ref().cloned() else {
            return;
        };
        self.render_into_slot_with_depth(
            slot,
            queue,
            encoder,
            target_view,
            &depth_view,
            width,
            height,
            camera,
            sauce,
            time_secs,
            true,
        );
    }

    /// Renders BSP geometry into `target_view` using an externally owned `depth_view`
    /// (e.g. `HdrTarget::depth_view`) so downstream `HorizonRenderer` / `EntityRenderer`
    /// share the exact depth buffer.
    #[allow(clippy::too_many_arguments)]
    pub fn render_into_slot_with_depth(
        &mut self,
        slot: usize,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        target_view: &wgpu::TextureView,
        depth_view: &wgpu::TextureView,
        width: u32,
        height: u32,
        camera: &FirstPersonCamera,
        sauce: &RenderSauce,
        time_secs: f32,
        clear_color: bool,
    ) {
        let slot = slot % 4;
        let aspect = width.max(1) as f32 / height.max(1) as f32;
        let uniform = BspCameraUniform {
            view_proj: camera.view_proj(aspect).cols,
            eye_pos: [camera.eye.x, camera.eye.y, camera.eye.z, time_secs],
            fog_color: [0.08, 0.10, 0.15, if sauce.dark_floor { 1.0 } else { 0.0 }],
            sauce_flags: [
                sauce.color_mode.as_u32(),
                sauce.sky_mode.as_u32(),
                u32::from(sauce.overbright_glow),
                u32::from(sauce.liquid_swell),
            ],
        };
        queue.write_buffer(&self.camera_bufs[slot], 0, bytemuck::bytes_of(&uniform));

        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("wv-bsp-pass"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: target_view,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: if clear_color {
                        wgpu::LoadOp::Clear(wgpu::Color {
                            r: 0.05,
                            g: 0.06,
                            b: 0.09,
                            a: 1.0,
                        })
                    } else {
                        wgpu::LoadOp::Load
                    },
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: depth_view,
                depth_ops: Some(wgpu::Operations {
                    load: wgpu::LoadOp::Clear(1.0),
                    store: wgpu::StoreOp::Store,
                }),
                stencil_ops: None,
            }),
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });

        let global_bg = match sauce.texel_filter {
            TexelFilter::Nearest => self.global_bgs_nearest[slot].as_ref(),
            TexelFilter::Linear => self.global_bgs_linear[slot].as_ref(),
        };
        let (Some(global_bg), Some(vbuf), Some(ibuf)) =
            (global_bg, self.vertex_buf.as_ref(), self.index_buf.as_ref())
        else {
            return;
        };

        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, global_bg, &[]);
        pass.set_vertex_buffer(0, vbuf.slice(..));
        pass.set_index_buffer(ibuf.slice(..), wgpu::IndexFormat::Uint32);

        for batch in &self.batches {
            pass.set_bind_group(1, &batch.material_bg, &[]);
            pass.draw_indexed(
                batch.index_start..(batch.index_start + batch.index_count),
                0,
                0..1,
            );
        }
    }
}
