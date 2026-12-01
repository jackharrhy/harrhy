@group(0) @binding(0)
var t_hdr: texture_2d<f32>;

@group(0) @binding(1)
var t_bloom: texture_2d<f32>;

@group(0) @binding(2)
var s_linear: sampler;

@group(0) @binding(3)
var s_nearest: sampler;

struct TonemapParams {
    exposure: f32,
    bloom_intensity: f32,
    hdr_headroom: f32,
    tonemap_mode: u32, // 0 = AgX, 1 = ACES
    encode_srgb: u32,
    nearest_filter: u32,
    edr_output: u32,
    _pad: u32,
}

@group(0) @binding(4)
var<uniform> u_tm: TonemapParams;

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
}

@vertex
fn vs_tonemap(@builtin(vertex_index) vid: u32) -> VsOut {
    var out: VsOut;
    let x = f32((vid << 1u) & 2u);
    let y = f32(vid & 2u);
    out.pos = vec4<f32>(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0);
    out.uv = vec2<f32>(x, y);
    return out;
}

fn agx_default_contrast_approx(x: vec3<f32>) -> vec3<f32> {
    let x2 = x * x;
    let x4 = x2 * x2;
    return 15.5 * x4 * x2
        - 40.14 * x4 * x
        + 31.96 * x4
        - 6.868 * x2 * x
        + 0.4298 * x2
        + 0.1191 * x
        - 0.00232;
}

fn sanitize_hdr(c: vec3<f32>) -> vec3<f32> {
    let finite_or_inf = select(vec3<f32>(0.0), c, c == c);
    let non_neg = select(vec3<f32>(0.0), finite_or_inf, finite_or_inf > vec3<f32>(0.0));
    return min(non_neg, vec3<f32>(65504.0));
}

fn sanitize_scalar(v: f32, fallback: f32) -> f32 {
    return select(fallback, v, v == v);
}

fn tonemap_agx(color: vec3<f32>) -> vec3<f32> {
    let agx_mat = mat3x3<f32>(
        vec3<f32>(0.842479062253094, 0.0423282422610123, 0.0423756549057051),
        vec3<f32>(0.0784335999999992, 0.878468636469772, 0.0784336),
        vec3<f32>(0.0792237451477643, 0.0791661274605434, 0.879142973793104),
    );
    let agx_mat_inv = mat3x3<f32>(
        vec3<f32>(1.19687900512017, -0.0528968517574562, -0.0529716355144438),
        vec3<f32>(-0.0980208811401368, 1.15190312990417, -0.0980434501171241),
        vec3<f32>(-0.0990297440797205, -0.0989611768448433, 1.15107367264116),
    );
    let min_ev = -12.47393;
    let max_ev = 4.026069;

    var v = max(agx_mat * sanitize_hdr(color), vec3<f32>(1e-6));
    v = clamp(log2(v), vec3<f32>(min_ev), vec3<f32>(max_ev));
    v = (v - min_ev) / (max_ev - min_ev);
    v = agx_default_contrast_approx(v);
    v = agx_mat_inv * v;
    // Approximate AgX sRGB-to-linear curve back to linear space for downstream sRGB output
    return clamp(pow(max(v, vec3<f32>(1e-5)), vec3<f32>(2.2)), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn tonemap_aces(x: vec3<f32>) -> vec3<f32> {
    let a = 2.51;
    let b = 0.03;
    let c = 2.43;
    let d = 0.59;
    let e = 0.14;
    let v = sanitize_hdr(x);
    return clamp((v * (a * v + b)) / (v * (c * v + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn edr_soft_knee(linear_in: vec3<f32>, headroom: f32) -> vec3<f32> {
    let linear = sanitize_hdr(linear_in);
    let base = select(tonemap_agx(linear), tonemap_aces(linear), u_tm.tonemap_mode == 1u);
    if headroom <= 1.01 {
        return base;
    }
    // Extend highlights smoothly above 1.0 up to `headroom` for Rgba16Float EDR swapchains
    let peak = max(linear.r, max(linear.g, linear.b));
    let excess = max(peak - 1.0, 0.0);
    let extra_scale = (headroom - 1.0) * (excess / max(excess + 1.5, 1e-4));
    let dir = linear / max(peak, 1e-4);
    return min(base + dir * extra_scale, vec3<f32>(65504.0));
}

fn linear_to_srgb(c: vec3<f32>) -> vec3<f32> {
    let safe = sanitize_hdr(c);
    let lo = safe * 12.92;
    let hi = 1.055 * pow(max(safe, vec3<f32>(1e-5)), vec3<f32>(1.0 / 2.4)) - 0.055;
    return select(hi, lo, safe <= vec3<f32>(0.0031308));
}

@fragment
fn fs_tonemap(in: VsOut) -> @location(0) vec4<f32> {
    let hdr = sanitize_hdr(select(
        textureSample(t_hdr, s_linear, in.uv).rgb,
        textureSample(t_hdr, s_nearest, in.uv).rgb,
        u_tm.nearest_filter != 0u,
    ));
    let bloom = sanitize_hdr(textureSample(t_bloom, s_linear, in.uv).rgb);
    let exposure = clamp(sanitize_scalar(u_tm.exposure, 1.0), 0.01, 64.0);
    let bloom_int = clamp(sanitize_scalar(u_tm.bloom_intensity, 0.0), 0.0, 16.0);
    let headroom = clamp(sanitize_scalar(u_tm.hdr_headroom, 1.0), 1.0, 16.0);
    let linear = min(hdr * exposure + bloom * bloom_int, vec3<f32>(65504.0));

    var out_rgb: vec3<f32>;
    if u_tm.edr_output != 0u {
        out_rgb = edr_soft_knee(linear, headroom);
    } else {
        // When SDR target is used, headroom lightly boosts pre-tonemap highlight punch while staying in [0, 1]
        let punch = 1.0 + clamp(headroom - 1.0, 0.0, 4.0) * 0.06;
        let scaled = min(linear * punch, vec3<f32>(65504.0));
        out_rgb = select(tonemap_agx(scaled), tonemap_aces(scaled), u_tm.tonemap_mode == 1u);
    }

    if u_tm.encode_srgb != 0u {
        out_rgb = linear_to_srgb(out_rgb);
    }
    return vec4<f32>(sanitize_hdr(out_rgb), 1.0);
}
