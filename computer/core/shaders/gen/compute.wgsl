struct Invocation { args: vec4f, extent: vec2u, }
@group(0) @binding(0) var<uniform> root: Invocation;
@group(0) @binding(3) var feOutput: texture_storage_2d<rgba8unorm, write>;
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

fn feInside(r1: vec2<u32>, r2: vec2<u32>) -> bool {
    let r6: u32 = r1[0u];
    let r8: u32 = r2[0u];
    let r9: bool = r6 < r8;
    let r11: u32 = r1[1u];
    let r13: u32 = r2[1u];
    let r14: bool = r11 < r13;
    let r15: bool = r9 & r14;
    return r15;
}

@compute @workgroup_size(8,8)
fn feKernel(@builtin(global_invocation_id) id: vec3u) {
    if feInside(id.xy,root.extent) { textureStore(feOutput,id.xy,kernel(id.xy)); }
}
