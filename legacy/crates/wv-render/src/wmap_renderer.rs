//! Explicit 3-pass forward + 4×4 shadow atlas + world-space triplanar `.wmat` renderer.
//!
//! Designed in the textbook Sokol / SDL3-GPU style:
//! 1. **Dirty-flagged 4×4 Shadow Atlas** (`2048×2048` `Depth32Float`, `512×512`/tile, up to 16 shadow-casting lights).
//! 2. **Main Forward Triplanar Pass** into `Rgba16Float` HDR color + `Depth32Float` (`TEXTURE_BINDING`-enabled)
//!    evaluating procedural `.wmat` patterns, up to 32 lights with 4-tap PCF shadows, hemisphere ambient,
//!    distance fog, 90s sauce toggles, and Coopedit 3D overlay gizmos.
//! 3. **Lightweight Depth SSAO** (`crate::ssao::SsaoPass`) + existing HDR Bloom & AgX/ACES EDR tonemap.
//!
//! 100% portable across native Metal and `wasm32` WebGPU (`wgpu 30`).

use crate::bsp::{ColorMode, FirstPersonCamera, RenderSauce};
use crate::entities::EntityVertex;
use crate::walnut_texture_rgba;
use bytemuck::{Pod, Zeroable};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use wgpu::util::DeviceExt as _;
use wv_core::wmap::{TriplanarVertex, WorldLight, WorldLightKind, WorldMap};
use wv_core::wmat::MaterialRegistry;
use wv_core::{Mat4, Vec3};

pub const SHADOW_ATLAS_SIZE: u32 = 2048;
pub const SHADOW_TILE_SIZE: u32 = 512;
pub const SHADOW_GRID_DIM: usize = 4;
pub const MAX_SHADOW_TILES: usize = SHADOW_GRID_DIM * SHADOW_GRID_DIM;
pub const MAX_LIGHTS: usize = 32;

/// Minimum uniform buffer dynamic offset alignment guaranteed by WebGPU and Metal.
const SHADOW_UNIFORM_STRIDE: usize = 256;

/// Live Coopedit 3D visual overlay state rendered cleanly over `.wmap` geometry.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct CoopeditOverlay {
    pub hovered_brush_id: Option<u32>,
    pub hovered_face: Option<u8>,
    pub selected_brush_id: Option<u32>,
    pub face_handles: [Vec3; 6],
    pub remote_cursors: Vec<(Vec3, [f32; 3])>,
}

/// Vertex for 3D Coopedit gizmos (hovered face quad, selection wireframe, face handles, remote cursors).
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Pod, Zeroable)]
pub struct GizmoVertex {
    pub position: [f32; 3],
    pub color: [f32; 4],
}

/// Indexed 3D gizmo mesh produced from `CoopeditOverlay`.
#[derive(Clone, Debug, Default)]
pub struct GizmoMesh {
    pub vertices: Vec<GizmoVertex>,
    pub indices: Vec<u32>,
}

impl GizmoMesh {
    pub fn is_empty(&self) -> bool {
        self.indices.is_empty()
    }

    fn push_tri(&mut self, a: Vec3, b: Vec3, c: Vec3, color: [f32; 4]) {
        let base = self.vertices.len() as u32;
        for p in [a, b, c] {
            self.vertices.push(GizmoVertex {
                position: p.to_array(),
                color,
            });
        }
        self.indices.extend_from_slice(&[base, base + 1, base + 2]);
    }

    fn push_quad(&mut self, a: Vec3, b: Vec3, c: Vec3, d: Vec3, color: [f32; 4]) {
        self.push_tri(a, b, c, color);
        self.push_tri(a, c, d, color);
    }

    fn push_box(&mut self, min: Vec3, max: Vec3, color: [f32; 4]) {
        let p000 = Vec3::new(min.x, min.y, min.z);
        let p100 = Vec3::new(max.x, min.y, min.z);
        let p110 = Vec3::new(max.x, max.y, min.z);
        let p010 = Vec3::new(min.x, max.y, min.z);
        let p001 = Vec3::new(min.x, min.y, max.z);
        let p101 = Vec3::new(max.x, min.y, max.z);
        let p111 = Vec3::new(max.x, max.y, max.z);
        let p011 = Vec3::new(min.x, max.y, max.z);

        self.push_quad(p001, p101, p111, p011, color);
        self.push_quad(p000, p010, p110, p100, color);
        self.push_quad(p000, p100, p101, p001, color);
        self.push_quad(p110, p010, p011, p111, color);
        self.push_quad(p100, p110, p111, p101, color);
        self.push_quad(p010, p000, p001, p011, color);
    }

    fn push_octahedron(&mut self, center: Vec3, radius: f32, color: [f32; 4]) {
        let px = center + Vec3::new(radius, 0.0, 0.0);
        let nx = center + Vec3::new(-radius, 0.0, 0.0);
        let py = center + Vec3::new(0.0, radius, 0.0);
        let ny = center + Vec3::new(0.0, -radius, 0.0);
        let pz = center + Vec3::new(0.0, 0.0, radius);
        let nz = center + Vec3::new(0.0, 0.0, -radius);

        // Upper pyramid (+Z)
        self.push_tri(px, py, pz, color);
        self.push_tri(py, nx, pz, color);
        self.push_tri(nx, ny, pz, color);
        self.push_tri(ny, px, pz, color);
        // Lower pyramid (-Z)
        self.push_tri(py, px, nz, color);
        self.push_tri(nx, py, nz, color);
        self.push_tri(ny, nx, nz, color);
        self.push_tri(px, ny, nz, color);
    }

