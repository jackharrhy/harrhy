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
        let r18: bool = r17 == 4294967295u;
        if (r18) {
            let r20: u32 = r4 * 64u;
            let r25: u32 = prepare_g2[r20];
            let r29: u32 = r20 + 1u;
            let r31: u32 = prepare_g2[r29];
            let r35: u32 = r20 + 2u;
            let r37: u32 = prepare_g2[r35];
            let r43: u32 = prepare_g1[r25];
            let r44: u32 = min(r31, r43);
            prepare_g2[r20] = 0u;
            prepare_g2[r29] = 0u;
            prepare_g2[r35] = 0u;
            let r60: u32 = r20 + 4u;
            prepare_g2[r60] = r37;
            let r65: u32 = r20 + 5u;
            prepare_g2[r65] = r44;
            let r69: u32 = r20 + 6u;
            prepare_g2[r69] = 0u;
            let r73: u32 = r20 + 7u;
            prepare_g2[r73] = 0u;
            let r77: u32 = r20 + 8u;
            prepare_g2[r77] = 0u;
            return;
        }
        let r82: bool = r17 == 1u;
        if (r82) {
            let r85: u32 = prepare_g0.m0;
            let r88: u32 = prepare_g1[0u];
            let r89: u32 = min(r85, r88);
            prepare_g2[0u] = r89;
            let r94: u32 = prepare_g0.m1;
            let r97: u32 = prepare_g1[1u];
            let r98: u32 = min(r94, r97);
            prepare_g2[1u] = r98;
            let r103: u32 = prepare_g0.m7;
            let r106: u32 = prepare_g1[2u];
            let r107: u32 = min(r103, r106);
            prepare_g2[2u] = r107;
            return;
        }
        let r112: u32 = prepare_g0.m0;
        let r115: u32 = prepare_g1[0u];
        let r116: u32 = min(r112, r115);
        let r117: u32 = r116 + 63u;
        let r118: u32 = r117 / 64u;
        let r121: u32 = r118 + 65534u;
        let r122: u32 = r121 / 65535u;
        let r123: u32 = max(r122, 1u);
        let r127: u32 = r118 + r123;
        let r128: u32 = r127 - 1u;
        let r130: u32 = r128 / r123;
        prepare_g2[0u] = r130;
        prepare_g2[1u] = r123;
        prepare_g2[2u] = 1u;
        return;
    }
    let r140: u32 = prepare_g0.m1;
    let r144: u32 = prepare_g0.m0;
    let r147: u32 = prepare_g1[0u];
    let r148: u32 = min(r144, r147);
    let r155: u32 = prepare_g0.m3;
    let r156: u32 = r155 & 128u;
    let r157: bool = r156 != 0u;
    var r295: u32;
    var r296: u32;
    var r297: u32;
    var r298: u32;
    var r299: u32;
    if (r157) {
        let r161: u32 = r155 & 8u;
        let r162: bool = r161 != 0u;
        let r171: u32 = select(r140, r13, r162);
        let r175: u32 = prepare_g0.m4;
        let r179: u32 = prepare_g0.m6;
        let r180: u32 = r4 * r179;
        let r181: u32 = r175 + r180;
        let r186: u32 = prepare_g1[r181];
        let r189: u32 = r181 + 1u;
        let r191: u32 = prepare_g1[r189];
        let r194: u32 = r181 + 2u;
        let r196: u32 = prepare_g1[r194];
        var r288: u32;
        var r289: u32;
        if (r162) {
            let r200: u32 = r181 + 3u;
            let r202: u32 = prepare_g1[r200];
            r288 = r202;
            r289 = 0u;
        } else {
            let r205: u32 = r181 + 3u;
            let r207: u32 = prepare_g1[r205];
            let r210: u32 = r181 + 4u;
            let r212: u32 = prepare_g1[r210];
            r288 = r212;
            r289 = r207;
        }
        let r216: u32 = prepare_g0.m7;
        let r217: bool = r186 > r216;
        let r222: bool = r191 > r144;
        let r223: bool = r217 | r222;
        let r226: bool = r196 > r171;
        let r227: bool = r223 | r226;
        let r231: u32 = r171 - r196;
        let r232: bool = r186 > r231;
        let r233: bool = r227 | r232;
        let r236: u32 = 0u - r289;
        let r237: u32 = min(r236, r289);
        let r241: bool = r237 >= r13;
        let r242: bool = r233 | r241;
        let r244: bool = r191 > 0u;
        let r247: u32 = r191 - 1u;
        let r248: u32 = 4294967295u - r247;
        let r249: bool = r288 > r248;
        let r250: bool = r244 & r249;
        let r251: bool = r242 | r250;
        var r290: u32;
        var r291: u32;
        var r292: u32;
        var r293: u32;
        var r294: u32;
        if (r251) {
            r290 = 0u;
            r291 = 0u;
            r292 = 0u;
            r293 = 0u;
            r294 = 0u;
        } else {
            r290 = r186;
            r291 = r191;
            r292 = r196;
            r293 = r289;
            r294 = r288;
        }
        r295 = r290;
        r296 = r291;
        r297 = r292;
        r298 = r294;
        r299 = r293;
    } else {
        r295 = r140;
        r296 = r148;
        r297 = 0u;
        r298 = 0u;
        r299 = 0u;
    }
    let r253: u32 = r4 * 64u;
    prepare_g2[r253] = r298;
    let r262: u32 = r253 + 1u;
    prepare_g2[r262] = r4;
    let r267: u32 = r253 + 4u;
    prepare_g2[r267] = r295;
    let r272: u32 = r253 + 5u;
    prepare_g2[r272] = r296;
    let r277: u32 = r253 + 6u;
    prepare_g2[r277] = r297;
    let r282: u32 = r253 + 7u;
    prepare_g2[r282] = r299;
    let r286: u32 = r253 + 8u;
    prepare_g2[r286] = 0u;
    return;
}

