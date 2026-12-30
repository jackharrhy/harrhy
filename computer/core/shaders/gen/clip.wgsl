@group(0) @binding(0) var vertex_g0: texture_2d<f32>;
@group(0) @binding(1) var vertex_g1: texture_2d<f32>;
@group(0) @binding(2) var vertex_g2: sampler;
@group(0) @binding(3) var vertex_g3: sampler;
@group(0) @binding(0) var vertex_g4: texture_3d<f32>;
struct vertex_T0 {
    m0: vec4<u32>,
    m1: vec4<u32>,
}

@group(0) @binding(4) var<uniform> vertex_g5: vertex_T0;
@group(0) @binding(5) var<storage, read> vertex_g6: array<u32>;
@group(0) @binding(6) var<storage, read_write> vertex_g7: array<atomic<u32>>;

struct vertex_T1 {
    m0: vec4<f32>,
    m1: vec4<f32>,
    m2: vec4<f32>,
    m3: f32,
}

struct vertex_T2 {
    m0: i32,
    m1: i32,
    m2: i32,
    m3: i32,
}

struct vertex_Out {
    @builtin(position) m0: vec4<f32>,
    @location(0) m1: vec4<f32>,
    @location(1) m2: vec4<f32>,
    @location(2) @interpolate(flat) m3: f32,
}
@vertex
fn vertex(@location(0) r1: vec4<f32>, @location(1) r2: vec4<f32>, @location(2) r3: vec4<f32>, @builtin(instance_index) b1: u32) -> vertex_Out {
    let r6: i32 = i32(b1);
    let r7: f32 = f32(r6);
    let r8: f32 = r7 / 255.0f;
    let r9: vertex_T1 = vertex_T1(r1, r2, r3, r8);
    return vertex_Out(r9.m0, r9.m1, r9.m2, r9.m3);
}

struct vertex_T3 {
    m0: vec4<f32>,
}

struct fragment_Out {
    @location(0) m0: vec4<f32>,
}
@fragment
fn fragment(@location(0) r1: vec4<f32>, @location(1) r2: vec4<f32>, @location(2) @interpolate(flat) r3: f32) -> fragment_Out {
    let r10: vec2<f32> = r1.xy;
    let r11: vec4<f32> = textureSample(vertex_g0, vertex_g2, r10);
    let r12: vec4<f32> = r2 * r11;
    let r13: vec2<f32> = r1.zw;
    let r14: vec4<f32> = textureSample(vertex_g1, vertex_g3, r13);
    let r15: vec4<f32> = r12 * r14;
    let r18: f32 = r15[3u];
    let r19: bool = r18 < r3;
    if (r19) {
        discard;
    }
    let r21: vertex_T3 = vertex_T3(r15);
    return fragment_Out(r21.m0);
}

struct volume_fragment_Out {
    @location(0) m0: vec4<f32>,
}
@fragment
fn volume_fragment(@location(0) r1: vec4<f32>, @location(1) r2: vec4<f32>, @location(2) @interpolate(flat) r3: f32) -> volume_fragment_Out {
    let r7: vec3<f32> = r1.xyz;
    let r8: vec4<f32> = textureSample(vertex_g4, vertex_g2, r7);
    let r9: vec4<f32> = r2 * r8;
    let r12: f32 = r9[3u];
    let r13: bool = r12 < r3;
    if (r13) {
        discard;
    }
    let r15: vertex_T3 = vertex_T3(r9);
    return volume_fragment_Out(r15.m0);
}

struct vertex_T4 {
    m0: vec3<u32>,
}

struct vertex_T5 {
    m0: vertex_T4,
}

@compute @workgroup_size(64, 1, 1)
fn copy_rows(@builtin(global_invocation_id) b13: vec3<u32>) {
    let r3: vec3<u32> = b13;
    let r6: u32 = r3[0u];
    let r7: u32 = r6 * 4u;
    let r11: u32 = vertex_g5.m0[3u];
    let r12: bool = r7 >= r11;
    if (r12) {
        return;
    }
    let r20: u32 = r11 - r7;
    let r21: u32 = min(r20, 4u);
    let r26: vec4<u32> = vertex_g5.m0;
    let r133: u32 = r26[0u];
    let r134: u32 = r3[2u];
    let r135: u32 = r26[2u];
    let r136: u32 = r134 * r135;
    let r137: u32 = r3[1u];
    let r138: u32 = r136 + r137;
    let r139: u32 = r26[1u];
    let r140: u32 = r138 * r139;
    let r141: u32 = r133 + r140;
    let r144: u32 = r7 + r141;
    let r30: u32 = r144 & 3u;
    let r31: u32 = r30 * 8u;
    let r35: u32 = r144 >> u32(2u);
    let r37: u32 = vertex_g6[r35];
    let r39: u32 = r37 >> u32(r31);
    let r44: u32 = r21 + r30;
    let r45: bool = r44 > 4u;
    var r132: u32;
    if (r45) {
        let r50: u32 = r35 + 1u;
        let r52: u32 = vertex_g6[r50];
        let r54: u32 = 32u - r31;
        let r55: u32 = r52 << u32(r54);
        let r56: u32 = r39 | r55;
        r132 = r56;
    } else {
        r132 = r39;
    }
    let r60: vec4<u32> = vertex_g5.m1;
    let r145: u32 = r60[0u];
    let r147: u32 = r60[2u];
    let r148: u32 = r134 * r147;
    let r150: u32 = r137 + r148;
    let r151: u32 = r60[1u];
    let r152: u32 = r150 * r151;
    let r153: u32 = r145 + r152;
    let r156: u32 = r7 + r153;
    let r64: u32 = r156 & 3u;
    let r65: u32 = r64 * 8u;
    let r68: u32 = r21 * 8u;
    let r69: u32 = 32u - r68;
    let r70: u32 = 4294967295u >> u32(r69);
    let r73: u32 = r156 >> u32(2u);
    let r77: u32 = r70 << u32(r65);
    let r80: bool = r77 == 4294967295u;
    if (r80) {
        atomicStore(&vertex_g7[r73], r132);
    } else {
        let r89: u32 = ~(r77);
        let r90: u32 = atomicAnd(&vertex_g7[r73], r89);
        let r97: u32 = r132 << u32(r65);
        let r99: u32 = r77 & r97;
        let r100: u32 = atomicOr(&vertex_g7[r73], r99);
    }
    let r105: u32 = r21 + r64;
    let r106: bool = r105 > 4u;
    if (r106) {
        let r109: u32 = 32u - r65;
        let r110: u32 = r70 >> u32(r109);
        let r114: u32 = r73 + 1u;
        let r117: u32 = ~(r110);
        let r118: u32 = atomicAnd(&vertex_g7[r114], r117);
        let r127: u32 = r132 >> u32(r109);
        let r129: u32 = r110 & r127;
        let r130: u32 = atomicOr(&vertex_g7[r114], r129);
    }
    return;
}