    fn push_wire_box(&mut self, min: Vec3, max: Vec3, thickness: f32, color: [f32; 4]) {
        let t = thickness.max(0.5);
        // 4 edges along X
        for &y in &[min.y, max.y] {
            for &z in &[min.z, max.z] {
                self.push_box(
                    Vec3::new(min.x - t, y - t, z - t),
                    Vec3::new(max.x + t, y + t, z + t),
                    color,
                );
            }
        }
        // 4 edges along Y
        for &x in &[min.x, max.x] {
            for &z in &[min.z, max.z] {
                self.push_box(
                    Vec3::new(x - t, min.y - t, z - t),
                    Vec3::new(x + t, max.y + t, z + t),
                    color,
                );
            }
        }
        // 4 edges along Z
        for &x in &[min.x, max.x] {
            for &y in &[min.y, max.y] {
                self.push_box(
                    Vec3::new(x - t, y - t, min.z - t),
                    Vec3::new(x + t, y + t, max.z + t),
                    color,
                );
            }
        }
    }
}

/// Computes the 6 face center positions `[-X, +X, -Y, +Y, -Z, +Z]` for a brush AABB.
pub fn brush_face_centers(min: Vec3, max: Vec3) -> [Vec3; 6] {
    let cx = 0.5 * (min.x + max.x);
    let cy = 0.5 * (min.y + max.y);
    let cz = 0.5 * (min.z + max.z);
    [
        Vec3::new(min.x, cy, cz),
        Vec3::new(max.x, cy, cz),
        Vec3::new(cx, min.y, cz),
        Vec3::new(cx, max.y, cz),
        Vec3::new(cx, cy, min.z),
        Vec3::new(cx, cy, max.z),
    ]
}

/// Builds the 3D Coopedit overlay gizmo mesh (hovered face highlight, selected brush wireframe,
/// 6 diegetic 3D face handles, and remote coopedit cursors).
pub fn build_coopedit_gizmo_mesh(
    overlay: &CoopeditOverlay,
    hovered_bounds: Option<(Vec3, Vec3)>,
    selected_bounds: Option<(Vec3, Vec3)>,
) -> GizmoMesh {
    let mut mesh = GizmoMesh::default();

    // 1. Hovered brush face emissive highlight quad
    if let (Some((min, max)), Some(face)) = (hovered_bounds, overlay.hovered_face) {
        let eps = 0.75;
        let col = [1.85, 1.35, 0.35, 0.36];
        match face {
            0 => {
                // -X
                let x = min.x - eps;
                mesh.push_quad(
                    Vec3::new(x, max.y, min.z),
                    Vec3::new(x, min.y, min.z),
                    Vec3::new(x, min.y, max.z),
                    Vec3::new(x, max.y, max.z),
                    col,
                );
            }
            1 => {
                // +X
                let x = max.x + eps;
                mesh.push_quad(
                    Vec3::new(x, min.y, min.z),
                    Vec3::new(x, max.y, min.z),
                    Vec3::new(x, max.y, max.z),
                    Vec3::new(x, min.y, max.z),
                    col,
                );
            }
            2 => {
                // -Y
                let y = min.y - eps;
                mesh.push_quad(
                    Vec3::new(min.x, y, min.z),
                    Vec3::new(max.x, y, min.z),
                    Vec3::new(max.x, y, max.z),
                    Vec3::new(min.x, y, max.z),
                    col,
                );
            }
            3 => {
                // +Y
                let y = max.y + eps;
                mesh.push_quad(
                    Vec3::new(max.x, y, min.z),
                    Vec3::new(min.x, y, min.z),
                    Vec3::new(min.x, y, max.z),
                    Vec3::new(max.x, y, max.z),
                    col,
                );
            }
            4 => {
                // -Z
                let z = min.z - eps;
                mesh.push_quad(
                    Vec3::new(min.x, min.y, z),
                    Vec3::new(min.x, max.y, z),
                    Vec3::new(max.x, max.y, z),
                    Vec3::new(max.x, min.y, z),
                    col,
                );
            }
            _ => {
                // +Z
                let z = max.z + eps;
                mesh.push_quad(
                    Vec3::new(min.x, min.y, z),
                    Vec3::new(max.x, min.y, z),
                    Vec3::new(max.x, max.y, z),
                    Vec3::new(min.x, max.y, z),
                    col,
                );
            }
        }
    }

    // 2. Selected brush crisp HDR wireframe outline
    if let Some((min, max)) = selected_bounds {
        mesh.push_wire_box(min, max, 1.0, [0.45, 1.55, 2.25, 0.85]);
    }

    // 3. 6 diegetic 3D face handles (when a brush is selected or hovered)
    if overlay.selected_brush_id.is_some() || overlay.hovered_brush_id.is_some() {
        let axis_colors: [[f32; 4]; 6] = [
            [1.6, 0.35, 0.35, 0.92], // -X
            [1.8, 0.45, 0.45, 0.92], // +X
            [0.35, 1.6, 0.55, 0.92], // -Y
            [0.45, 1.8, 0.65, 0.92], // +Y
            [0.35, 0.75, 1.7, 0.92], // -Z
            [0.45, 0.90, 1.9, 0.92], // +Z
        ];
        for (face_idx, &pos) in overlay.face_handles.iter().enumerate() {
            let is_hovered = overlay.hovered_face == Some(face_idx as u8);
            let color = if is_hovered {
                [2.4, 1.9, 0.45, 0.98]
            } else {
                axis_colors[face_idx]
            };
            let radius = if is_hovered { 6.5 } else { 4.5 };
            mesh.push_octahedron(pos, radius, color);
        }
    }

    // 4. Remote coopedit 3D cursors
    for &(pos, rgb) in &overlay.remote_cursors {
        let hdr_col = [rgb[0] * 1.85, rgb[1] * 1.85, rgb[2] * 1.85, 0.95];
        mesh.push_octahedron(pos, 7.5, hdr_col);
        mesh.push_box(
            pos + Vec3::new(-1.5, -1.5, 7.5),
            pos + Vec3::new(1.5, 1.5, 22.0),
            [rgb[0] * 1.4, rgb[1] * 1.4, rgb[2] * 1.4, 0.75],
        );
    }

    mesh
}

