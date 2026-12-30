var<workgroup> feTile5: array<atomic<u32>,16>;
@group(1) @binding(1) var linearWorld_g0: texture_2d<f32>;
@group(2) @binding(0) var linearWorld_g1: sampler;
@group(0) @binding(0) var linearWorld_g2: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> linearWorld_g3: array<atomic<u32>>;
struct linearWorld_T0 {
    @align(16) m0: u32,
    m1: u32,
    m2: u32,
    m3: u32,
    m4: f32,
    m5: f32,
    m6: f32,
    m7: f32,
    m8: f32,
    m9: f32,
    m10: f32,
    m11: f32,
    m12: f32,
    m13: f32,
    m14: f32,
    m15: f32,
    m16: f32,
    m17: f32,
    m18: f32,
    m19: f32,
}

@group(0) @binding(2) var<uniform> linearWorld_g4: linearWorld_T0;
@group(0) @binding(3) var<storage, read> linearWorld_g6: array<f32>;
@group(0) @binding(4) var linearWorld_g7: texture_2d<f32>;
@group(0) @binding(5) var linearWorld_g8: sampler;
@group(0) @binding(6) var linearWorld_g9: texture_depth_2d;
@group(0) @binding(7) var linearWorld_g10: texture_2d<f32>;
@group(0) @binding(8) var linearWorld_g11: texture_depth_multisampled_2d;
@group(0) @binding(9) var linearWorld_g12: texture_multisampled_2d<f32>;

struct linearWorld_T1 {
    m0: vec4<f32>,
}

struct linearWorld_Out {
    @location(0) m0: vec4<f32>,
}
@fragment
fn linearWorld(@location(0) r1: vec2<f32>, @location(1) r2: vec4<f32>) -> linearWorld_Out {
    let r6: vec4<f32> = textureSample(linearWorld_g0, linearWorld_g1, r1);
    let r9: f32 = r6[3u];
    let r10: bool = r9 < 0.5f;
    if (r10) {
        discard;
    }
    let r12: vec3<f32> = r6.xyz;
    let r22: vec3<f32> = vec3<f32>(0.04045f, 0.04045f, 0.04045f);
    let r23: vec3<bool> = r12 < r22;
    let r24: vec3<f32> = r12 / vec3<f32>(12.92f);
    let r25: vec3<f32> = r12 + vec3<f32>(0.055f);
    let r26: vec3<f32> = r25 / vec3<f32>(1.055f);
    let r27: vec3<f32> = vec3<f32>(2.4f, 2.4f, 2.4f);
    let r28: vec3<f32> = pow(r26, r27);
    let r29: vec3<f32> = select(r28, r24, r23);
    let r14: vec3<f32> = r2.xyz;
    let r31: vec3<bool> = r14 < r22;
    let r32: vec3<f32> = r14 / vec3<f32>(12.92f);
    let r33: vec3<f32> = r14 + vec3<f32>(0.055f);
    let r34: vec3<f32> = r33 / vec3<f32>(1.055f);
    let r36: vec3<f32> = pow(r34, r27);
    let r37: vec3<f32> = select(r36, r32, r31);
    let r16: vec3<f32> = r29 * r37;
    let r17: f32 = r2[3u];
    let r18: f32 = max(r17, 0.003921569f);
    let r19: vec3<f32> = r16 / vec3<f32>(r18);
    let r20: vec4<f32> = vec4<f32>(r19, 1.0f);
    let r21: linearWorld_T1 = linearWorld_T1(r20);
    return linearWorld_Out(r21.m0);
}

struct linearBlend_Out {
    @location(0) m0: vec4<f32>,
}
@fragment
fn linearBlend(@location(0) r1: vec2<f32>, @location(1) r2: vec4<f32>) -> linearBlend_Out {
    let r6: vec4<f32> = textureSample(linearWorld_g0, linearWorld_g1, r1);
    let r9: vec3<f32> = r6.xyz;
    let r20: vec3<f32> = vec3<f32>(0.04045f, 0.04045f, 0.04045f);
    let r21: vec3<bool> = r9 < r20;
    let r22: vec3<f32> = r9 / vec3<f32>(12.92f);
    let r23: vec3<f32> = r9 + vec3<f32>(0.055f);
    let r24: vec3<f32> = r23 / vec3<f32>(1.055f);
    let r25: vec3<f32> = vec3<f32>(2.4f, 2.4f, 2.4f);
    let r26: vec3<f32> = pow(r24, r25);
    let r27: vec3<f32> = select(r26, r22, r21);
    let r11: vec3<f32> = r2.xyz;
    let r29: vec3<bool> = r11 < r20;
    let r30: vec3<f32> = r11 / vec3<f32>(12.92f);
    let r31: vec3<f32> = r11 + vec3<f32>(0.055f);
    let r32: vec3<f32> = r31 / vec3<f32>(1.055f);
    let r34: vec3<f32> = pow(r32, r25);
    let r35: vec3<f32> = select(r34, r30, r29);
    let r13: vec3<f32> = r27 * r35;
    let r15: f32 = r6[3u];
    let r16: f32 = r2[3u];
    let r17: f32 = r15 * r16;
    let r18: vec4<f32> = vec4<f32>(r13, r17);
    let r19: linearWorld_T1 = linearWorld_T1(r18);
    return linearBlend_Out(r19.m0);
}

struct linearWorld_T2 {
    m0: vec3<u32>,
}

struct linearWorld_T3 {
    m0: linearWorld_T2,
}

struct linearWorld_T4 {
    m0: vec3<u32>,
    m1: u32,
}

struct linearWorld_T5 {
    m0: vec3<u32>,
    m1: vec3<u32>,
    m2: vec3<u32>,
    m3: linearWorld_T4,
}

@compute @workgroup_size(16, 16, 1)
fn meter(@builtin(global_invocation_id) b13: vec3<u32>, @builtin(local_invocation_index) b15: u32) {
    let r6: u32 = b15;
    let r9: bool = r6 < 16u;
    if (r9) {
        atomicStore(&feTile5[r6], 0u);
    }
    workgroupBarrier();
    let r13: vec2<u32> = textureDimensions(linearWorld_g2);
    let r16: vec2<u32> = vec2<u32>(2u, 3u);
    let r17: vec2<u32> = r13 * r16;
    let r18: vec2<u32> = r17 / vec2<u32>(40u);
    let r21: vec3<u32> = b13;
    let r22: vec2<u32> = r21.xy;
    let r23: vec2<u32> = r22 * vec2<u32>(4u);
    let r24: vec2<u32> = r18 + r23;
    let r27: u32 = r24[0u];
    let r29: u32 = r13[0u];
    let r31: u32 = r18[0u];
    let r32: u32 = r29 - r31;
    let r33: bool = r27 < r32;
    let r35: u32 = r24[1u];
    let r37: u32 = r13[1u];
    let r39: u32 = r18[1u];
    let r40: u32 = r37 - r39;
    let r41: bool = r35 < r40;
    let r42: bool = r33 & r41;
    if (r42) {
        let r45: u32 = atomicLoad(&linearWorld_g3[32u]);
        let r49: u32 = atomicLoad(&linearWorld_g3[16u]);
        let r50: f32 = bitcast<f32>(r49);
        let r55: u32 = linearWorld_g4.m1;
        let r56: bool = r45 != r55;
        var r61: f32;
        if (r56) {
            let r126: f32 = linearWorld_g4.m5;
            let r128: f32 = linearWorld_g4.m6;
            let r103: f32 = max(r126, r128);
            let r104: f32 = clamp(1.0f, r126, r103);
            r61 = r104;
        } else {
            r61 = r50;
        }
        let r64: vec2<i32> = vec2<i32>(r24);
        let r68: vec4<f32> = textureLoad(linearWorld_g2, r64, 0);
        let r69: vec3<f32> = r68.xyz;
        let r71: vec3<f32> = vec3<f32>(r61) * r69;
        let r72: vec3<f32> = vec3<f32>(0.2125f, 0.7154f, 0.0721f);
        let r73: f32 = dot(r71, r72);
        let r76: f32 = clamp(r73, 0.0f, 0.999999f);
        let r77: f32 = pow(r76, 0.4f);
        let r78: f32 = r77 * 16.0f;
        let r79: u32 = u32(r78);
        let r80: u32 = min(r79, 15u);
        let r84: u32 = atomicAdd(&feTile5[r80], 1u);
    }
    workgroupBarrier();
    if (r9) {
        let r90: u32 = atomicLoad(&feTile5[r6]);
        let r93: bool = r90 > 0u;
        if (r93) {
            let r98: u32 = atomicAdd(&linearWorld_g3[r6], r90);
        }
    }
    return;
}

