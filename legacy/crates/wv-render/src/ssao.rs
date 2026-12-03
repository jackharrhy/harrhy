//! Lightweight screen-space hemisphere depth-buffer SSAO pass.
//!
//! Reads a `Depth32Float` depth buffer (`TEXTURE_BINDING`), evaluates 10 deterministic
//! Vogel-spiral hemisphere samples with bilateral depth edge falloff, and composites
//! multiplicatively onto the linear `Rgba16Float` HDR target before bloom + tonemap.
//! 100% portable across native Metal and `wasm32` WebGPU.

use crate::hdr::HDR_FORMAT;
use bytemuck::{Pod, Zeroable};
use wv_core::Mat4;

/// Configurable parameters for the lightweight depth-buffer SSAO pass.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SsaoConfig {
    pub enabled: bool,
    /// Multiplicative darkening strength in `[0.0, 1.5]`.
    pub strength: f32,
    /// World-space hemisphere sampling radius in Quake units (`32 units = 1 m`).
    pub radius: f32,
    /// View-space depth bias to prevent self-occlusion on flat faces.
    pub bias: f32,
}

impl Default for SsaoConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            strength: 0.65,
            radius: 18.0,
            bias: 0.45,
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct SsaoUniform {
    inv_proj: [[f32; 4]; 4],
    proj: [[f32; 4]; 4],
    params: [f32; 4], // x = strength, y = radius, z = bias, w = 1.0 / width
    screen: [f32; 4], // x = width, y = height, z = 1.0 / height, w = 0.0
}

pub struct SsaoPass {
    color_format: wgpu::TextureFormat,
    bgl: wgpu::BindGroupLayout,
    pipeline: wgpu::RenderPipeline,
    params_bufs: [wgpu::Buffer; 4],
}

impl SsaoPass {
    /// Creates an SSAO pass targeting `HDR_FORMAT` (`Rgba16Float`).
    pub fn new_hdr(device: &wgpu::Device) -> Self {
        Self::new(device, HDR_FORMAT)
    }