/// Returns normalized `[uv_min_x, uv_min_y, uv_size_x, uv_size_y]` for shadow atlas tile `0..16`.
pub fn shadow_tile_rect(tile: usize) -> [f32; 4] {
    let idx = tile % MAX_SHADOW_TILES;
    let col = (idx % SHADOW_GRID_DIM) as f32;
    let row = (idx / SHADOW_GRID_DIM) as f32;
    let step = 1.0 / SHADOW_GRID_DIM as f32;
    [col * step, row * step, step, step]
}

/// Returns `(x, y, width, height)` pixel viewport for shadow atlas tile `0..16`.
pub fn shadow_tile_viewport(tile: usize) -> (f32, f32, f32, f32) {
    let idx = tile % MAX_SHADOW_TILES;
    let col = (idx % SHADOW_GRID_DIM) as u32;
    let row = (idx / SHADOW_GRID_DIM) as u32;
    let ts = SHADOW_TILE_SIZE as f32;
    (col as f32 * ts, row as f32 * ts, ts, ts)
}

/// Right-handed orthographic projection mapping depth to `[0, 1]` for wgpu/WebGPU/Metal.
pub fn orthographic_rh(
    left: f32,
    right: f32,
    bottom: f32,
    top: f32,
    near: f32,
    far: f32,
) -> Mat4 {
    let rl = 1.0 / (right - left).max(1e-4);
    let tb = 1.0 / (top - bottom).max(1e-4);
    let fn_inv = 1.0 / (far - near).max(1e-4);
    Mat4 {
        cols: [
            [2.0 * rl, 0.0, 0.0, 0.0],
            [0.0, 2.0 * tb, 0.0, 0.0],
            [0.0, 0.0, -fn_inv, 0.0],
            [
                -(right + left) * rl,
                -(top + bottom) * tb,
                -near * fn_inv,
                1.0,
            ],
        ],
    }
}

fn safe_up(dir: Vec3) -> Vec3 {
    if dir.z.abs() > 0.95 {
        Vec3::new(0.0, 1.0, 0.0)
    } else {
        Vec3::UP
    }
}