@compute @workgroup_size(1, 1, 1)
fn adapt() {
    var r49: array<u32, 16>;
    let r381: u32 = linearWorld_g4.m1;
    let r383: u32 = linearWorld_g4.m2;
    let r385: u32 = linearWorld_g4.m3;
    let r387: f32 = linearWorld_g4.m5;
    let r389: f32 = linearWorld_g4.m6;
    let r391: f32 = linearWorld_g4.m7;
    let r393: f32 = linearWorld_g4.m8;
    let r395: f32 = linearWorld_g4.m9;
    let r397: f32 = linearWorld_g4.m10;
    let r399: f32 = linearWorld_g4.m11;
    let r6: u32 = atomicLoad(&linearWorld_g3[32u]);
    let r9: bool = r6 != r381;
    let r13: u32 = atomicLoad(&linearWorld_g3[33u]);
    let r17: u32 = atomicLoad(&linearWorld_g3[34u]);
    var r26: f32;
    if (r9) {
        let r271: f32 = max(r387, r389);
        let r272: f32 = clamp(1.0f, r387, r271);
        r26 = r272;
    } else {
        let r24: u32 = atomicLoad(&linearWorld_g3[16u]);
        let r25: f32 = bitcast<f32>(r24);
        r26 = r25;
    }
    var r34: f32;
    if (r9) {
        r34 = r26;
    } else {
        let r32: u32 = atomicLoad(&linearWorld_g3[17u]);
        let r33: f32 = bitcast<f32>(r32);
        r34 = r33;
    }
    var r40: u32;
    if (r9) {
        r40 = 0u;
    } else {
        let r39: u32 = atomicLoad(&linearWorld_g3[21u]);
        r40 = r39;
    }
    let r47: bool = r13 != r383;
    let r48: bool = r9 | r47;
    var r265: bool;
    var r266: f32;
    var r267: u32;
    if (r48) {
        var r50: array<u32, 16>;
        r49 = r50;
        var r250: u32 = 0u;
        var r252: u32 = 0u;
        var r357: u32;
        loop {
            let r58: u32 = atomicLoad(&linearWorld_g3[r252]);
            r49[r252] = r58;
            let r65: u32 = r58 + r250;
            let r67: u32 = r252 + 1u;
            let r356: bool = r67 < 16u;
            if (r356) {
            } else {
                r357 = r65;
                break;
            }
            let next_r250 = r65;
            let next_r252 = r67;
            r250 = next_r250;
            r252 = next_r252;
            continue;
        }
        let r69: bool = r357 > 0u;
        var r262: bool;
        var r263: f32;
        var r264: u32;
        if (r69) {
            let r72: f32 = clamp(r393, 5.0f, 95.0f);
            let r73: f32 = r72 * 0.01f;
            let r75: array<u32, 16> = r49;
            let r77: f32 = f32(r357);
            let r80: f32 = clamp(r395, 0.2f, 50.0f);
            var r303: f32;
            loop {
                var r299: f32;
                let r273: f32 = r77 * r80;
                let r274: f32 = r273 * 0.01f;
                var r275: f32 = r274;
                var r276: f32 = 1.0f;
                var r277: u32 = 0u;
                var r364: bool;
                var r365: f32;
                loop {
                    let r279: u32 = 15u - r277;
                    let r280: u32 = r75[r279];
                    let r281: f32 = f32(r280);
                    let r282: f32 = f32(r279);
                    let r283: f32 = r282 / 16.0f;
                    let r284: f32 = pow(r283, 2.5f);
                    let r285: bool = r281 > 0.0f;
                    let r286: bool = r281 >= r275;
                    let r287: bool = r285 & r286;
                    if (r287) {
                        let r288: bool = r73 >= r284;
                        let r289: bool = r73 <= r276;
                        let r290: bool = r288 & r289;
                        if (r290) {
                            r364 = true;
                            r365 = r73;
                            break;
                        }
                        let r291: f32 = r275 / r281;
                        let r292: f32 = clamp(r291, 0.0f, 1.0f);
                        let r293: f32 = mix(r276, r284, r292);
                        r364 = true;
                        r365 = r293;
                        break;
                    }
                    let r294: f32 = r275 - r281;
                    let r295: u32 = r277 + 1u;
                    let r360: bool = r295 < 16u;
                    if (r360) {
                    } else {
                        r364 = false;
                        r365 = r299;
                        break;
                    }
                    let next_r275 = r294;
                    let next_r276 = r284;
                    let next_r277 = r295;
                    r275 = next_r275;
                    r276 = next_r276;
                    r277 = next_r277;
                    continue;
                }
                if (r364) {
                    r303 = r365;
                    break;
                }
                r303 = -1.0f;
                break;
            }
            let r83: f32 = max(r303, 0.0001f);
            let r85: array<u32, 16> = r49;
            var r334: f32;
            loop {
                var r330: f32;
                let r304: f32 = r77 * 50.0f;
                let r305: f32 = r304 * 0.01f;
                var r306: f32 = r305;
                var r307: f32 = 1.0f;
                var r308: u32 = 0u;
                var r371: bool;
                var r372: f32;
                loop {
                    let r310: u32 = 15u - r308;
                    let r311: u32 = r85[r310];
                    let r312: f32 = f32(r311);
                    let r313: f32 = f32(r310);
                    let r314: f32 = r313 / 16.0f;
                    let r315: f32 = pow(r314, 2.5f);
                    let r316: bool = r312 > 0.0f;
                    let r317: bool = r312 >= r306;
                    let r318: bool = r316 & r317;
                    if (r318) {
                        let r319: bool = -1.0f >= r315;
                        let r320: bool = -1.0f <= r307;
                        let r321: bool = r319 & r320;
                        if (r321) {
                            r371 = true;
                            r372 = -1.0f;
                            break;
                        }
                        let r322: f32 = r306 / r312;
                        let r323: f32 = clamp(r322, 0.0f, 1.0f);
                        let r324: f32 = mix(r307, r315, r323);
                        r371 = true;
                        r372 = r324;
                        break;
                    }
                    let r325: f32 = r306 - r312;
                    let r326: u32 = r308 + 1u;
                    let r367: bool = r326 < 16u;
                    if (r367) {
                    } else {
                        r371 = false;
                        r372 = r330;
                        break;
                    }
                    let next_r306 = r325;
                    let next_r307 = r315;
                    let next_r308 = r326;
                    r306 = next_r306;
                    r307 = next_r307;
                    r308 = next_r308;
                    continue;
                }
                if (r371) {
                    r334 = r372;
                    break;
                }
                r334 = -1.0f;
                break;
            }
            let r92: f32 = clamp(r397, 0.5f, 45.0f);
            let r93: f32 = r92 * 0.01f;
            let r95: f32 = max(r334, 0.0001f);
            let r96: f32 = r93 / r95;
            let r101: f32 = r73 / r83;
            let r103: f32 = max(r96, r101);
            let r104: f32 = r26 * r103;
            let r105: f32 = max(r104, 0.001f);
            let r110: u32 = bitcast<u32>(r105);
            atomicStore(&linearWorld_g3[18u], r110);
            let r114: u32 = bitcast<u32>(r334);
            atomicStore(&linearWorld_g3[19u], r114);
            let r118: u32 = bitcast<u32>(r83);
            atomicStore(&linearWorld_g3[20u], r118);
            let r123: f32 = max(r387, r389);
            let r129: f32 = clamp(r105, r387, r123);
            let r131: bool = r40 == 10u;
            var r256: u32;
            if (r131) {
                var r254: u32 = 1u;
                loop {
                    let r137: u32 = r254 + 22u;
                    let r139: u32 = atomicLoad(&linearWorld_g3[r137]);
                    let r143: u32 = r254 + 21u;
                    atomicStore(&linearWorld_g3[r143], r139);
                    let r147: u32 = r254 + 1u;
                    let r374: bool = r147 < 10u;
                    if (r374) {
                    } else {
                        break;
                    }
                    let next_r254 = r147;
                    r254 = next_r254;
                    continue;
                }
                r256 = r40;
            } else {
                let r149: u32 = r40 + 1u;
                r256 = r149;
            }
            let r152: u32 = r256 + 21u;
            let r155: u32 = bitcast<u32>(r129);
            atomicStore(&linearWorld_g3[r152], r155);
            let r157: bool = r256 == 10u;
            var r261: f32;
            if (r157) {
                var r257: f32 = 0.0f;
                var r259: u32 = 0u;
                var r378: f32;
                loop {
                    let r164: u32 = r259 + 22u;
                    let r166: u32 = atomicLoad(&linearWorld_g3[r164]);
                    let r167: f32 = bitcast<f32>(r166);
                    let r171: f32 = f32(r259);
                    let r172: f32 = r171 - 5.0f;
                    let r173: f32 = abs(r172);
                    let r175: f32 = r167 * r173;
                    let r176: f32 = r175 + r257;
                    let r178: u32 = r259 + 1u;
                    let r377: bool = r178 < 10u;
                    if (r377) {
                    } else {
                        r378 = r176;
                        break;
                    }
                    let next_r257 = r176;
                    let next_r259 = r178;
                    r257 = next_r257;
                    r259 = next_r259;
                    continue;
                }
                let r180: f32 = r378 / 25.0f;
                let r184: f32 = clamp(r180, r387, r123);
                r261 = r184;
            } else {
                r261 = r129;
            }
            r262 = true;
            r263 = r261;
            r264 = r256;
        } else {
            r262 = false;
            r263 = r34;
            r264 = r40;
        }
        r265 = r262;
        r266 = r263;
        r267 = r264;
    } else {
        r265 = false;
        r266 = r34;
        r267 = r40;
    }
    var r194: f32;
    if (r9) {
        r194 = 0.0f;
    } else {
        let r189: u32 = r385 - r17;
        let r190: f32 = f32(r189);
        let r193: f32 = r190 * r399;
        r194 = r193;
    }
    let r198: f32 = r26 - r266;
    let r199: f32 = r198 / 1.5f;
    let r200: f32 = clamp(r199, 0.0f, 1.0f);
    let r204: f32 = r391 * 2.0f;
    let r206: f32 = r200 * 2.0f;
    let r207: f32 = r206 + 1.0f;
    let r208: f32 = r204 * r207;
    let r212: bool = r9 & r265;
    let r214: bool = r208 <= 0.0f;
    let r215: bool = r212 | r214;
    var r222: f32;
    if (r215) {
        r222 = 1.0f;
    } else {
        let r217: f32 = -(r208);
        let r219: f32 = r194 * r217;
        let r220: f32 = exp(r219);
        let r221: f32 = 1.0f - r220;
        r222 = r221;
    }
    let r229: f32 = mix(r26, r266, r222);
    let r230: u32 = bitcast<u32>(r229);
    atomicStore(&linearWorld_g3[16u], r230);
    let r234: u32 = bitcast<u32>(r266);
    atomicStore(&linearWorld_g3[17u], r234);
    atomicStore(&linearWorld_g3[21u], r267);
    atomicStore(&linearWorld_g3[32u], r381);
    atomicStore(&linearWorld_g3[33u], r383);
    atomicStore(&linearWorld_g3[34u], r385);
    return;
}

