struct prepare_T0 {
    @align(16) m0: u32,
    m1: u32,
    m2: u32,
    m3: u32,
    m4: u32,
    m5: u32,
    m6: u32,
    m7: u32,
}

@group(0) @binding(0) var<uniform> prepare_g0: prepare_T0;
@group(0) @binding(1) var<storage, read> prepare_g1: array<u32>;
@group(0) @binding(2) var<storage, read_write> prepare_g2: array<u32>;

struct prepare_T1 {
    m0: vec3<u32>,
}

struct prepare_T2 {
    m0: prepare_T1,
}

@compute @workgroup_size(64, 1, 1)
fn prepare(@builtin(global_invocation_id) b13: vec3<u32>) {
    let r3: vec3<u32> = b13;
    let r4: u32 = r3[0u];
    let r9: u32 = prepare_g0.m5;
    let r10: bool = r4 >= r9;
    if (r10) {
        return;
    }
    let r13: u32 = prepare_g0.m2;
    let r14: bool = r13 == 0u;
    if (r14) {
        let r17: u32 = prepare_g0.m3;
        let r18: bool = r17 == 1u;
        if (r18) {
            let r21: u32 = prepare_g0.m0;
            let r24: u32 = prepare_g1[0u];
            let r25: u32 = min(r21, r24);
            prepare_g2[0u] = r25;
            let r30: u32 = prepare_g0.m1;
            let r33: u32 = prepare_g1[1u];
            let r34: u32 = min(r30, r33);
            prepare_g2[1u] = r34;
            let r39: u32 = prepare_g0.m7;
            let r42: u32 = prepare_g1[2u];
            let r43: u32 = min(r39, r42);
            prepare_g2[2u] = r43;
            return;
        }
        let r48: u32 = prepare_g0.m0;
        let r51: u32 = prepare_g1[0u];
        let r52: u32 = min(r48, r51);
        let r53: u32 = r52 + 63u;
        let r54: u32 = r53 / 64u;
        let r57: u32 = r54 + 65534u;
        let r58: u32 = r57 / 65535u;
        let r59: u32 = max(r58, 1u);
        let r63: u32 = r54 + r59;
        let r64: u32 = r63 - 1u;
        let r66: u32 = r64 / r59;
        prepare_g2[0u] = r66;
        prepare_g2[1u] = r59;
        prepare_g2[2u] = 1u;
        return;
    }
    let r76: u32 = prepare_g0.m1;
    let r80: u32 = prepare_g0.m0;
    let r83: u32 = prepare_g1[0u];
    let r84: u32 = min(r80, r83);
    let r91: u32 = prepare_g0.m3;
    let r92: u32 = r91 & 128u;
    let r93: bool = r92 != 0u;
    var r231: u32;
    var r232: u32;
    var r233: u32;
    var r234: u32;
    var r235: u32;
    if (r93) {
        let r97: u32 = r91 & 8u;
        let r98: bool = r97 != 0u;
        let r107: u32 = select(r76, r13, r98);
        let r111: u32 = prepare_g0.m4;
        let r115: u32 = prepare_g0.m6;
        let r116: u32 = r4 * r115;
        let r117: u32 = r111 + r116;
        let r122: u32 = prepare_g1[r117];
        let r125: u32 = r117 + 1u;
        let r127: u32 = prepare_g1[r125];
        let r130: u32 = r117 + 2u;
        let r132: u32 = prepare_g1[r130];
        var r224: u32;
        var r225: u32;
        if (r98) {
            let r136: u32 = r117 + 3u;
            let r138: u32 = prepare_g1[r136];
            r224 = r138;
            r225 = 0u;
        } else {
            let r141: u32 = r117 + 3u;
            let r143: u32 = prepare_g1[r141];
            let r146: u32 = r117 + 4u;
            let r148: u32 = prepare_g1[r146];
            r224 = r148;
            r225 = r143;
        }
        let r152: u32 = prepare_g0.m7;
        let r153: bool = r122 > r152;
        let r158: bool = r127 > r80;
        let r159: bool = r153 | r158;
        let r162: bool = r132 > r107;
        let r163: bool = r159 | r162;
        let r167: u32 = r107 - r132;
        let r168: bool = r122 > r167;
        let r169: bool = r163 | r168;
        let r172: u32 = 0u - r225;
        let r173: u32 = min(r172, r225);
        let r177: bool = r173 >= r13;
        let r178: bool = r169 | r177;
        let r180: bool = r127 > 0u;
        let r183: u32 = r127 - 1u;
        let r184: u32 = 4294967295u - r183;
        let r185: bool = r224 > r184;
        let r186: bool = r180 & r185;
        let r187: bool = r178 | r186;
        var r226: u32;
        var r227: u32;
        var r228: u32;
        var r229: u32;
        var r230: u32;
        if (r187) {
            r226 = 0u;
            r227 = 0u;
            r228 = 0u;
            r229 = 0u;
            r230 = 0u;
        } else {
            r226 = r122;
            r227 = r127;
            r228 = r132;
            r229 = r225;
            r230 = r224;
        }
        r231 = r226;
        r232 = r227;
        r233 = r228;
        r234 = r230;
        r235 = r229;
    } else {
        r231 = r76;
        r232 = r84;
        r233 = 0u;
        r234 = 0u;
        r235 = 0u;
    }
    let r189: u32 = r4 * 64u;
    prepare_g2[r189] = r234;
    let r198: u32 = r189 + 1u;
    prepare_g2[r198] = r4;
    let r203: u32 = r189 + 4u;
    prepare_g2[r203] = r231;
    let r208: u32 = r189 + 5u;
    prepare_g2[r208] = r232;
    let r213: u32 = r189 + 6u;
    prepare_g2[r213] = r233;
    let r218: u32 = r189 + 7u;
    prepare_g2[r218] = r235;
    let r222: u32 = r189 + 8u;
    prepare_g2[r222] = 0u;
    return;
}

