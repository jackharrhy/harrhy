
struct surfaceFS_T0 {
    m0: vec4<f32>,
}

struct surfaceFS_Out {
    @location(0) m0: vec4<f32>,
}
@fragment
fn surfaceFS(@location(0) r1: vec2<f32>) -> surfaceFS_Out {
    let r2: vec4<f32> = vec4<f32>(r1, 0.0f, 1.0f);
    let r3: surfaceFS_T0 = surfaceFS_T0(r2);
    return surfaceFS_Out(r3.m0);
}