struct linearWorld_T6 {
    m0: vec4<f32>,
}

struct linearWorld_T7 {
    m0: i32,
    m1: i32,
    m2: i32,
    m3: i32,
}

struct triangle_Out {
    @builtin(position) m0: vec4<f32>,
}
@vertex
fn triangle(@builtin(vertex_index) b0: u32) -> triangle_Out {
    let r3: i32 = i32(b0);
    let r4: u32 = u32(r3);
    let r7: u32 = r4 << u32(1u);
    let r8: u32 = r7 & 2u;
    let r9: f32 = f32(r8);
    let r10: f32 = r9 * 2.0f;
    let r11: f32 = r10 - 1.0f;
    let r13: u32 = r4 & 2u;
    let r14: f32 = f32(r13);
    let r15: f32 = r14 * 2.0f;
    let r16: f32 = r15 - 1.0f;
    let r17: vec4<f32> = vec4<f32>(r11, r16, 0.0f, 1.0f);
    let r18: linearWorld_T6 = linearWorld_T6(r17);
    return triangle_Out(r18.m0);
}

struct linearWorld_T8 {
    m0: vec4<f32>,
    m1: bool,
    m2: vec2<f32>,
    m3: i32,
    m4: i32,
    m5: i32,
    m6: u32,
}

struct linearWorld_T9 {
    m0: f32,
}

