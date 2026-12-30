struct Invocation { args: vec4f, extent: vec2u, indirect: u32, depth: u32, }
@group(0) @binding(0) var<uniform> root: Invocation;
@group(0) @binding(3) var<storage, read_write> words: array<feWord>;
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(1) var source_array: texture_2d_array<f32>;
@group(0) @binding(1) var source_cube: texture_cube<f32>;
@group(0) @binding(1) var source_volume: texture_3d<f32>;
@group(0) @binding(1) var source_cubes: texture_cube_array<f32>;
@group(0) @binding(7) var source_depth: texture_depth_2d;
@group(0) @binding(7) var source_depth_array: texture_depth_2d_array;
@group(0) @binding(9) var source_filter: sampler;
@group(0) @binding(2) var detail: texture_2d<f32>;
@group(0) @binding(2) var detail_array: texture_2d_array<f32>;
@group(0) @binding(2) var detail_cube: texture_cube<f32>;
@group(0) @binding(2) var detail_volume: texture_3d<f32>;
@group(0) @binding(2) var detail_cubes: texture_cube_array<f32>;
@group(0) @binding(8) var detail_depth: texture_depth_2d;
@group(0) @binding(8) var detail_depth_array: texture_depth_2d_array;
@group(0) @binding(10) var detail_filter: sampler;
@group(0) @binding(11) var nearest: sampler;
@group(0) @binding(4) var<storage, read> data0: array<u32>;
@group(0) @binding(5) var<storage, read> data1: array<u32>;
@group(0) @binding(6) var<storage, read> arguments: array<u32>;
fn arg4(i:u32) -> vec4f { return bitcast<vec4f>(vec4u(arguments[4u*i+0u], arguments[4u*i+1u], arguments[4u*i+2u], arguments[4u*i+3u])); }
