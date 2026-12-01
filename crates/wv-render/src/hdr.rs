//! Linear `Rgba16Float` HDR render target, multi-pass bloom integration, and AgX / ACES +
//! Apple EDR soft-knee tonemap composite pass.

use crate::bloom::BloomPass;
use bytemuck::{Pod, Zeroable};
use std::collections::HashMap;

pub const HDR_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
pub const HDR_DEPTH_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum TonemapMode {
    Agx,
    Aces,
}

impl TonemapMode {
    pub fn label(self) -> &'static str {
        match self {
            Self::Agx => "AgX",
            Self::Aces => "ACES",
        }
    }

    pub fn as_u32(self) -> u32 {
        match self {
            Self::Agx => 0,
            Self::Aces => 1,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct HdrConfig {
    pub tonemap: TonemapMode,
    pub exposure: f32,
    pub hdr_headroom: f32,
    pub bloom_enabled: bool,
    pub bloom_threshold: f32,
    pub bloom_knee: f32,
    pub bloom_intensity: f32,
    pub bloom_radius: f32,
}

impl Default for HdrConfig {
    fn default() -> Self {
        Self {
            tonemap: TonemapMode::Agx,
            exposure: 1.0,
            hdr_headroom: 1.0,
            bloom_enabled: true,
            bloom_threshold: 1.45,
            bloom_knee: 0.25,
            bloom_intensity: 0.14,
            bloom_radius: 1.0,
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct TonemapUniform {
    exposure: f32,
    bloom_intensity: f32,
    hdr_headroom: f32,
    tonemap_mode: u32,
    encode_srgb: u32,
    nearest_filter: u32,
    edr_output: u32,
    _pad: u32,
}

pub struct HdrTarget {
    pub size: (u32, u32),
    pub hdr_tex: wgpu::Texture,
    pub hdr_view: wgpu::TextureView,
    pub depth_tex: wgpu::Texture,
    pub depth_view: wgpu::TextureView,
    pub bloom: BloomPass,
    pub params_buf: wgpu::Buffer,
    tonemap_bg: Option<wgpu::BindGroup>,
    tonemap_bg_no_bloom: Option<wgpu::BindGroup>,
}

#[inline]
fn finite_or(v: f32, fallback: f32) -> f32 {
    if v.is_finite() { v } else { fallback }
}

impl HdrTarget {
    pub fn new(device: &wgpu::Device, queue: &wgpu::Queue, size: (u32, u32)) -> Self {
        let size = (size.0.max(1), size.1.max(1));
        let (hdr_tex, hdr_view, depth_tex, depth_view) = create_hdr_attachments(device, size);
        let mut bloom = BloomPass::new(device, queue);
        bloom.ensure_size(device, &hdr_view, size.0, size.1);
        let params_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("wv-hdr-tonemap-params"),
            size: std::mem::size_of::<TonemapUniform>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        Self {
            size,
            hdr_tex,
            hdr_view,
            depth_tex,
            depth_view,
            bloom,
            params_buf,
            tonemap_bg: None,
            tonemap_bg_no_bloom: None,
        }
    }

    pub fn resize(&mut self, device: &wgpu::Device, size: (u32, u32)) {
        let size = (size.0.max(1), size.1.max(1));
        if self.size == size {
            return;
        }
        let (hdr_tex, hdr_view, depth_tex, depth_view) = create_hdr_attachments(device, size);
        self.hdr_tex = hdr_tex;
        self.hdr_view = hdr_view;
        self.depth_tex = depth_tex;
        self.depth_view = depth_view;
        self.size = size;
        self.bloom
            .ensure_size(device, &self.hdr_view, size.0, size.1);
        self.tonemap_bg = None;
        self.tonemap_bg_no_bloom = None;
    }

    pub fn run_bloom(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        cfg: &HdrConfig,
    ) {
        if !cfg.bloom_enabled {
            return;
        }
        self.bloom
            .ensure_size(device, &self.hdr_view, self.size.0, self.size.1);
        let threshold = finite_or(cfg.bloom_threshold, 1.45).clamp(0.0, 64.0);
        let knee = finite_or(cfg.bloom_knee, 0.25).clamp(1e-4, 16.0);
        let radius = finite_or(cfg.bloom_radius, 1.0).clamp(0.0, 8.0);
        self.bloom.execute(queue, encoder, threshold, knee, radius);
    }
}

fn create_hdr_attachments(
    device: &wgpu::Device,
    size: (u32, u32),
) -> (
    wgpu::Texture,
    wgpu::TextureView,
    wgpu::Texture,
    wgpu::TextureView,
) {
    let hdr_tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("wv-hdr-color"),
        size: wgpu::Extent3d {
            width: size.0,
            height: size.1,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: HDR_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT
            | wgpu::TextureUsages::TEXTURE_BINDING
            | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let hdr_view = hdr_tex.create_view(&wgpu::TextureViewDescriptor::default());

    let depth_tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("wv-hdr-depth"),
        size: wgpu::Extent3d {
            width: size.0,
            height: size.1,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: HDR_DEPTH_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
        view_formats: &[],
    });
    let depth_view = depth_tex.create_view(&wgpu::TextureViewDescriptor::default());

    (hdr_tex, hdr_view, depth_tex, depth_view)
}

pub struct HdrTonemapper {
    shader: wgpu::ShaderModule,
    bgl: wgpu::BindGroupLayout,
    layout: wgpu::PipelineLayout,
    sampler_linear: wgpu::Sampler,
    sampler_nearest: wgpu::Sampler,
    pipelines: HashMap<(wgpu::TextureFormat, bool), wgpu::RenderPipeline>,
}

impl HdrTonemapper {
    pub fn new(device: &wgpu::Device) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("wv-hdr-tonemap-shader"),
            source: wgpu::ShaderSource::Wgsl(include_str!("hdr_tonemap.wgsl").into()),
        });

        let bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("wv-hdr-tonemap-bgl"),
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
                wgpu::BindGroupLayoutEntry {
                    binding: 4,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
            ],
        });

        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("wv-hdr-tonemap-layout"),
            bind_group_layouts: &[Some(&bgl)],
            immediate_size: 0,
        });

        let sampler_linear = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("wv-hdr-sampler-linear"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let sampler_nearest = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("wv-hdr-sampler-nearest"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Nearest,
            min_filter: wgpu::FilterMode::Nearest,
            ..Default::default()
        });

        Self {
            shader,
            bgl,
            layout,
            sampler_linear,
            sampler_nearest,
            pipelines: HashMap::new(),
        }
    }

    pub fn prepare_pipeline(
        &mut self,
        device: &wgpu::Device,
        target_format: wgpu::TextureFormat,
        alpha_blend: bool,
    ) {
        self.pipelines
            .entry((target_format, alpha_blend))
            .or_insert_with(|| {
                let blend = if alpha_blend {
                    wgpu::BlendState::ALPHA_BLENDING
                } else {
                    wgpu::BlendState::REPLACE
                };
                device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                    label: Some("wv-hdr-tonemap-pipeline"),
                    layout: Some(&self.layout),
                    vertex: wgpu::VertexState {
                        module: &self.shader,
                        entry_point: Some("vs_tonemap"),
                        compilation_options: Default::default(),
                        buffers: &[],
                    },
                    primitive: wgpu::PrimitiveState::default(),
                    depth_stencil: None,
                    multisample: wgpu::MultisampleState::default(),
                    fragment: Some(wgpu::FragmentState {
                        module: &self.shader,
                        entry_point: Some("fs_tonemap"),
                        compilation_options: Default::default(),
                        targets: &[Some(wgpu::ColorTargetState {
                            format: target_format,
                            blend: Some(blend),
                            write_mask: wgpu::ColorWrites::ALL,
                        })],
                    }),
                    multiview_mask: None,
                    cache: None,
                })
            });
    }

    #[allow(clippy::too_many_arguments)]
    pub fn update_target_uniforms(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        target: &mut HdrTarget,
        cfg: &HdrConfig,
        target_format: wgpu::TextureFormat,
        encode_srgb: bool,
        nearest_filter: bool,
    ) {
        let exposure = finite_or(cfg.exposure, 1.0).clamp(0.01, 64.0);
        let bloom_intensity = if cfg.bloom_enabled {
            finite_or(cfg.bloom_intensity, 0.14).clamp(0.0, 16.0)
        } else {
            0.0
        };
        let hdr_headroom = finite_or(cfg.hdr_headroom, 1.0).clamp(1.0, 16.0);
        let edr_output = target_format == HDR_FORMAT && hdr_headroom > 1.0;
        let uniform = TonemapUniform {
            exposure,
            bloom_intensity,
            hdr_headroom,
            tonemap_mode: cfg.tonemap.as_u32(),
            encode_srgb: u32::from(encode_srgb),
            nearest_filter: u32::from(nearest_filter),
            edr_output: u32::from(edr_output),
            _pad: 0,
        };
        queue.write_buffer(&target.params_buf, 0, bytemuck::bytes_of(&uniform));

        if target.tonemap_bg.is_none() {
            target.tonemap_bg = Some(self.create_bg(
                device,
                &target.hdr_view,
                target.bloom.bloom_view(),
                &target.params_buf,
            ));
        }
        if target.tonemap_bg_no_bloom.is_none() {
            target.tonemap_bg_no_bloom = Some(self.create_bg(
                device,
                &target.hdr_view,
                target.bloom.fallback_view(),
                &target.params_buf,
            ));
        }
    }

    fn create_bg(
        &self,
        device: &wgpu::Device,
        hdr_view: &wgpu::TextureView,
        bloom_view: &wgpu::TextureView,
        params_buf: &wgpu::Buffer,
    ) -> wgpu::BindGroup {
        device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("wv-hdr-tonemap-bg"),
            layout: &self.bgl,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(hdr_view),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(bloom_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::Sampler(&self.sampler_linear),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::Sampler(&self.sampler_nearest),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: params_buf.as_entire_binding(),
                },
            ],
        })
    }

    /// Draws the tonemapped HDR + bloom composite into an active render pass (e.g. Rune `El::effect`).
    #[allow(clippy::too_many_arguments)]
    pub fn draw_into_pass(
        &self,
        pass: &mut wgpu::RenderPass<'_>,
        target: &HdrTarget,
        target_format: wgpu::TextureFormat,
        alpha_blend: bool,
        bloom_enabled: bool,
        rect: [f32; 4],
        target_size: [u32; 2],
    ) {
        let Some(pipeline) = self.pipelines.get(&(target_format, alpha_blend)) else {
            return;
        };
        let bg = if bloom_enabled {
            target.tonemap_bg.as_ref()
        } else {
            target.tonemap_bg_no_bloom.as_ref()
        };
        let Some(bg) = bg else {
            return;
        };

        let tw = target_size[0] as f32;
        let th = target_size[1] as f32;
        let x = rect[0].clamp(0.0, tw);
        let y = rect[1].clamp(0.0, th);
        let w = rect[2].max(0.0).min(tw - x);
        let h = rect[3].max(0.0).min(th - y);
        if w < 1.0 || h < 1.0 {
            return;
        }
        pass.set_viewport(x, y, w, h, 0.0, 1.0);
        pass.set_scissor_rect(x as u32, y as u32, w as u32, h as u32);
        pass.set_pipeline(pipeline);
        pass.set_bind_group(0, bg, &[]);
        pass.draw(0..3, 0..1);
    }

    /// Standalone render pass tonemapping `hdr_target` into `dst_view`.
    #[allow(clippy::too_many_arguments)]
    pub fn render_to_view(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        hdr_target: &mut HdrTarget,
        dst_view: &wgpu::TextureView,
        dst_format: wgpu::TextureFormat,
        dst_size: (u32, u32),
        cfg: &HdrConfig,
        encode_srgb: bool,
        nearest_filter: bool,
    ) {
        hdr_target.run_bloom(device, queue, encoder, cfg);
        self.prepare_pipeline(device, dst_format, false);
        self.update_target_uniforms(
            device,
            queue,
            hdr_target,
            cfg,
            dst_format,
            encode_srgb,
            nearest_filter,
        );

        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("wv-hdr-composite-pass"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: dst_view,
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
        self.draw_into_pass(
            &mut pass,
            hdr_target,
            dst_format,
            false,
            cfg.bloom_enabled,
            [0.0, 0.0, dst_size.0.max(1) as f32, dst_size.1.max(1) as f32],
            [dst_size.0.max(1), dst_size.1.max(1)],
        );
    }
}