struct resolve_Out {
    @location(0) m0: vec4<f32>,
}
@fragment
fn resolve(@builtin(position) b6: vec4<f32>) -> resolve_Out {
    let r3: vec4<f32> = b6;
    let r7: f32 = linearWorld_g4.m5;
    let r8: bool = r7 > 0.0f;
    let r11: f32 = linearWorld_g6[16u];
    let r12: f32 = select(1.0f, r11, r8);
    let r196: f32 = linearWorld_g4.m4;
    let r20: vec2<f32> = r3.xy;
    let r21: vec2<i32> = vec2<i32>(r20);
    let r22: vec4<f32> = textureLoad(linearWorld_g2, r21, 0);
    let r23: vec3<f32> = r22.xyz;
    let r25: vec3<f32> = vec3<f32>(r12) * r23;
    let r28: vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    var r115: vec3<f32>;
    loop {
        let r30: bool = r196 == 4.0f;
        if (r30) {
            let r31: vec3<f32> = vec3<f32>(0.54481477f, 0.14041695f, 0.08881042f);
            let r32: vec3<f32> = vec3<f32>(0.3737874f, 0.7541376f, 0.17887175f);
            let r33: vec3<f32> = vec3<f32>(0.081397854f, 0.1054455f, 0.7323178f);
            let r34: mat3x3<f32> = mat3x3<f32>(r31, r32, r33);
            let r35: vec3<f32> = r34 * r25;
            let r36: vec3<f32> = vec3<f32>(1.25f, 1.25f, 1.25f);
            let r37: vec3<f32> = pow(r35, r36);
            let r38: vec3<f32> = r35 - vec3<f32>(0.18f);
            let r39: vec3<f32> = r38 * vec3<f32>(1.025f);
            let r40: vec3<f32> = r38 / vec3<f32>(324.4151f);
            let r41: vec3<f32> = r40 + vec3<f32>(1.0f);
            let r42: vec3<f32> = r39 * r41;
            let r44: vec3<f32> = r39 / vec3<f32>(0.82f);
            let r45: vec3<f32> = r44 + vec3<f32>(1.0f);
            let r46: vec3<f32> = r42 / r45;
            let r47: vec3<f32> = r46 + vec3<f32>(0.18f);
            let r48: vec3<f32> = vec3<f32>(0.18f, 0.18f, 0.18f);
            let r49: vec3<bool> = r35 < r48;
            let r50: vec3<f32> = r37 + vec3<f32>(0.53411156f);
            let r51: vec3<f32> = r37 / r50;
            let r52: vec3<f32> = select(r47, r51, r49);
            let r53: vec3<f32> = vec3<f32>(1.9648874f, -0.29931337f, -0.16435274f);
            let r54: vec3<f32> = vec3<f32>(-0.8559885f, 1.326398f, -0.23818398f);
            let r55: vec3<f32> = vec3<f32>(-0.108898915f, -0.0270846f, 1.4025367f);
            let r56: mat3x3<f32> = mat3x3<f32>(r53, r54, r55);
            let r57: vec3<f32> = vec3<f32>(1.0f, 1.0f, 1.0f);
            let r58: vec3<f32> = min(r52, r57);
            let r59: vec3<f32> = r56 * r58;
            r115 = r59;
            break;
        }
        let r61: bool = r196 == 3.0f;
        if (r61) {
            let r62: vec3<f32> = vec3<f32>(0.59719f, 0.35458f, 0.04823f);
            let r63: vec3<f32> = vec3<f32>(0.076f, 0.90834f, 0.01566f);
            let r64: vec3<f32> = vec3<f32>(0.0284f, 0.13383f, 0.83777f);
            let r65: mat3x3<f32> = mat3x3<f32>(r62, r63, r64);
            let r66: vec3<f32> = vec3<f32>(1.60475f, -0.53108f, -0.07367f);
            let r67: vec3<f32> = vec3<f32>(-0.10208f, 1.10813f, -0.00605f);
            let r68: vec3<f32> = vec3<f32>(-0.00327f, -0.07276f, 1.07602f);
            let r69: mat3x3<f32> = mat3x3<f32>(r66, r67, r68);
            let r70: vec3<f32> = r25 * vec3<f32>(1.8f);
            let r71: vec3<f32> = r70 * r65;
            let r72: vec3<f32> = r71 + vec3<f32>(0.0245786f);
            let r73: vec3<f32> = r71 * r72;
            let r74: vec3<f32> = r73 - vec3<f32>(0.000090537f);
            let r75: vec3<f32> = r71 * vec3<f32>(0.983729f);
            let r76: vec3<f32> = r75 + vec3<f32>(0.432951f);
            let r77: vec3<f32> = r71 * r76;
            let r78: vec3<f32> = r77 + vec3<f32>(0.238081f);
            let r79: vec3<f32> = r74 / r78;
            let r80: vec3<f32> = r79 * r69;
            let r89: vec3<f32> = vec3<f32>(0.78107125f, 0.78107125f, 0.78107125f);
            let r90: vec3<f32> = r80 / r89;
            r115 = r90;
            break;
        }
        let r92: bool = r196 == 2.0f;
        if (r92) {
            let r93: vec3<f32> = r25 * vec3<f32>(0.88f);
            let r94: vec3<f32> = r93 + vec3<f32>(0.06f);
            let r95: vec3<f32> = r25 * r94;
            let r96: vec3<f32> = r95 + vec3<f32>(0.002f);
            let r98: vec3<f32> = r93 + vec3<f32>(0.6f);
            let r99: vec3<f32> = r25 * r98;
            let r100: vec3<f32> = r99 + vec3<f32>(0.06f);
            let r101: vec3<f32> = r96 / r100;
            let r102: vec3<f32> = r101 - vec3<f32>(0.033333335f);
            let r113: vec3<f32> = vec3<f32>(0.57835495f, 0.57835495f, 0.57835495f);
            let r114: vec3<f32> = r102 / r113;
            r115 = r114;
            break;
        }
        r115 = r25;
        break;
    }
    let r116: vec3<f32> = max(r28, r115);
    let r117: vec3<f32> = vec3<f32>(0.0031308f, 0.0031308f, 0.0031308f);
    let r118: vec3<bool> = r116 < r117;
    let r119: vec3<f32> = r116 * vec3<f32>(12.92f);
    let r120: vec3<f32> = vec3<f32>(0.41666666f, 0.41666666f, 0.41666666f);
    let r121: vec3<f32> = pow(r116, r120);
    let r122: vec3<f32> = r121 * vec3<f32>(1.055f);
    let r123: vec3<f32> = r122 - vec3<f32>(0.055f);
    let r124: vec3<f32> = select(r123, r119, r118);
    var r173: vec3<f32>;
    loop {
        let r127: vec2<u32> = textureDimensions(linearWorld_g7);
        let r128: u32 = r127[1u];
        let r129: bool = r128 < 2u;
        let r130: u32 = r127[0u];
        let r133: u32 = r128 * r128;
        let r134: bool = r130 != r133;
        let r135: bool = r129 | r134;
        if (r135) {
            r173 = r124;
            break;
        }
        let r137: f32 = f32(r128);
        let r138: vec3<f32> = r124 * vec3<f32>(r137);
        let r139: vec3<f32> = r138 - vec3<f32>(0.5f);
        let r141: f32 = r137 - 1.0f;
        let r142: vec3<f32> = vec3<f32>(r141, r141, r141);
        let r143: vec3<f32> = clamp(r139, r28, r142);
        let r144: f32 = r143[2u];
        let r145: f32 = floor(r144);
        let r146: vec2<f32> = r143.xy;
        let r147: vec2<f32> = r146 + vec2<f32>(0.5f);
        let r148: vec2<f32> = vec2<f32>(r127);
        let r149: vec2<f32> = r147 / r148;
        let r151: f32 = r145 / r137;
        let r152: vec2<f32> = vec2<f32>(r151, 0.0f);
        let r153: vec2<f32> = r149 + r152;
        let r156: vec4<f32> = textureSampleLevel(linearWorld_g7, linearWorld_g8, r153, 0.0f);
        let r157: vec3<f32> = r156.xyz;
        let r159: f32 = r145 + 1.0f;
        let r161: f32 = min(r141, r159);
        let r162: f32 = r161 / r137;
        let r163: vec2<f32> = vec2<f32>(r162, 0.0f);
        let r164: vec2<f32> = r149 + r163;
        let r167: vec4<f32> = textureSampleLevel(linearWorld_g7, linearWorld_g8, r164, 0.0f);
        let r168: vec3<f32> = r167.xyz;
        let r170: f32 = r144 - r145;
        let r171: vec3<f32> = vec3<f32>(r170, r170, r170);
        let r172: vec3<f32> = mix(r157, r168, r171);
        r173 = r172;
        break;
    }
    let r174: vec4<f32> = vec4<f32>(r173, 1.0f);
    let r27: linearWorld_T1 = linearWorld_T1(r174);
    return resolve_Out(r27.m0);
}

struct linearWorld_T10 {
    m0: f32,
}

struct nearestDepth_Out {
    @builtin(frag_depth) m0: f32,
}
@fragment
fn nearestDepth(@builtin(position) b6: vec4<f32>) -> nearestDepth_Out {
    let r3: vec4<f32> = b6;
    let r6: vec2<f32> = r3.xy;
    let r7: vec2<i32> = vec2<i32>(r6);
    let r11: vec4<f32> = vec4f(textureLoad(linearWorld_g11, r7, 0i), 0., 0., 1.);
    let r12: f32 = r11[0u];
    let r15: vec4<f32> = vec4f(textureLoad(linearWorld_g11, r7, 1i), 0., 0., 1.);
    let r16: f32 = r15[0u];
    let r17: f32 = min(r12, r16);
    let r20: vec4<f32> = vec4f(textureLoad(linearWorld_g11, r7, 2i), 0., 0., 1.);
    let r21: f32 = r20[0u];
    let r24: vec4<f32> = vec4f(textureLoad(linearWorld_g11, r7, 3i), 0., 0., 1.);
    let r25: f32 = r24[0u];
    let r26: f32 = min(r21, r25);
    let r27: f32 = min(r17, r26);
    let r28: linearWorld_T10 = linearWorld_T10(r27);
    return nearestDepth_Out(r28.m0);
}

struct resolveColor_Out {
    @location(0) m0: vec4<f32>,
}
@fragment
fn resolveColor(@builtin(position) b6: vec4<f32>) -> resolveColor_Out {
    let r3: vec4<f32> = b6;
    let r4: vec2<f32> = r3.xy;
    let r5: vec2<i32> = vec2<i32>(r4);
    let r7: vec3<f32> = vec3<f32>(0.2126f, 0.7152f, 0.0722f);
    let r11: vec4<f32> = textureLoad(linearWorld_g12, r5, 0i);
    let r116: vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    let r15: vec3<f32> = r11.xyz;
    let r16: vec3<f32> = max(r15, r116);
    let r20: vec4<f32> = textureLoad(linearWorld_g12, r5, 1i);
    let r24: vec3<f32> = r20.xyz;
    let r25: vec3<f32> = max(r24, r116);
    let r29: vec4<f32> = textureLoad(linearWorld_g12, r5, 2i);
    let r33: vec3<f32> = r29.xyz;
    let r34: vec3<f32> = max(r33, r116);
    let r38: vec4<f32> = textureLoad(linearWorld_g12, r5, 3i);
    let r42: vec3<f32> = r38.xyz;
    let r43: vec3<f32> = max(r42, r116);
    let r47: f32 = dot(r7, r16);
    let r48: f32 = r47 + 1.0f;
    let r49: f32 = 1.0f / r48;
    let r53: f32 = dot(r7, r25);
    let r54: f32 = r53 + 1.0f;
    let r55: f32 = 1.0f / r54;
    let r59: f32 = dot(r7, r34);
    let r60: f32 = r59 + 1.0f;
    let r61: f32 = 1.0f / r60;
    let r65: f32 = dot(r7, r43);
    let r66: f32 = r65 + 1.0f;
    let r67: f32 = 1.0f / r66;
    let r70: f32 = r11[3u];
    let r72: f32 = r20[3u];
    let r73: bool = r70 == r72;
    let r77: f32 = r29[3u];
    let r78: bool = r70 == r77;
    let r79: bool = r73 & r78;
    let r83: f32 = r38[3u];
    let r84: bool = r70 == r83;
    let r85: bool = r79 & r84;
    var r88: f32;
    if (r85) {
        r88 = r70;
    } else {
        r88 = 1.0f;
    }
    let r92: vec3<f32> = r16 * vec3<f32>(r49);
    let r95: vec3<f32> = r25 * vec3<f32>(r55);
    let r96: vec3<f32> = r92 + r95;
    let r99: vec3<f32> = r34 * vec3<f32>(r61);
    let r100: vec3<f32> = r96 + r99;
    let r103: vec3<f32> = r43 * vec3<f32>(r67);
    let r104: vec3<f32> = r100 + r103;
    let r107: f32 = r49 + r55;
    let r109: f32 = r61 + r107;
    let r111: f32 = r67 + r109;
    let r112: vec3<f32> = r104 / vec3<f32>(r111);
    let r114: vec4<f32> = vec4<f32>(r112, r88);
    let r115: linearWorld_T1 = linearWorld_T1(r114);
    return resolveColor_Out(r115.m0);
}

