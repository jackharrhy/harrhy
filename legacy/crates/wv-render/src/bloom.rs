//! Multi-pass `Rgba16Float` emissive bloom pyramid (Karis prefilter + 13-tap downsample +
//! 9-tap additive tent upsample).

use bytemuck::{Pod, Zeroable};

pub const MAX_BLOOM_MIPS: usize = 5;
pub const BLOOM_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct BloomParams {
    texel_size: [f32; 2],
    threshold: f32,
    knee: f32,
    filter_radius: f32,
    _pad: [f32; 3],
}

struct BloomMip {
    size: (u32, u32),
    view: wgpu::TextureView,
    bg_down: wgpu::BindGroup,
    bg_up: wgpu::BindGroup,
    down_params_buf: wgpu::Buffer,
    up_params_buf: wgpu::Buffer,
}

pub struct BloomPass {
    bgl: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    prefilter_pipeline: wgpu::RenderPipeline,
    downsample_pipeline: wgpu::RenderPipeline,
    upsample_pipeline: wgpu::RenderPipeline,
    mips: Vec<BloomMip>,
    scene_size: (u32, u32),
    fallback_black_view: wgpu::TextureView,
}

impl BloomPass {
    pub fn new(device: &wgpu::Device, queue: &wgpu::Queue) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("wv-bloom-shader"),
            source: wgpu::ShaderSource::Wgsl(include_str!("bloom.wgsl").into()),
        });

        let bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("wv-bloom-bgl"),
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
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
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
            label: Some("wv-bloom-layout"),
            bind_group_layouts: &[Some(&bgl)],
            immediate_size: 0,
        });

        let make_pipeline = |label: &str, entry: &str, blend: wgpu::BlendState| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(label),
                layout: Some(&layout),
                vertex: wgpu::VertexState {
                    module: &shader,
                    entry_point: Some("vs_fullscreen"),
                    compilation_options: Default::default(),
                    buffers: &[],
                },
                primitive: wgpu::PrimitiveState::default(),
                depth_stencil: None,
                multisample: wgpu::MultisampleState::default(),
                fragment: Some(wgpu::FragmentState {
                    module: &shader,
                    entry_point: Some(entry),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format: BLOOM_FORMAT,
                        blend: Some(blend),
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                }),
                multiview_mask: None,
                cache: None,
            })
        };

        let additive = wgpu::BlendState {
            color: wgpu::BlendComponent {
                src_factor: wgpu::BlendFactor::One,
                dst_factor: wgpu::BlendFactor::One,
                operation: wgpu::BlendOperation::Add,
            },
            alpha: wgpu::BlendComponent {
                src_factor: wgpu::BlendFactor::One,
                dst_factor: wgpu::BlendFactor::One,
                operation: wgpu::BlendOperation::Add,
            },
        };

        let prefilter_pipeline = make_pipeline(
            "wv-bloom-prefilter",
            "fs_prefilter_downsample",
            wgpu::BlendState::REPLACE,
        );
        let downsample_pipeline = make_pipeline(
            "wv-bloom-downsample",
            "fs_downsample",
            wgpu::BlendState::REPLACE,
        );
        let upsample_pipeline = make_pipeline("wv-bloom-upsample", "fs_upsample", additive);

        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("wv-bloom-sampler"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });

        let black_tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("wv-bloom-black"),
            size: wgpu::Extent3d {
                width: 1,
                height: 1,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: BLOOM_FORMAT,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        queue.write_texture(
            black_tex.as_image_copy(),
            &[0u8; 8],
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(8),
                rows_per_image: Some(1),
            },
            wgpu::Extent3d {
                width: 1,
                height: 1,
                depth_or_array_layers: 1,
            },
        );
        let fallback_black_view = black_tex.create_view(&wgpu::TextureViewDescriptor::default());

        Self {
            bgl,
            sampler,
            prefilter_pipeline,
            downsample_pipeline,
            upsample_pipeline,
            mips: Vec::new(),
            scene_size: (0, 0),
            fallback_black_view,
        }
    }

    pub fn ensure_size(
        &mut self,
        device: &wgpu::Device,
        hdr_view: &wgpu::TextureView,
        width: u32,
        height: u32,
    ) {
        let size = (width.max(1), height.max(1));
        if self.scene_size == size && !self.mips.is_empty() {
            return;
        }
        self.scene_size = size;
        self.mips.clear();

        let mut mw = (size.0 / 2).max(1);
        let mut mh = (size.1 / 2).max(1);
        let prev_view: &wgpu::TextureView = hdr_view;

        // Allocate textures & views first so bind groups can borrow them cleanly.
        let mut views = Vec::with_capacity(MAX_BLOOM_MIPS);
        let mut sizes = Vec::with_capacity(MAX_BLOOM_MIPS);
        let mut down_params_bufs = Vec::with_capacity(MAX_BLOOM_MIPS);
        let mut up_params_bufs = Vec::with_capacity(MAX_BLOOM_MIPS);

        for i in 0..MAX_BLOOM_MIPS {
            let tex = device.create_texture(&wgpu::TextureDescriptor {
                label: Some("wv-bloom-mip"),
                size: wgpu::Extent3d {
                    width: mw,
                    height: mh,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: BLOOM_FORMAT,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                    | wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            });
            views.push(tex.create_view(&wgpu::TextureViewDescriptor::default()));
            sizes.push((mw, mh));
            down_params_bufs.push(device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("wv-bloom-down-params"),
                size: std::mem::size_of::<BloomParams>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            }));
            up_params_bufs.push(device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("wv-bloom-up-params"),
                size: std::mem::size_of::<BloomParams>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            }));

            if i + 1 < MAX_BLOOM_MIPS && (mw > 2 || mh > 2) {
                mw = (mw / 2).max(1);
                mh = (mh / 2).max(1);
            } else {
                break;
            }
        }

        for i in 0..views.len() {
            let src_view = if i == 0 { prev_view } else { &views[i - 1] };
            let bg_down = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("wv-bloom-down-bg"),
                layout: &self.bgl,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(src_view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::Sampler(&self.sampler),
                    },
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: down_params_bufs[i].as_entire_binding(),
                    },
                ],
            });
            let bg_up = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("wv-bloom-up-bg"),
                layout: &self.bgl,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(&views[i]),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::Sampler(&self.sampler),
                    },
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: up_params_bufs[i].as_entire_binding(),
                    },
                ],
            });
            let _ = prev_view;
            self.mips.push(BloomMip {
                size: sizes[i],
                view: views[i].clone(),
                bg_down,
                bg_up,
                down_params_buf: down_params_bufs[i].clone(),
                up_params_buf: up_params_bufs[i].clone(),
            });
        }
    }

    pub fn bloom_view(&self) -> &wgpu::TextureView {
        self.mips
            .first()
            .map(|m| &m.view)
            .unwrap_or(&self.fallback_black_view)
    }

    pub fn fallback_view(&self) -> &wgpu::TextureView {
        &self.fallback_black_view
    }

    pub fn execute(
        &self,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        threshold: f32,
        knee: f32,
        filter_radius: f32,
    ) {
        if self.mips.is_empty() {
            return;
        }
        let threshold = if threshold.is_finite() {
            threshold.clamp(0.0, 64.0)
        } else {
            1.45
        };
        let knee = if knee.is_finite() {
            knee.clamp(1e-4, 16.0)
        } else {
            0.25
        };
        let filter_radius = if filter_radius.is_finite() {
            filter_radius.clamp(0.0, 8.0)
        } else {
            1.0
        };

        // 1. Prefilter + Downsample chain (uses dedicated `down_params_buf` / `bg_down`)
        for (i, mip) in self.mips.iter().enumerate() {
            let src_size = if i == 0 {
                self.scene_size
            } else {
                self.mips[i - 1].size
            };
            let params = BloomParams {
                texel_size: [
                    1.0 / src_size.0.max(1) as f32,
                    1.0 / src_size.1.max(1) as f32,
                ],
                threshold,
                knee,
                filter_radius,
                _pad: [0.0; 3],
            };
            queue.write_buffer(&mip.down_params_buf, 0, bytemuck::bytes_of(&params));

            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("wv-bloom-down-pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &mip.view,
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
            pass.set_pipeline(if i == 0 {
                &self.prefilter_pipeline
            } else {
                &self.downsample_pipeline
            });
            pass.set_bind_group(0, &mip.bg_down, &[]);
            pass.draw(0..3, 0..1);
        }

        // 2. Additive Tent Upsample chain (uses dedicated `up_params_buf` / `bg_up`)
        for i in (1..self.mips.len()).rev() {
            let src = &self.mips[i];
            let dst = &self.mips[i - 1];
            let params = BloomParams {
                texel_size: [
                    1.0 / src.size.0.max(1) as f32,
                    1.0 / src.size.1.max(1) as f32,
                ],
                threshold,
                knee,
                filter_radius,
                _pad: [0.0; 3],
            };
            queue.write_buffer(&src.up_params_buf, 0, bytemuck::bytes_of(&params));

            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("wv-bloom-up-pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &dst.view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Load,
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_pipeline(&self.upsample_pipeline);
            pass.set_bind_group(0, &src.bg_up, &[]);
            pass.draw(0..3, 0..1);
        }
    }
}
