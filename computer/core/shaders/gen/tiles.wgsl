@group(0) @binding(0) var<storage, read> tileVS_g0: array<u32>;

struct tileVS_T0 {
    m0: vec4<f32>,
    m1: u32,
}

struct tileVS_T1 {
    m0: i32,
    m1: i32,
    m2: i32,
    m3: i32,
}

struct tileVS_Out {
    @builtin(position) m0: vec4<f32>,
    @location(0) @interpolate(flat) m1: u32,
}
@vertex
fn tileVS(@builtin(vertex_index) b0: u32, @builtin(instance_index) b1: u32) -> tileVS_Out {
    let r5: u32 = tileVS_g0[0u];
    let r8: u32 = tileVS_g0[1u];
    let r9: vec2<u32> = vec2<u32>(r5, r8);
    let r13: u32 = tileVS_g0[2u];
    let r18: u32 = r5 + r13;
    let r19: u32 = r18 - 1u;
    let r21: u32 = r19 / r13;
    let r24: i32 = i32(b1);
    let r25: u32 = u32(r24);
    let r26: u32 = r25 + 4u;
    let r28: u32 = tileVS_g0[r26];
    let r30: i32 = i32(b0);
    let r31: i32 = r30 & 1i;
    let r33: i32 = r30 >> u32(1i);
    let r34: i32 = r33 & 1i;
    let r35: vec2<i32> = vec2<i32>(r31, r34);
    let r36: vec2<u32> = vec2<u32>(r35);
    let r40: u32 = r28 % r21;
    let r43: u32 = r28 / r21;
    let r44: vec2<u32> = vec2<u32>(r40, r43);
    let r46: vec2<u32> = r36 + r44;
    let r48: vec2<u32> = vec2<u32>(r13) * r46;
    let r51: vec2<f32> = vec2<f32>(r48);
    let r53: vec2<f32> = vec2<f32>(r9);
    let r54: vec2<f32> = r51 / r53;
    let r57: f32 = r54[0u];
    let r58: f32 = r57 * 2.0f;
    let r59: f32 = r58 - 1.0f;
    let r61: f32 = r54[1u];
    let r62: f32 = r61 * 2.0f;
    let r63: f32 = 1.0f - r62;
    let r64: vec4<f32> = vec4<f32>(r59, r63, 0.0f, 1.0f);
    let r67: u32 = tileVS_g0[3u];
    let r68: tileVS_T0 = tileVS_T0(r64, r67);
    return tileVS_Out(r68.m0, r68.m1);
}

struct tileVS_T2 {
    m0: vec4<f32>,
}

struct tileFS_Out {
    @location(0) m0: vec4<f32>,
}
@fragment
fn tileFS(@location(0) @interpolate(flat) r1: u32) -> tileFS_Out {
    let r2: vec4<f32> = unpack4x8unorm(r1);
    let r3: tileVS_T2 = tileVS_T2(r2);
    return tileFS_Out(r3.m0);
}