struct reduceDepth_Out {
    @location(0) m0: vec4<f32>,
}
@fragment
fn reduceDepth(@builtin(position) b6: vec4<f32>) -> reduceDepth_Out {
    let r3: vec4<f32> = b6;
    let r6: vec2<u32> = textureDimensions(linearWorld_g2);
    let r7: vec2<i32> = vec2<i32>(r6);
    let r10: vec2<f32> = r3.xy;
    let r11: vec2<i32> = vec2<i32>(r10);
    let r14: vec2<i32> = r11 * vec2<i32>(2i);
    let r15: vec2<i32> = r14 + vec2<i32>(1i);
    let r17: vec2<i32> = r7 - vec2<i32>(1i);
    let r18: vec2<i32> = min(r15, r17);
    let r21: vec2<f32> = vec2<f32>(r7);
    let r22: vec2<f32> = r21 * vec2<f32>(0.5f);
    let r26: f32 = linearWorld_g4.m14;
    let r28: f32 = r22[1u];
    let r29: f32 = r26 / r28;
    let r642: f32 = linearWorld_g4.m12;
    let r644: f32 = linearWorld_g4.m13;
    let r405: vec4<f32> = vec4f(textureLoad(linearWorld_g9, r18, 0), 0., 0., 1.);
    let r406: f32 = r405[0u];
    let r410: f32 = r642 / r644;
    let r411: f32 = mix(1.0f, r410, r406);
    let r412: f32 = r642 / r411;
    let r413: vec2<f32> = vec2<f32>(r18);
    let r414: vec2<f32> = r413 + vec2<f32>(0.5f);
    let r415: vec2<f32> = r414 - r22;
    let r416: vec2<f32> = vec2<f32>(r29) * r415;
    let r417: vec3<f32> = vec3<f32>(r416, 1.0f);
    let r418: vec3<f32> = vec3<f32>(r412) * r417;
    let r41: f32 = linearWorld_g4.m15;
    let r42: f32 = r41 * 3.3333333f;
    let r45: f32 = linearWorld_g4.m16;
    let r46: f32 = max(r42, r45);
    let r49: i32 = r7[0u];
    let r50: bool = r49 < 3i;
    let r52: i32 = r7[1u];
    let r53: bool = r52 < 3i;
    let r54: bool = r50 | r53;
    let r56: i32 = r18[0u];
    let r59: i32 = r49 - 1i;
    let r60: bool = r56 >= r59;
    let r61: bool = r54 | r60;
    let r63: i32 = r18[1u];
    let r66: i32 = r52 - 1i;
    let r67: bool = r63 >= r66;
    let r68: bool = r61 | r67;
    let r70: f32 = r418[2u];
    let r73: f32 = linearWorld_g4.m13;
    let r74: f32 = r73 * 0.999f;
    let r75: bool = r70 >= r74;
    let r76: bool = r68 | r75;
    let r80: f32 = r29 * r70;
    let r82: bool = r80 >= r46;
    let r83: bool = r76 | r82;
    if (r83) {
        let r86: f32 = min(r70, 65504.0f);
        let r87: vec4<f32> = vec4<f32>(1.0f, 1.0f, 1.0f, r86);
        let r88: linearWorld_T1 = linearWorld_T1(r87);
        return reduceDepth_Out(r88.m0);
    }
    let r91: vec4<f32> = textureLoad(linearWorld_g2, r18, 0);
    let r92: f32 = r91[3u];
    let r419: vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    let r97: bool = r92 >= 2.0f;
    let r99: bool = r92 < 65504.0f;
    let r100: bool = r97 & r99;
    var r392: vec3<f32>;
    if (r100) {
        let r102: u32 = bitcast<u32>(r92);
        let r103: u32 = r102 - 1073741824u;
        let r104: u32 = r103 >> u32(13u);
        let r107: u32 = r104 % 121u;
        let r109: u32 = r104 / 121u;
        let r110: vec2<u32> = vec2<u32>(r107, r109);
        let r111: vec2<f32> = vec2<f32>(r110);
        let r112: vec2<f32> = r111 / vec2<f32>(60.0f);
        let r113: vec2<f32> = r112 - vec2<f32>(1.0f);
        let r116: f32 = r113[0u];
        let r117: f32 = abs(r116);
        let r118: f32 = 1.0f - r117;
        let r120: f32 = r113[1u];
        let r121: f32 = abs(r120);
        let r122: f32 = r118 - r121;
        let r125: f32 = min(r122, 0.0f);
        let r420: vec2<f32> = vec2<f32>(0.0f, 0.0f);
        let r130: vec2<bool> = r113 < r420;
        let r132: f32 = -(r125);
        let r421: vec2<f32> = vec2<f32>(r132, r132);
        let r422: vec2<f32> = vec2<f32>(r125, r125);
        let r136: vec2<f32> = select(r422, r421, r130);
        let r137: vec2<f32> = r113 + r136;
        let r141: f32 = -(r122);
        let r142: vec3<f32> = vec3<f32>(r137, r141);
        let r143: vec3<f32> = normalize(r142);
        r392 = r143;
    } else {
        let r144: vec2<i32> = vec2<i32>(1i, 0i);
        let r146: vec2<i32> = vec2<i32>(0i, 1i);
        let r153: vec2<i32> = r18 + r144;
        let r424: vec4<f32> = vec4f(textureLoad(linearWorld_g9, r153, 0), 0., 0., 1.);
        let r425: f32 = r424[0u];
        let r430: f32 = mix(1.0f, r410, r425);
        let r431: f32 = r642 / r430;
        let r432: vec2<f32> = vec2<f32>(r153);
        let r433: vec2<f32> = r432 + vec2<f32>(0.5f);
        let r434: vec2<f32> = r433 - r22;
        let r435: vec2<f32> = vec2<f32>(r29) * r434;
        let r436: vec3<f32> = vec3<f32>(r435, 1.0f);
        let r437: vec3<f32> = vec3<f32>(r431) * r436;
        let r158: vec3<f32> = r437 - r418;
        let r165: vec2<i32> = r18 - r144;
        let r439: vec4<f32> = vec4f(textureLoad(linearWorld_g9, r165, 0), 0., 0., 1.);
        let r440: f32 = r439[0u];
        let r445: f32 = mix(1.0f, r410, r440);
        let r446: f32 = r642 / r445;
        let r447: vec2<f32> = vec2<f32>(r165);
        let r448: vec2<f32> = r447 + vec2<f32>(0.5f);
        let r449: vec2<f32> = r448 - r22;
        let r450: vec2<f32> = vec2<f32>(r29) * r449;
        let r451: vec3<f32> = vec3<f32>(r450, 1.0f);
        let r452: vec3<f32> = vec3<f32>(r446) * r451;
        let r169: vec3<f32> = r418 - r452;
        let r453: f32 = r158[2u];
        let r454: f32 = abs(r453);
        let r455: f32 = r169[2u];
        let r456: f32 = abs(r455);
        let r457: bool = r454 > r456;
        var r458: vec3<f32>;
        if (r457) {
            r458 = r169;
        } else {
            r458 = r158;
        }
        let r177: vec2<i32> = r18 + r146;
        let r460: vec4<f32> = vec4f(textureLoad(linearWorld_g9, r177, 0), 0., 0., 1.);
        let r461: f32 = r460[0u];
        let r466: f32 = mix(1.0f, r410, r461);
        let r467: f32 = r642 / r466;
        let r468: vec2<f32> = vec2<f32>(r177);
        let r469: vec2<f32> = r468 + vec2<f32>(0.5f);
        let r470: vec2<f32> = r469 - r22;
        let r471: vec2<f32> = vec2<f32>(r29) * r470;
        let r472: vec3<f32> = vec3<f32>(r471, 1.0f);
        let r473: vec3<f32> = vec3<f32>(r467) * r472;
        let r182: vec3<f32> = r473 - r418;
        let r189: vec2<i32> = r18 - r146;
        let r475: vec4<f32> = vec4f(textureLoad(linearWorld_g9, r189, 0), 0., 0., 1.);
        let r476: f32 = r475[0u];
        let r481: f32 = mix(1.0f, r410, r476);
        let r482: f32 = r642 / r481;
        let r483: vec2<f32> = vec2<f32>(r189);
        let r484: vec2<f32> = r483 + vec2<f32>(0.5f);
        let r485: vec2<f32> = r484 - r22;
        let r486: vec2<f32> = vec2<f32>(r29) * r485;
        let r487: vec3<f32> = vec3<f32>(r486, 1.0f);
        let r488: vec3<f32> = vec3<f32>(r482) * r487;
        let r193: vec3<f32> = r418 - r488;
        let r489: f32 = r182[2u];
        let r490: f32 = abs(r489);
        let r491: f32 = r193[2u];
        let r492: f32 = abs(r491);
        let r493: bool = r490 > r492;
        var r494: vec3<f32>;
        if (r493) {
            r494 = r193;
        } else {
            r494 = r182;
        }
        let r198: vec3<f32> = cross(r494, r458);
        let r199: vec3<f32> = normalize(r198);
        r392 = r199;
    }
    let r207: f32 = r46 / r80;
    let r208: f32 = min(r207, 64.0f);
    let r216: vec2<f32> = vec2<f32>(r41, r45);
    let r495: vec2<f32> = vec2<f32>(0.0001f, 0.0001f);
    let r218: vec2<f32> = max(r216, r495);
    let r219: vec2<f32> = vec2<f32>(1.0f) / r218;
    let r225: i32 = r11[0u];
    let r226: i32 = r225 & 1i;
    let r228: i32 = r11[1u];
    let r229: i32 = r228 & 1i;
    let r230: i32 = r229 * 2i;
    let r231: i32 = r226 + r230;
    let r232: f32 = f32(r231);
    let r233: f32 = r232 * 1.5707964f;
    let r236: f32 = cos(r233);
    let r238: f32 = sin(r233);
    let r239: vec2<f32> = vec2<f32>(r236, r238);
    var r393: vec2<f32> = r239;
    var r395: f32 = 0.0f;
    var r397: vec3<f32> = r419;
    var r399: i32 = 0i;
    var r638: f32;
    var r639: vec3<f32>;
    loop {
        let r245: f32 = f32(r399);
        let r246: f32 = r245 + 0.5f;
        let r247: f32 = r246 / 16.0f;
        let r253: f32 = r247 * r247;
        let r255: f32 = r208 * r253;
        let r256: f32 = r255 + 1.0f;
        let r257: vec2<f32> = vec2<f32>(r256) * r393;
        let r258: vec2<f32> = round(r257);
        let r259: vec2<i32> = vec2<i32>(r258);
        let r260: vec2<i32> = r18 + r259;
        let r263: f32 = r393[0u];
        let r264: f32 = r263 * -0.7373689f;
        let r266: f32 = r393[1u];
        let r267: f32 = r266 * 0.6754903f;
        let r268: f32 = r264 - r267;
        let r271: f32 = r263 * 0.6754903f;
        let r274: f32 = r266 * 0.7373689f;
        let r275: f32 = r271 - r274;
        let r276: vec2<f32> = vec2<f32>(r268, r275);
        let r278: i32 = r260[0u];
        let r279: bool = r278 >= 0i;
        let r281: i32 = r260[1u];
        let r282: bool = r281 >= 0i;
        let r283: bool = r279 & r282;
        let r288: bool = r278 < r49;
        let r289: bool = r283 & r288;
        let r294: bool = r281 < r52;
        let r295: bool = r289 & r294;
        var r402: f32;
        var r403: vec3<f32>;
        if (r295) {
            let r498: vec4<f32> = vec4f(textureLoad(linearWorld_g9, r260, 0), 0., 0., 1.);
            let r499: f32 = r498[0u];
            let r504: f32 = mix(1.0f, r410, r499);
            let r505: f32 = r642 / r504;
            let r506: vec2<f32> = vec2<f32>(r260);
            let r507: vec2<f32> = r506 + vec2<f32>(0.5f);
            let r508: vec2<f32> = r507 - r22;
            let r509: vec2<f32> = vec2<f32>(r29) * r508;
            let r510: vec3<f32> = vec3<f32>(r509, 1.0f);
            let r511: vec3<f32> = vec3<f32>(r505) * r510;
            let r304: vec3<f32> = r511 - r418;
            let r308: f32 = dot(r304, r304);
            let r312: f32 = dot(r304, r392);
            let r314: f32 = r80 * 0.15f;
            let r315: f32 = r312 - r314;
            let r317: f32 = max(r308, 1.0e-12f);
            let r318: f32 = inverseSqrt(r317);
            let r319: f32 = r315 * r318;
            let r322: f32 = r319 - 0.035f;
            let r324: f32 = smoothstep(0.12f, 0.25f, r319);
            let r325: f32 = r322 * r324;
            let r512: vec2<f32> = vec2<f32>(0.0f, 0.0f);
            let r330: vec2<f32> = r219 * vec2<f32>(r308);
            let r332: vec2<f32> = r219 * r330;
            let r333: vec2<f32> = vec2<f32>(1.0f) - r332;
            let r334: vec2<f32> = max(r333, r512);
            let r339: f32 = r334[0u];
            let r340: f32 = r325 * r339;
            let r343: f32 = r339 * r340;
            let r344: f32 = r343 + r395;
            let r348: bool = r45 > 0.0f;
            let r350: f32 = r334[1u];
            let r351: bool = r350 > 0.0f;
            let r352: bool = r348 & r351;
            let r354: bool = r325 > 0.0f;
            let r355: bool = r352 & r354;
            var r401: vec3<f32>;
            if (r355) {
                let r358: vec4<f32> = textureLoad(linearWorld_g2, r260, 0);
                let r359: vec3<f32> = r358.xyz;
                let r513: vec3<f32> = vec3<f32>(2.0f, 2.0f, 2.0f);
                let r364: vec3<f32> = min(r359, r513);
                let r366: vec3<f32> = vec3<f32>(r325) * r364;
                let r369: vec3<f32> = vec3<f32>(r350) * r366;
                let r372: vec3<f32> = vec3<f32>(r350) * r369;
                let r373: vec3<f32> = r372 + r397;
                r401 = r373;
            } else {
                r401 = r397;
            }
            r402 = r344;
            r403 = r401;
        } else {
            r402 = r395;
            r403 = r397;
        }
        let r375: i32 = r399 + 1i;
        let r636: bool = r375 < 16i;
        if (r636) {
        } else {
            r638 = r402;
            r639 = r403;
            break;
        }
        let next_r393 = r276;
        let next_r395 = r402;
        let next_r397 = r403;
        let next_r399 = r375;
        r393 = next_r393;
        r395 = next_r395;
        r397 = next_r397;
        r399 = next_r399;
        continue;
    }
    let r377: f32 = r638 * 0.125f;
    let r378: f32 = 1.0f - r377;
    let r379: f32 = clamp(r378, 0.0f, 1.0f);
    let r380: f32 = pow(r379, 1.6f);
    let r514: vec3<f32> = vec3<f32>(r380, r380, r380);
    let r385: vec3<f32> = r639 * vec3<f32>(0.071875f);
    let r386: vec3<f32> = r385 + r514;
    let r389: f32 = min(r70, 65504.0f);
    let r390: vec4<f32> = vec4<f32>(r386, r389);
    let r391: linearWorld_T1 = linearWorld_T1(r390);
    return reduceDepth_Out(r391.m0);
}