/// Computes a right-handed view-projection matrix (`Z in [0, 1]`) for a shadow-casting light.
pub fn compute_light_view_proj(light: &WorldLight, scene_bounds: (Vec3, Vec3)) -> Mat4 {
    match light.kind {
        WorldLightKind::Sun => {
            let dir = if light.direction.len() > 1e-4 {
                light.direction.normalize()
            } else {
                Vec3::new(0.35, 0.25, -0.9).normalize()
            };
            let center = Vec3::new(
                0.5 * (scene_bounds.0.x + scene_bounds.1.x),
                0.5 * (scene_bounds.0.y + scene_bounds.1.y),
                0.5 * (scene_bounds.0.z + scene_bounds.1.z),
            );
            let extent = scene_bounds.1 - scene_bounds.0;
            let radius = (extent.len() * 0.55).clamp(256.0, 4096.0);
            let eye = center - dir.scale(radius * 1.5);
            let view = Mat4::look_at_rh(eye, center, safe_up(dir));
            let proj = orthographic_rh(-radius, radius, -radius, radius, 1.0, radius * 3.5);
            proj * view
        }
        WorldLightKind::Spot => {
            let dir = if light.direction.len() > 1e-4 {
                light.direction.normalize()
            } else {
                Vec3::new(0.0, 0.0, -1.0)
            };
            let far = light.range.max(32.0);
            let view = Mat4::look_at_rh(light.position, light.position + dir, safe_up(dir));
            let proj = Mat4::perspective_rh(104.0f32.to_radians(), 1.0, 4.0, far);
            proj * view
        }
        WorldLightKind::Point => {
            // Single-tile downward/oriented hemisphere frustum for indoor room lamps
            let dir = if light.direction.len() > 1e-4 {
                light.direction.normalize()
            } else {
                Vec3::new(0.0, 0.0, -1.0)
            };
            let far = light.range.max(32.0);
            let view = Mat4::look_at_rh(light.position, light.position + dir, safe_up(dir));
            let proj = Mat4::perspective_rh(118.0f32.to_radians(), 1.0, 4.0, far);
            proj * view
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct WmapCameraUniform {
    view_proj: [[f32; 4]; 4],
    eye_pos: [f32; 4],
    fog_color: [f32; 4],
    ambient_color: [f32; 4],
    sauce_flags: [u32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct GpuLight {
    pos_range: [f32; 4],
    dir_kind: [f32; 4],
    color_intensity: [f32; 4],
    shadow_rect: [f32; 4],
    light_vp: [[f32; 4]; 4],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct GpuLightBuffer {
    lights: [GpuLight; MAX_LIGHTS],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct ShadowLightSlot {
    light_vp: [[f32; 4]; 4],
    _pad: [f32; 48], // 64 + 192 = 256 bytes (exact WebGPU dynamic uniform alignment)
}

pub struct WmapRenderer {
    color_format: wgpu::TextureFormat,
    shadow_pipeline: wgpu::RenderPipeline,
    entity_shadow_pipeline: wgpu::RenderPipeline,
    shadow_buf: wgpu::Buffer,
    shadow_bg: wgpu::BindGroup,
    _shadow_tex: wgpu::Texture,
    shadow_view: wgpu::TextureView,
    walnut_tex: wgpu::Texture,
    walnut_uploaded: AtomicBool,
    shadow_tile_count: usize,
    shadow_dirty: bool,

    forward_pipeline: wgpu::RenderPipeline,
    gizmo_pipeline: wgpu::RenderPipeline,
    camera_bufs: [wgpu::Buffer; 4],
    lights_buf: wgpu::Buffer,
    forward_bgs: [wgpu::BindGroup; 4],
    gizmo_bgs: [wgpu::BindGroup; 4],

    vertex_buf: Option<wgpu::Buffer>,
    index_buf: Option<wgpu::Buffer>,
    index_count: u32,

    gizmo_vbuf: Option<wgpu::Buffer>,
    gizmo_ibuf: Option<wgpu::Buffer>,
    gizmo_index_count: u32,

    depth_sizes: [(u32, u32); 4],
    depth_views: [Option<wgpu::TextureView>; 4],

    fog_color: [f32; 3],
    ambient_color: [f32; 3],
    light_count: u32,
    brush_bounds: HashMap<u32, (Vec3, Vec3)>,
}

impl WmapRenderer {
    pub const DEPTH_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;

    pub fn new(device: &wgpu::Device, color_format: wgpu::TextureFormat) -> Self {
        let shadow_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("wv-wmap-shadow-shader"),
            source: wgpu::ShaderSource::Wgsl(include_str!("wmap_shadow.wgsl").into()),
        });

        let forward_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("wv-wmap-forward-shader"),
            source: wgpu::ShaderSource::Wgsl(include_str!("wmap_forward.wgsl").into()),
        });

        // --- 4x4 Shadow Atlas (2048x2048 Depth32Float) ---
        let shadow_tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("wv-wmap-shadow-atlas"),
            size: wgpu::Extent3d {
                width: SHADOW_ATLAS_SIZE,
                height: SHADOW_ATLAS_SIZE,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: Self::DEPTH_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let shadow_view = shadow_tex.create_view(&wgpu::TextureViewDescriptor::default());
        let shadow_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("wv-wmap-shadow-cmp-sampler"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            compare: Some(wgpu::CompareFunction::LessEqual),
            ..Default::default()
        });

        let shadow_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("wv-wmap-shadow-uniforms"),
            size: (MAX_SHADOW_TILES * SHADOW_UNIFORM_STRIDE) as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        let shadow_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("wv-wmap-shadow-bgl"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: true,
                    min_binding_size: wgpu::BufferSize::new(64),
                },
                count: None,
            }],
        });

        let shadow_bg = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("wv-wmap-shadow-bg"),
            layout: &shadow_bgl,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::Buffer(wgpu::BufferBinding {
                    buffer: &shadow_buf,
                    offset: 0,
                    size: wgpu::BufferSize::new(64),
                }),
            }],
        });

        let shadow_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("wv-wmap-shadow-layout"),
            bind_group_layouts: &[Some(&shadow_bgl)],
            immediate_size: 0,
        });

        let shadow_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("wv-wmap-shadow-pipeline"),
            layout: Some(&shadow_layout),
            vertex: wgpu::VertexState {
                module: &shadow_shader,
                entry_point: Some("vs_shadow"),
                compilation_options: wgpu::PipelineCompilationOptions::default(),
                buffers: &[Some(wgpu::VertexBufferLayout {
                    array_stride: std::mem::size_of::<TriplanarVertex>() as u64,
                    step_mode: wgpu::VertexStepMode::Vertex,
                    attributes: &[wgpu::VertexAttribute {
                        format: wgpu::VertexFormat::Float32x3,
                        offset: 0,
                        shader_location: 0,
                    }],
                })],
            },
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleList,
                front_face: wgpu::FrontFace::Ccw,
                cull_mode: Some(wgpu::Face::Back),
                ..Default::default()
            },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: Self::DEPTH_FORMAT,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::LessEqual),
                stencil: wgpu::StencilState::default(),
                bias: wgpu::DepthBiasState {
                    constant: 2,
                    slope_scale: 2.0,
                    clamp: 0.0,
                },
            }),
            multisample: wgpu::MultisampleState::default(),
            fragment: None,
            multiview_mask: None,
            cache: None,
        });

        let entity_shadow_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("wv-wmap-entity-shadow-pipeline"),
            layout: Some(&shadow_layout),
            vertex: wgpu::VertexState {
                module: &shadow_shader,
                entry_point: Some("vs_shadow"),
                compilation_options: wgpu::PipelineCompilationOptions::default(),
                buffers: &[Some(wgpu::VertexBufferLayout {
                    array_stride: std::mem::size_of::<EntityVertex>() as u64,
                    step_mode: wgpu::VertexStepMode::Vertex,
                    attributes: &[wgpu::VertexAttribute {
                        format: wgpu::VertexFormat::Float32x3,
                        offset: 0,
                        shader_location: 0,
                    }],
                })],
            },
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleList,
                front_face: wgpu::FrontFace::Ccw,
                cull_mode: None,
                ..Default::default()
            },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: Self::DEPTH_FORMAT,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::LessEqual),
                stencil: wgpu::StencilState::default(),
                bias: wgpu::DepthBiasState {
                    constant: 2,
                    slope_scale: 2.0,
                    clamp: 0.0,
                },
            }),
            multisample: wgpu::MultisampleState::default(),
            fragment: None,
            multiview_mask: None,
            cache: None,
        });

        let (walnut_w, walnut_h, _) = walnut_texture_rgba();
        let walnut_tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("wv-wmap-walnut-tex"),
            size: wgpu::Extent3d {
                width: walnut_w,
                height: walnut_h,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8UnormSrgb,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        let walnut_view = walnut_tex.create_view(&wgpu::TextureViewDescriptor::default());
        let walnut_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("wv-wmap-walnut-sampler"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::Repeat,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Linear,
            ..Default::default()
        });

        // --- Forward Triplanar Pass ---
        let forward_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("wv-wmap-forward-bgl"),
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
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Depth,
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 3,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Comparison),
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 4,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 5,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });

        let forward_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("wv-wmap-forward-layout"),
            bind_group_layouts: &[Some(&forward_bgl)],
            immediate_size: 0,
        });

        let forward_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("wv-wmap-forward-pipeline"),
            layout: Some(&forward_layout),
            vertex: wgpu::VertexState {
                module: &forward_shader,
                entry_point: Some("vs_main"),
                compilation_options: wgpu::PipelineCompilationOptions::default(),
                buffers: &[Some(wgpu::VertexBufferLayout {
                    array_stride: std::mem::size_of::<TriplanarVertex>() as u64,
                    step_mode: wgpu::VertexStepMode::Vertex,
                    attributes: &[
                        wgpu::VertexAttribute {
                            format: wgpu::VertexFormat::Float32x3,
                            offset: 0,
                            shader_location: 0,
                        },
                        wgpu::VertexAttribute {
                            format: wgpu::VertexFormat::Float32x3,
                            offset: 12,
                            shader_location: 1,
                        },
                        wgpu::VertexAttribute {
                            format: wgpu::VertexFormat::Float32x4,
                            offset: 24,
                            shader_location: 2,
                        },
                        wgpu::VertexAttribute {
                            format: wgpu::VertexFormat::Float32x3,
                            offset: 40,
                            shader_location: 3,
                        },
                        wgpu::VertexAttribute {
                            format: wgpu::VertexFormat::Float32x3,
                            offset: 52,
                            shader_location: 4,
                        },
                        wgpu::VertexAttribute {
                            format: wgpu::VertexFormat::Uint32x2,
                            offset: 64,
                            shader_location: 5,
                        },
                    ],
                })],
            },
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
                stencil: wgpu::StencilState::default(),
                bias: wgpu::DepthBiasState::default(),
            }),
            multisample: wgpu::MultisampleState::default(),
            fragment: Some(wgpu::FragmentState {
                module: &forward_shader,
                entry_point: Some("fs_main"),
                compilation_options: wgpu::PipelineCompilationOptions::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: color_format,
                    blend: Some(wgpu::BlendState::ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            multiview_mask: None,
            cache: None,
        });

        // --- Coopedit 3D Gizmo Overlay Pipeline ---
        let gizmo_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("wv-wmap-gizmo-bgl"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            }],
        });

        let gizmo_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("wv-wmap-gizmo-layout"),
            bind_group_layouts: &[Some(&gizmo_bgl)],
            immediate_size: 0,
        });

        let gizmo_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("wv-wmap-gizmo-pipeline"),
            layout: Some(&gizmo_layout),
            vertex: wgpu::VertexState {
                module: &forward_shader,
                entry_point: Some("vs_gizmo"),
                compilation_options: wgpu::PipelineCompilationOptions::default(),
                buffers: &[Some(wgpu::VertexBufferLayout {
                    array_stride: std::mem::size_of::<GizmoVertex>() as u64,
                    step_mode: wgpu::VertexStepMode::Vertex,
                    attributes: &[
                        wgpu::VertexAttribute {
                            format: wgpu::VertexFormat::Float32x3,
                            offset: 0,
                            shader_location: 0,
                        },
                        wgpu::VertexAttribute {
                            format: wgpu::VertexFormat::Float32x4,
                            offset: 12,
                            shader_location: 1,
                        },
                    ],
                })],
            },
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleList,
                front_face: wgpu::FrontFace::Ccw,
                cull_mode: None,
                ..Default::default()
            },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: Self::DEPTH_FORMAT,
                depth_write_enabled: Some(false),
                depth_compare: Some(wgpu::CompareFunction::LessEqual),
                stencil: wgpu::StencilState::default(),
                bias: wgpu::DepthBiasState::default(),
            }),
            multisample: wgpu::MultisampleState::default(),
            fragment: Some(wgpu::FragmentState {
                module: &forward_shader,
                entry_point: Some("fs_gizmo"),
                compilation_options: wgpu::PipelineCompilationOptions::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: color_format,
                    blend: Some(wgpu::BlendState::ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            multiview_mask: None,
            cache: None,
        });

        let camera_bufs = std::array::from_fn(|i| {
            device.create_buffer(&wgpu::BufferDescriptor {
                label: Some(&format!("wv-wmap-cam-slot-{i}")),
                size: std::mem::size_of::<WmapCameraUniform>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            })
        });

        let lights_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("wv-wmap-lights"),
            size: std::mem::size_of::<GpuLightBuffer>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        let forward_bgs = std::array::from_fn(|i| {
            device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some(&format!("wv-wmap-forward-bg-{i}")),
                layout: &forward_bgl,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: camera_bufs[i].as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: lights_buf.as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: wgpu::BindingResource::TextureView(&shadow_view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 3,
                        resource: wgpu::BindingResource::Sampler(&shadow_sampler),
                    },
                    wgpu::BindGroupEntry {
                        binding: 4,
                        resource: wgpu::BindingResource::TextureView(&walnut_view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 5,
                        resource: wgpu::BindingResource::Sampler(&walnut_sampler),
                    },
                ],
            })
        });

        let gizmo_bgs = std::array::from_fn(|i| {
            device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some(&format!("wv-wmap-gizmo-bg-{i}")),
                layout: &gizmo_bgl,
                entries: &[wgpu::BindGroupEntry {
                    binding: 0,
                    resource: camera_bufs[i].as_entire_binding(),
                }],
            })
        });

        Self {
            color_format,
            shadow_pipeline,
            entity_shadow_pipeline,
            shadow_buf,
            shadow_bg,
            _shadow_tex: shadow_tex,
            shadow_view,
            walnut_tex,
            walnut_uploaded: AtomicBool::new(false),
            shadow_tile_count: 0,
            shadow_dirty: true,
            forward_pipeline,
            gizmo_pipeline,
            camera_bufs,
            lights_buf,
            forward_bgs,
            gizmo_bgs,
            vertex_buf: None,
            index_buf: None,
            index_count: 0,
            gizmo_vbuf: None,
            gizmo_ibuf: None,
            gizmo_index_count: 0,
            depth_sizes: [(0, 0); 4],
            depth_views: [None, None, None, None],
            fog_color: [0.08, 0.10, 0.14],
            ambient_color: [0.18, 0.20, 0.24],
            light_count: 0,
            brush_bounds: HashMap::new(),
        }
    }

    pub fn color_format(&self) -> wgpu::TextureFormat {
        self.color_format
    }

    pub fn is_shadow_dirty(&self) -> bool {
        self.shadow_dirty
    }

    pub fn mark_shadows_dirty(&mut self) {
        self.shadow_dirty = true;
    }

    pub fn shadow_tile_count(&self) -> usize {
        self.shadow_tile_count
    }

    pub fn light_count(&self) -> u32 {
        self.light_count
    }

    pub fn index_count(&self) -> u32 {
        self.index_count
    }

    pub fn gizmo_index_count(&self) -> u32 {
        self.gizmo_index_count
    }

    pub fn slot_depth_view(&self, slot: usize) -> Option<&wgpu::TextureView> {
        self.depth_views[slot % 4].as_ref()
    }

    pub fn lights_buf(&self) -> &wgpu::Buffer {
        &self.lights_buf
    }

    pub fn shadow_view(&self) -> &wgpu::TextureView {
        &self.shadow_view
    }

    fn ensure_walnut_uploaded(&self, queue: &wgpu::Queue) {
        if self.walnut_uploaded.swap(true, Ordering::Relaxed) {
            return;
        }
        let (w, h, rgba) = walnut_texture_rgba();
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &self.walnut_tex,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            rgba,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(w * 4),
                rows_per_image: Some(h),
            },
            wgpu::Extent3d {
                width: w,
                height: h,
                depth_or_array_layers: 1,
            },
        );
    }

    /// Uploads a `.wmap`'s world-space triplanar geometry and lights, marking the 4×4 shadow atlas dirty.
    pub fn upload_wmap(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        map: &WorldMap,
        materials: &MaterialRegistry,
    ) {
        let mesh = map.build_triplanar_mesh(materials);
        if mesh.indices.is_empty() {
            self.vertex_buf = None;
            self.index_buf = None;
            self.index_count = 0;
        } else {
            self.vertex_buf = Some(device.create_buffer_init(
                &wgpu::util::BufferInitDescriptor {
                    label: Some("wv-wmap-vb"),
                    contents: bytemuck::cast_slice(&mesh.vertices),
                    usage: wgpu::BufferUsages::VERTEX,
                },
            ));
            self.index_buf = Some(device.create_buffer_init(
                &wgpu::util::BufferInitDescriptor {
                    label: Some("wv-wmap-ib"),
                    contents: bytemuck::cast_slice(&mesh.indices),
                    usage: wgpu::BufferUsages::INDEX,
                },
            ));
            self.index_count = mesh.indices.len() as u32;
        }

        // Compute scene bounds & cache brush AABBs for Coopedit gizmos
        self.brush_bounds.clear();
        let mut smin = Vec3::new(f32::INFINITY, f32::INFINITY, f32::INFINITY);
        let mut smax = Vec3::new(f32::NEG_INFINITY, f32::NEG_INFINITY, f32::NEG_INFINITY);
        for brush in &map.brushes {
            let bb = brush.aabb();
            self.brush_bounds.insert(brush.id, (bb.min, bb.max));
            smin.x = smin.x.min(bb.min.x);
            smin.y = smin.y.min(bb.min.y);
            smin.z = smin.z.min(bb.min.z);
            smax.x = smax.x.max(bb.max.x);
            smax.y = smax.y.max(bb.max.y);
            smax.z = smax.z.max(bb.max.z);
        }
        let scene_bounds = if smin.x.is_finite() {
            (smin, smax)
        } else {
            (Vec3::new(-512.0, -512.0, -64.0), Vec3::new(512.0, 512.0, 256.0))
        };

        // Pack up to 32 lights and assign up to 16 shadow atlas tiles
        let mut light_buf = GpuLightBuffer::zeroed();
        let mut shadow_slots = [ShadowLightSlot::zeroed(); MAX_SHADOW_TILES];
        let mut next_tile = 0usize;
        let count = map.lights.len().min(MAX_LIGHTS);

        for (i, light) in map.lights.iter().take(count).enumerate() {
            let kind_f = match light.kind {
                WorldLightKind::Sun => 0.0,
                WorldLightKind::Point => 1.0,
                WorldLightKind::Spot => 2.0,
            };
            let dir = if light.direction.len() > 1e-4 {
                light.direction.normalize()
            } else {
                Vec3::new(0.0, 0.0, -1.0)
            };

            let (shadow_rect, light_vp) = if light.cast_shadow && next_tile < MAX_SHADOW_TILES {
                let vp = compute_light_view_proj(light, scene_bounds);
                shadow_slots[next_tile].light_vp = vp.cols;
                let rect = shadow_tile_rect(next_tile);
                next_tile += 1;
                (rect, vp.cols)
            } else {
                ([0.0; 4], [[0.0; 4]; 4])
            };

            light_buf.lights[i] = GpuLight {
                pos_range: [light.position.x, light.position.y, light.position.z, light.range],
                dir_kind: [dir.x, dir.y, dir.z, kind_f],
                color_intensity: [
                    light.color[0],
                    light.color[1],
                    light.color[2],
                    light.intensity,
                ],
                shadow_rect,
                light_vp,
            };
        }

        queue.write_buffer(&self.lights_buf, 0, bytemuck::bytes_of(&light_buf));
        queue.write_buffer(&self.shadow_buf, 0, bytemuck::cast_slice(&shadow_slots));

        self.fog_color = map.fog_color;
        self.ambient_color = map.ambient_color;
        self.light_count = count as u32;
        self.shadow_tile_count = next_tile;
        self.shadow_dirty = true;
    }

    /// Updates the dynamic Coopedit 3D overlay gizmo buffers (zero impact on shadow atlas).
    pub fn set_coopedit_overlay(&mut self, device: &wgpu::Device, overlay: &CoopeditOverlay) {
        let hovered_bounds = overlay
            .hovered_brush_id
            .and_then(|id| self.brush_bounds.get(&id).copied());
        let selected_bounds = overlay
            .selected_brush_id
            .and_then(|id| self.brush_bounds.get(&id).copied());
        let gizmo = build_coopedit_gizmo_mesh(overlay, hovered_bounds, selected_bounds);
        if gizmo.is_empty() {
            self.gizmo_vbuf = None;
            self.gizmo_ibuf = None;
            self.gizmo_index_count = 0;
            return;
        }
        self.gizmo_vbuf = Some(device.create_buffer_init(
            &wgpu::util::BufferInitDescriptor {
                label: Some("wv-wmap-gizmo-vb"),
                contents: bytemuck::cast_slice(&gizmo.vertices),
                usage: wgpu::BufferUsages::VERTEX,
            },
        ));
        self.gizmo_ibuf = Some(device.create_buffer_init(
            &wgpu::util::BufferInitDescriptor {
                label: Some("wv-wmap-gizmo-ib"),
                contents: bytemuck::cast_slice(&gizmo.indices),
                usage: wgpu::BufferUsages::INDEX,
            },
        ));
        self.gizmo_index_count = gizmo.indices.len() as u32;
    }

    /// Renders all shadow-casting light tiles into the `2048×2048` 4×4 shadow atlas if dirty.
    /// Returns `true` if the shadow pass actually executed, `false` when skipped (0 ms cost).
    pub fn update_shadow_atlas(&mut self, encoder: &mut wgpu::CommandEncoder) -> bool {
        self.update_shadow_atlas_with_entities(encoder, None)
    }

    /// Renders world brushes AND optional opaque entity meshes into the 4×4 shadow atlas.
    /// When `entity_shadow` is `Some`, the atlas refreshes each frame so moving balls, cues,
    /// and pawns cast live shadows onto the felt and hardwood floor.
    pub fn update_shadow_atlas_with_entities(
        &mut self,
        encoder: &mut wgpu::CommandEncoder,
        entity_shadow: Option<(&wgpu::Buffer, &wgpu::Buffer, u32)>,
    ) -> bool {
        let has_entities = entity_shadow.is_some_and(|(_, _, count)| count > 0);
        if !self.shadow_dirty && !has_entities {
            return false;
        }
        self.shadow_dirty = false;

        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("wv-wmap-shadow-atlas-pass"),
            color_attachments: &[],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: &self.shadow_view,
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

        if self.shadow_tile_count == 0 {
            return true;
        }

        if let (Some(vbuf), Some(ibuf)) = (self.vertex_buf.as_ref(), self.index_buf.as_ref())
            && self.index_count > 0
        {
            pass.set_pipeline(&self.shadow_pipeline);
            pass.set_vertex_buffer(0, vbuf.slice(..));
            pass.set_index_buffer(ibuf.slice(..), wgpu::IndexFormat::Uint32);

            for tile in 0..self.shadow_tile_count {
                let (vx, vy, vw, vh) = shadow_tile_viewport(tile);
                let dyn_offset = (tile * SHADOW_UNIFORM_STRIDE) as u32;
                pass.set_viewport(vx, vy, vw, vh, 0.0, 1.0);
                pass.set_scissor_rect(vx as u32, vy as u32, vw as u32, vh as u32);
                pass.set_bind_group(0, &self.shadow_bg, &[dyn_offset]);
                pass.draw_indexed(0..self.index_count, 0, 0..1);
            }
        }

        if let Some((evbuf, eibuf, ecount)) = entity_shadow
            && ecount > 0
        {
            pass.set_pipeline(&self.entity_shadow_pipeline);
            pass.set_vertex_buffer(0, evbuf.slice(..));
            pass.set_index_buffer(eibuf.slice(..), wgpu::IndexFormat::Uint32);

            for tile in 0..self.shadow_tile_count {
                let (vx, vy, vw, vh) = shadow_tile_viewport(tile);
                let dyn_offset = (tile * SHADOW_UNIFORM_STRIDE) as u32;
                pass.set_viewport(vx, vy, vw, vh, 0.0, 1.0);
                pass.set_scissor_rect(vx as u32, vy as u32, vw as u32, vh as u32);
                pass.set_bind_group(0, &self.shadow_bg, &[dyn_offset]);
                pass.draw_indexed(0..ecount, 0, 0..1);
            }
        }

        true
    }

    fn ensure_depth(&mut self, slot: usize, device: &wgpu::Device, width: u32, height: u32) {
        let w = width.max(1);
        let h = height.max(1);
        if self.depth_sizes[slot] == (w, h) && self.depth_views[slot].is_some() {
            return;
        }
        let tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some(&format!("wv-wmap-depth-{slot}")),
            size: wgpu::Extent3d {
                width: w,
                height: h,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: Self::DEPTH_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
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

    /// Renders the `.wmap` forward triplanar pass + Coopedit overlay gizmos into `target_view`
    /// using an externally owned `depth_view` (e.g. `HdrTarget::depth_view` for downstream
    /// `SsaoPass`, `HorizonRenderer`, and `EntityRenderer`).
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
        self.render_into_slot_with_depth_and_entities(
            slot,
            queue,
            encoder,
            target_view,
            depth_view,
            width,
            height,
            camera,
            sauce,
            time_secs,
            clear_color,
            None,
        );
    }

    /// Same as `render_into_slot_with_depth`, also drawing opaque entity meshes into the 4×4 shadow atlas.
    #[allow(clippy::too_many_arguments)]
    pub fn render_into_slot_with_depth_and_entities(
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
        entity_shadow: Option<(&wgpu::Buffer, &wgpu::Buffer, u32)>,
    ) {
        self.ensure_walnut_uploaded(queue);
        // Pass 1: Update 4x4 shadow atlas (includes world brushes + opaque entities)
        self.update_shadow_atlas_with_entities(encoder, entity_shadow);

        let slot = slot % 4;
        let aspect = width.max(1) as f32 / height.max(1) as f32;
        let color_mode = match sauce.color_mode {
            ColorMode::TrueColor => 0,
            ColorMode::Rgb565Bayer => 1,
            ColorMode::QuakeBandsBayer => 2,
        };
        let uniform = WmapCameraUniform {
            view_proj: camera.view_proj(aspect).cols,
            eye_pos: [camera.eye.x, camera.eye.y, camera.eye.z, time_secs],
            fog_color: [
                self.fog_color[0],
                self.fog_color[1],
                self.fog_color[2],
                if sauce.dark_floor { 1.0 } else { 0.0 },
            ],
            ambient_color: [
                self.ambient_color[0],
                self.ambient_color[1],
                self.ambient_color[2],
                self.light_count as f32,
            ],
            sauce_flags: [
                color_mode,
                sauce.sky_mode.as_u32(),
                u32::from(sauce.overbright_glow),
                u32::from(sauce.liquid_swell),
            ],
        };
        queue.write_buffer(&self.camera_bufs[slot], 0, bytemuck::bytes_of(&uniform));

        // Pass 2: Main Forward Triplanar Pass + Coopedit Gizmos
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("wv-wmap-forward-pass"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: target_view,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: if clear_color {
                        wgpu::LoadOp::Clear(wgpu::Color {
                            r: f64::from(self.fog_color[0]) * 0.45,
                            g: f64::from(self.fog_color[1]) * 0.45,
                            b: f64::from(self.fog_color[2]) * 0.45,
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

        if let (Some(vbuf), Some(ibuf)) = (self.vertex_buf.as_ref(), self.index_buf.as_ref())
            && self.index_count > 0
        {
            pass.set_pipeline(&self.forward_pipeline);
            pass.set_bind_group(0, &self.forward_bgs[slot], &[]);
            pass.set_vertex_buffer(0, vbuf.slice(..));
            pass.set_index_buffer(ibuf.slice(..), wgpu::IndexFormat::Uint32);
            pass.draw_indexed(0..self.index_count, 0, 0..1);
        }

        if let (Some(gvbuf), Some(gibuf)) = (self.gizmo_vbuf.as_ref(), self.gizmo_ibuf.as_ref())
            && self.gizmo_index_count > 0
        {
            pass.set_pipeline(&self.gizmo_pipeline);
            pass.set_bind_group(0, &self.gizmo_bgs[slot], &[]);
            pass.set_vertex_buffer(0, gvbuf.slice(..));
            pass.set_index_buffer(gibuf.slice(..), wgpu::IndexFormat::Uint32);
            pass.draw_indexed(0..self.gizmo_index_count, 0, 0..1);
        }
    }
}