    /// Creates an SSAO pass targeting any blendable color format (typically `Rgba16Float`).
    pub fn new(device: &wgpu::Device, color_format: wgpu::TextureFormat) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("wv-ssao-shader"),
            source: wgpu::ShaderSource::Wgsl(include_str!("ssao.wgsl").into()),
        });

        let bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("wv-ssao-bgl"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Depth,
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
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
            label: Some("wv-ssao-layout"),
            bind_group_layouts: &[Some(&bgl)],
            immediate_size: 0,
        });

        // Multiplicative blend onto the existing HDR color buffer: dst.rgb = dst.rgb * ao
        let multiply_blend = wgpu::BlendState {
            color: wgpu::BlendComponent {
                src_factor: wgpu::BlendFactor::Zero,
                dst_factor: wgpu::BlendFactor::Src,
                operation: wgpu::BlendOperation::Add,
            },
            alpha: wgpu::BlendComponent {
                src_factor: wgpu::BlendFactor::Zero,
                dst_factor: wgpu::BlendFactor::One,
                operation: wgpu::BlendOperation::Add,
            },
        };

        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("wv-ssao-pipeline"),
            layout: Some(&layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_ssao"),
                compilation_options: wgpu::PipelineCompilationOptions::default(),
                buffers: &[],
            },
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_ssao"),
                compilation_options: wgpu::PipelineCompilationOptions::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: color_format,
                    blend: Some(multiply_blend),
                    write_mask: wgpu::ColorWrites::COLOR,
                })],
            }),
            multiview_mask: None,
            cache: None,
        });

        let params_bufs = std::array::from_fn(|i| {
            device.create_buffer(&wgpu::BufferDescriptor {
                label: Some(&format!("wv-ssao-params-{i}")),
                size: std::mem::size_of::<SsaoUniform>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            })
        });

        Self {
            color_format,
            bgl,
            pipeline,
            params_bufs,
        }
    }

    pub fn color_format(&self) -> wgpu::TextureFormat {
        self.color_format
    }

    /// Executes the SSAO pass for viewport slot 0.
    #[allow(clippy::too_many_arguments)]
    pub fn execute(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        target_view: &wgpu::TextureView,
        depth_view: &wgpu::TextureView,
        width: u32,
        height: u32,
        proj: Mat4,
        cfg: &SsaoConfig,
    ) {
        self.execute_slot(
            0,
            device,
            queue,
            encoder,
            target_view,
            depth_view,
            width,
            height,
            proj,
            cfg,
        );
    }

    /// Executes the SSAO pass for the given viewport slot (`0..4`), compositing
    /// multiplicatively onto `target_view` using `depth_view`.
    #[allow(clippy::too_many_arguments)]
    pub fn execute_slot(
        &self,
        slot: usize,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        target_view: &wgpu::TextureView,
        depth_view: &wgpu::TextureView,
        width: u32,
        height: u32,
        proj: Mat4,
        cfg: &SsaoConfig,
    ) {
        if !cfg.enabled || !cfg.strength.is_finite() || cfg.strength <= 1e-4 {
            return;
        }
        let slot = slot % 4;
        let w = width.max(1);
        let h = height.max(1);
        let inv_proj = invert_mat4(proj);

        let strength = cfg.strength.clamp(0.0, 2.0);
        let radius = if cfg.radius.is_finite() {
            cfg.radius.clamp(1.0, 256.0)
        } else {
            18.0
        };
        let bias = if cfg.bias.is_finite() {
            cfg.bias.clamp(0.01, 16.0)
        } else {
            0.45
        };

        let uniform = SsaoUniform {
            inv_proj: inv_proj.cols,
            proj: proj.cols,
            params: [strength, radius, bias, 1.0 / w as f32],
            screen: [w as f32, h as f32, 1.0 / h as f32, 0.0],
        };
        queue.write_buffer(&self.params_bufs[slot], 0, bytemuck::bytes_of(&uniform));

        let bg = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("wv-ssao-bg"),
            layout: &self.bgl,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(depth_view),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: self.params_bufs[slot].as_entire_binding(),
                },
            ],
        });

        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("wv-ssao-pass"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: target_view,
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

        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &bg, &[]);
        pass.draw(0..3, 0..1);
    }
}

/// Computes the inverse of a column-major 4×4 matrix via Gauss-Jordan elimination.
/// Returns the identity matrix if the input is singular.
pub fn invert_mat4(m: Mat4) -> Mat4 {
    // Convert column-major `m.cols[c][r]` into row-major augmented `[A | I]`.
    let mut a = [[0.0f64; 8]; 4];
    for (r, row) in a.iter_mut().enumerate() {
        for (c, col) in m.cols.iter().enumerate() {
            row[c] = f64::from(col[r]);
        }
        row[4 + r] = 1.0;
    }

    for col in 0..4 {
        let mut pivot_row = col;
        let mut max_val = a[col][col].abs();
        for (r, row) in a.iter().enumerate().skip(col + 1) {
            let v = row[col].abs();
            if v > max_val {
                max_val = v;
                pivot_row = r;
            }
        }
        if max_val < 1e-12 {
            return Mat4 {
                cols: [
                    [1.0, 0.0, 0.0, 0.0],
                    [0.0, 1.0, 0.0, 0.0],
                    [0.0, 0.0, 1.0, 0.0],
                    [0.0, 0.0, 0.0, 1.0],
                ],
            };
        }
        if pivot_row != col {
            a.swap(col, pivot_row);
        }
        let inv_pivot = 1.0 / a[col][col];
        for cell in &mut a[col] {
            *cell *= inv_pivot;
        }
        for r in 0..4 {
            if r == col {
                continue;
            }
            let factor = a[r][col];
            if factor.abs() > 0.0 {
                let pivot_copy = a[col];
                for (dst, src) in a[r].iter_mut().zip(pivot_copy.iter()) {
                    *dst -= factor * src;
                }
            }
        }
    }

    let mut cols = [[0.0f32; 4]; 4];
    for (c, col_out) in cols.iter_mut().enumerate() {
        for (r, cell) in col_out.iter_mut().enumerate() {
            *cell = a[r][4 + c] as f32;
        }
    }
    Mat4 { cols }
}