struct resolveDepth_Out {
    @location(0) m0: vec4<f32>,
}
@fragment
fn resolveDepth(@builtin(position) b6: vec4<f32>) -> resolveDepth_Out {
    let r3: vec4<f32> = b6;
    let r7: f32 = linearWorld_g4.m5;
    let r8: bool = r7 > 0.0f;
    let r11: f32 = linearWorld_g6[16u];
    let r12: f32 = select(1.0f, r11, r8);
    let r15: vec2<f32> = r3.xy;
    let r16: vec2<i32> = vec2<i32>(r15);
    let r19: vec2<u32> = textureDimensions(linearWorld_g2);
    let r20: vec2<i32> = vec2<i32>(r19);
    let r24: vec4<f32> = textureLoad(linearWorld_g2, r16, 0);
    let r25: vec3<f32> = r24.xyz;
    let r29: f32 = linearWorld_g4.m15;
    let r30: bool = r29 > 0.0f;
    let r33: f32 = linearWorld_g4.m16;
    let r34: bool = r33 > 0.0f;
    let r35: bool = r30 | r34;
    var r77: vec3<f32>;
    if (r35) {
        let r476: f32 = linearWorld_g4.m12;
        let r478: f32 = linearWorld_g4.m13;
        let r480: f32 = linearWorld_g4.m14;
        let r82: vec4<f32> = vec4f(textureLoad(linearWorld_g9, r16, 0), 0., 0., 1.);
        let r83: f32 = r82[0u];
        let r87: f32 = r476 / r478;
        let r88: f32 = mix(1.0f, r87, r83);
        let r89: f32 = r476 / r88;
        let r90: vec2<u32> = textureDimensions(linearWorld_g10);
        let r91: vec2<i32> = vec2<i32>(r90);
        let r92: vec2<i32> = r16 / vec2<i32>(2i);
        let r94: f32 = r89 * r480;
        let r95: f32 = r94 * 2.0f;
        let r96: vec2<u32> = textureDimensions(linearWorld_g9);
        let r97: u32 = r96[1u];
        let r98: f32 = f32(r97);
        let r99: f32 = r95 / r98;
        let r100: f32 = max(r99, 0.001f);
        let r101: vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
        var r102: vec4<f32> = r101;
        var r103: i32 = 0i;
        var r469: vec4<f32>;
        loop {
            var r105: vec4<f32> = r102;
            var r106: i32 = 0i;
            var r465: vec4<f32>;
            loop {
                let r108: vec2<i32> = vec2<i32>(r106, r103);
                let r109: vec2<i32> = r92 + r108;
                let r110: vec2<i32> = r109 - vec2<i32>(1i);
                let r111: vec2<i32> = r110 * vec2<i32>(2i);
                let r112: vec2<i32> = r111 + vec2<i32>(1i);
                let r113: vec2<i32> = r112 - r16;
                let r114: vec2<f32> = vec2<f32>(r113);
                let r115: vec2<f32> = abs(r114);
                let r116: vec2<f32> = vec2<f32>(1.0f, 1.0f);
                let r117: vec2<f32> = r115 * vec2<f32>(0.25f);
                let r118: vec2<f32> = r116 - r117;
                let r119: vec2<f32> = vec2<f32>(3.0f, 3.0f);
                let r120: vec2<f32> = r119 - r115;
                let r121: vec2<f32> = r120 * vec2<f32>(0.5f);
                let r122: vec2<f32> = min(r118, r121);
                let r123: vec2<i32> = vec2<i32>(0i, 0i);
                let r124: vec2<i32> = r91 - vec2<i32>(1i);
                let r125: vec2<i32> = clamp(r110, r123, r124);
                let r126: vec4<f32> = textureLoad(linearWorld_g10, r125, 0);
                let r127: f32 = r126[3u];
                let r128: f32 = r127 - r89;
                let r129: f32 = r100 * 4.0f;
                let r130: f32 = r128 / r129;
                let r131: f32 = r122[0u];
                let r132: f32 = r122[1u];
                let r133: f32 = r131 * r132;
                let r134: f32 = r130 * r130;
                let r135: f32 = r134 + 1.0f;
                let r136: f32 = r133 / r135;
                let r137: vec3<f32> = r126.xyz;
                let r138: vec4<f32> = vec4<f32>(r137, 1.0f);
                let r139: vec4<f32> = vec4<f32>(r136) * r138;
                let r140: vec4<f32> = r105 + r139;
                let r141: i32 = r106 + 1i;
                let r464: bool = r141 < 3i;
                if (r464) {
                } else {
                    r465 = r140;
                    break;
                }
                let next_r105 = r140;
                let next_r106 = r141;
                r105 = next_r105;
                r106 = next_r106;
                continue;
            }
            let r144: i32 = r103 + 1i;
            let r468: bool = r144 < 3i;
            if (r468) {
            } else {
                r469 = r465;
                break;
            }
            let next_r102 = r465;
            let next_r103 = r144;
            r102 = next_r102;
            r103 = next_r103;
            continue;
        }
        let r147: vec3<f32> = vec3<f32>(1.0f, 1.0f, 1.0f);
        let r148: vec3<f32> = r469.xyz;
        let r149: f32 = r469[3u];
        let r150: f32 = max(r149, 0.0001f);
        let r151: vec3<f32> = r148 / vec3<f32>(r150);
        let r153: f32 = smoothstep(0.0f, 0.5f, r149);
        let r154: vec3<f32> = vec3<f32>(r153, r153, r153);
        let r155: vec3<f32> = mix(r147, r151, r154);
        let r43: vec3<f32> = r25 * r155;
        r77 = r43;
    } else {
        r77 = r25;
    }
    let r46: vec3<f32> = vec3<f32>(r12) * r77;
    let r49: f32 = linearWorld_g4.m17;
    let r50: bool = r49 > 0.0f;
    var r78: vec3<f32>;
    if (r50) {
        let r482: f32 = linearWorld_g4.m18;
        let r484: f32 = linearWorld_g4.m19;
        let r62: vec2<f32> = vec2<f32>(r20);
        let r63: vec2<f32> = r15 / r62;
        let r156: vec2<f32> = vec2<f32>(1.2f) / r62;
        let r162: vec4<f32> = textureSampleLevel(linearWorld_g2, linearWorld_g8, r63, 0.0f);
        let r163: vec3<f32> = r162.xyz;
        let r164: vec3<f32> = vec3<f32>(r12) * r163;
        let r165: f32 = r164[0u];
        let r166: f32 = r164[1u];
        let r167: f32 = max(r165, r166);
        let r168: f32 = r164[2u];
        let r169: f32 = max(r167, r168);
        let r171: f32 = max(r482, 0.001f);
        let r173: f32 = r484 - r171;
        let r175: f32 = r484 + 1.0f;
        let r176: f32 = smoothstep(r173, r175, r169);
        let r177: vec3<f32> = vec3<f32>(8.0f, 8.0f, 8.0f);
        let r178: vec3<f32> = min(r164, r177);
        let r179: vec3<f32> = vec3<f32>(r176) * r178;
        let r180: vec3<f32> = r179 * vec3<f32>(0.140625f);
        var r181: vec3<f32> = r180;
        var r182: i32 = 0i;
        var r473: vec3<f32>;
        loop {
            let r184: i32 = r182 & 1i;
            let r185: bool = r184 != 0i;
            let r186: f32 = select(-1.0f, 1.0f, r185);
            let r187: i32 = r182 & 2i;
            let r188: bool = r187 != 0i;
            let r189: f32 = select(-1.0f, 1.0f, r188);
            let r190: vec2<f32> = vec2<f32>(r186, r189);
            let r191: vec2<f32> = r156 * r190;
            let r192: vec2<f32> = r63 + r191;
            let r198: vec4<f32> = textureSampleLevel(linearWorld_g2, linearWorld_g8, r192, 0.0f);
            let r199: vec3<f32> = r198.xyz;
            let r200: vec3<f32> = vec3<f32>(r12) * r199;
            let r201: f32 = r200[0u];
            let r202: f32 = r200[1u];
            let r203: f32 = max(r201, r202);
            let r204: f32 = r200[2u];
            let r205: f32 = max(r203, r204);
            let r212: f32 = smoothstep(r173, r175, r205);
            let r214: vec3<f32> = min(r177, r200);
            let r215: vec3<f32> = vec3<f32>(r212) * r214;
            let r216: vec3<f32> = r215 * vec3<f32>(0.09765625f);
            let r217: vec3<f32> = r181 + r216;
            let r220: f32 = r186 + r189;
            let r223: f32 = r186 - r189;
            let r224: vec2<f32> = vec2<f32>(r220, r223);
            let r225: vec2<f32> = r156 * r224;
            let r226: vec2<f32> = r225 * vec2<f32>(0.5f);
            let r227: vec2<f32> = r63 + r226;
            let r233: vec4<f32> = textureSampleLevel(linearWorld_g2, linearWorld_g8, r227, 0.0f);
            let r234: vec3<f32> = r233.xyz;
            let r235: vec3<f32> = vec3<f32>(r12) * r234;
            let r236: f32 = r235[0u];
            let r237: f32 = r235[1u];
            let r238: f32 = max(r236, r237);
            let r239: f32 = r235[2u];
            let r240: f32 = max(r238, r239);
            let r247: f32 = smoothstep(r173, r175, r240);
            let r249: vec3<f32> = min(r177, r235);
            let r250: vec3<f32> = vec3<f32>(r247) * r249;
            let r251: vec3<f32> = r250 * vec3<f32>(0.1171875f);
            let r252: vec3<f32> = r217 + r251;
            let r253: i32 = r182 + 1i;
            let r472: bool = r253 < 4i;
            if (r472) {
            } else {
                r473 = r252;
                break;
            }
            let next_r181 = r252;
            let next_r182 = r253;
            r181 = next_r181;
            r182 = next_r182;
            continue;
        }
        let r68: vec3<f32> = vec3<f32>(r49) * r473;
        let r69: vec3<f32> = r46 + r68;
        r78 = r69;
    } else {
        r78 = r46;
    }
    let r486: f32 = linearWorld_g4.m4;
    let r256: vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    var r343: vec3<f32>;
    loop {
        let r258: bool = r486 == 4.0f;
        if (r258) {
            let r259: vec3<f32> = vec3<f32>(0.54481477f, 0.14041695f, 0.08881042f);
            let r260: vec3<f32> = vec3<f32>(0.3737874f, 0.7541376f, 0.17887175f);
            let r261: vec3<f32> = vec3<f32>(0.081397854f, 0.1054455f, 0.7323178f);
            let r262: mat3x3<f32> = mat3x3<f32>(r259, r260, r261);
            let r263: vec3<f32> = r262 * r78;
            let r264: vec3<f32> = vec3<f32>(1.25f, 1.25f, 1.25f);
            let r265: vec3<f32> = pow(r263, r264);
            let r266: vec3<f32> = r263 - vec3<f32>(0.18f);
            let r267: vec3<f32> = r266 * vec3<f32>(1.025f);
            let r268: vec3<f32> = r266 / vec3<f32>(324.4151f);
            let r269: vec3<f32> = r268 + vec3<f32>(1.0f);
            let r270: vec3<f32> = r267 * r269;
            let r272: vec3<f32> = r267 / vec3<f32>(0.82f);
            let r273: vec3<f32> = r272 + vec3<f32>(1.0f);
            let r274: vec3<f32> = r270 / r273;
            let r275: vec3<f32> = r274 + vec3<f32>(0.18f);
            let r276: vec3<f32> = vec3<f32>(0.18f, 0.18f, 0.18f);
            let r277: vec3<bool> = r263 < r276;
            let r278: vec3<f32> = r265 + vec3<f32>(0.53411156f);
            let r279: vec3<f32> = r265 / r278;
            let r280: vec3<f32> = select(r275, r279, r277);
            let r281: vec3<f32> = vec3<f32>(1.9648874f, -0.29931337f, -0.16435274f);
            let r282: vec3<f32> = vec3<f32>(-0.8559885f, 1.326398f, -0.23818398f);
            let r283: vec3<f32> = vec3<f32>(-0.108898915f, -0.0270846f, 1.4025367f);
            let r284: mat3x3<f32> = mat3x3<f32>(r281, r282, r283);
            let r285: vec3<f32> = vec3<f32>(1.0f, 1.0f, 1.0f);
            let r286: vec3<f32> = min(r280, r285);
            let r287: vec3<f32> = r284 * r286;
            r343 = r287;
            break;
        }
        let r289: bool = r486 == 3.0f;
        if (r289) {
            let r290: vec3<f32> = vec3<f32>(0.59719f, 0.35458f, 0.04823f);
            let r291: vec3<f32> = vec3<f32>(0.076f, 0.90834f, 0.01566f);
            let r292: vec3<f32> = vec3<f32>(0.0284f, 0.13383f, 0.83777f);
            let r293: mat3x3<f32> = mat3x3<f32>(r290, r291, r292);
            let r294: vec3<f32> = vec3<f32>(1.60475f, -0.53108f, -0.07367f);
            let r295: vec3<f32> = vec3<f32>(-0.10208f, 1.10813f, -0.00605f);
            let r296: vec3<f32> = vec3<f32>(-0.00327f, -0.07276f, 1.07602f);
            let r297: mat3x3<f32> = mat3x3<f32>(r294, r295, r296);
            let r298: vec3<f32> = r78 * vec3<f32>(1.8f);
            let r299: vec3<f32> = r298 * r293;
            let r300: vec3<f32> = r299 + vec3<f32>(0.0245786f);
            let r301: vec3<f32> = r299 * r300;
            let r302: vec3<f32> = r301 - vec3<f32>(0.000090537f);
            let r303: vec3<f32> = r299 * vec3<f32>(0.983729f);
            let r304: vec3<f32> = r303 + vec3<f32>(0.432951f);
            let r305: vec3<f32> = r299 * r304;
            let r306: vec3<f32> = r305 + vec3<f32>(0.238081f);
            let r307: vec3<f32> = r302 / r306;
            let r308: vec3<f32> = r307 * r297;
            let r317: vec3<f32> = vec3<f32>(0.78107125f, 0.78107125f, 0.78107125f);
            let r318: vec3<f32> = r308 / r317;
            r343 = r318;
            break;
        }
        let r320: bool = r486 == 2.0f;
        if (r320) {
            let r321: vec3<f32> = r78 * vec3<f32>(0.88f);
            let r322: vec3<f32> = r321 + vec3<f32>(0.06f);
            let r323: vec3<f32> = r78 * r322;
            let r324: vec3<f32> = r323 + vec3<f32>(0.002f);
            let r326: vec3<f32> = r321 + vec3<f32>(0.6f);
            let r327: vec3<f32> = r78 * r326;
            let r328: vec3<f32> = r327 + vec3<f32>(0.06f);
            let r329: vec3<f32> = r324 / r328;
            let r330: vec3<f32> = r329 - vec3<f32>(0.033333335f);
            let r341: vec3<f32> = vec3<f32>(0.57835495f, 0.57835495f, 0.57835495f);
            let r342: vec3<f32> = r330 / r341;
            r343 = r342;
            break;
        }
        r343 = r78;
        break;
    }
    let r344: vec3<f32> = max(r256, r343);
    let r345: vec3<f32> = vec3<f32>(0.0031308f, 0.0031308f, 0.0031308f);
    let r346: vec3<bool> = r344 < r345;
    let r347: vec3<f32> = r344 * vec3<f32>(12.92f);
    let r348: vec3<f32> = vec3<f32>(0.41666666f, 0.41666666f, 0.41666666f);
    let r349: vec3<f32> = pow(r344, r348);
    let r350: vec3<f32> = r349 * vec3<f32>(1.055f);
    let r351: vec3<f32> = r350 - vec3<f32>(0.055f);
    let r352: vec3<f32> = select(r351, r347, r346);
    var r401: vec3<f32>;
    loop {
        let r355: vec2<u32> = textureDimensions(linearWorld_g7);
        let r356: u32 = r355[1u];
        let r357: bool = r356 < 2u;
        let r358: u32 = r355[0u];
        let r361: u32 = r356 * r356;
        let r362: bool = r358 != r361;
        let r363: bool = r357 | r362;
        if (r363) {
            r401 = r352;
            break;
        }
        let r365: f32 = f32(r356);
        let r366: vec3<f32> = r352 * vec3<f32>(r365);
        let r367: vec3<f32> = r366 - vec3<f32>(0.5f);
        let r369: f32 = r365 - 1.0f;
        let r370: vec3<f32> = vec3<f32>(r369, r369, r369);
        let r371: vec3<f32> = clamp(r367, r256, r370);
        let r372: f32 = r371[2u];
        let r373: f32 = floor(r372);
        let r374: vec2<f32> = r371.xy;
        let r375: vec2<f32> = r374 + vec2<f32>(0.5f);
        let r376: vec2<f32> = vec2<f32>(r355);
        let r377: vec2<f32> = r375 / r376;
        let r379: f32 = r373 / r365;
        let r380: vec2<f32> = vec2<f32>(r379, 0.0f);
        let r381: vec2<f32> = r377 + r380;
        let r384: vec4<f32> = textureSampleLevel(linearWorld_g7, linearWorld_g8, r381, 0.0f);
        let r385: vec3<f32> = r384.xyz;
        let r387: f32 = r373 + 1.0f;
        let r389: f32 = min(r369, r387);
        let r390: f32 = r389 / r365;
        let r391: vec2<f32> = vec2<f32>(r390, 0.0f);
        let r392: vec2<f32> = r377 + r391;
        let r395: vec4<f32> = textureSampleLevel(linearWorld_g7, linearWorld_g8, r392, 0.0f);
        let r396: vec3<f32> = r395.xyz;
        let r398: f32 = r372 - r373;
        let r399: vec3<f32> = vec3<f32>(r398, r398, r398);
        let r400: vec3<f32> = mix(r385, r396, r399);
        r401 = r400;
        break;
    }
    let r402: vec4<f32> = vec4<f32>(r401, 1.0f);
    let r76: linearWorld_T1 = linearWorld_T1(r402);
    return resolveDepth_Out(r76.m0);
}

