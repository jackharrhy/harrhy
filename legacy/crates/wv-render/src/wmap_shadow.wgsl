struct ShadowLightUniform {
    light_vp: mat4x4<f32>,
}

@group(0) @binding(0)
var<uniform> u_shadow: ShadowLightUniform;

struct ShadowVsIn {
    @location(0) pos: vec3<f32>,
}

@vertex
fn vs_shadow(in: ShadowVsIn) -> @builtin(position) vec4<f32> {
    return u_shadow.light_vp * vec4<f32>(in.pos, 1.0);
}
