@group(0) @binding(0) var reduce_g0: texture_2d<f32>;
@group(0) @binding(1) var reduce_g1: sampler;
@group(0) @binding(2) var reduce_g2: texture_storage_2d<rgba8unorm, write>;

struct reduce_T0 {
    m0: vec3<u32>,
}

struct reduce_T1 {
    m0: reduce_T0,
}

struct reduce_T2 {
    m0: f32,
}

@compute @workgroup_size(8, 8, 1)
fn reduce(@builtin(global_invocation_id) b13: vec3<u32>) {
    let r4: vec2<u32> = textureDimensions(reduce_g2);
    let r6: vec3<u32> = b13;
    let r7: vec2<u32> = r6.xy;
    let r10: u32 = r7[0u];
    let r12: u32 = r4[0u];
    let r13: bool = r10 < r12;
    let r15: u32 = r7[1u];
    let r17: u32 = r4[1u];
    let r18: bool = r15 < r17;
    let r19: bool = r13 & r18;
    if (r19) {
        let r21: vec2<f32> = vec2<f32>(r7);
        let r22: vec2<f32> = r21 + vec2<f32>(0.5f);
        let r24: vec2<f32> = vec2<f32>(r4);
        let r25: vec2<f32> = r22 / r24;
        let r31: vec2<i32> = vec2<i32>(r7);
        let r36: vec4<f32> = textureSampleLevel(reduce_g0, reduce_g1, r25, 0.0f);
        textureStore(reduce_g2, r31, r36);
    }
    return;
}

