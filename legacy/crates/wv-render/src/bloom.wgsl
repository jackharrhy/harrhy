@group(0) @binding(0)
var t_src: texture_2d<f32>;

@group(0) @binding(1)
var s_linear: sampler;

struct BloomParams {
    texel_size: vec2<f32>,
    threshold: f32,
    knee: f32,
    filter_radius: f32,
    _pad0: f32,
    _pad1: f32,
    _pad2: f32,
}

@group(0) @binding(2)
var<uniform> u_bloom: BloomParams;

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
}

@vertex
fn vs_fullscreen(@builtin(vertex_index) vid: u32) -> VsOut {
    var out: VsOut;
    let x = f32((vid << 1u) & 2u);
    let y = f32(vid & 2u);
    out.pos = vec4<f32>(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0);
    out.uv = vec2<f32>(x, y);
    return out;
}

fn sanitize_hdr(c: vec3<f32>) -> vec3<f32> {
    let finite_or_inf = select(vec3<f32>(0.0), c, c == c);
    let non_neg = select(vec3<f32>(0.0), finite_or_inf, finite_or_inf > vec3<f32>(0.0));
    return min(non_neg, vec3<f32>(65504.0));
}

fn karis_weight(c: vec3<f32>) -> f32 {
    let luma = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
    return 1.0 / (1.0 + max(luma, 0.0));
}

fn quadratic_threshold(c_in: vec3<f32>, threshold: f32, knee: f32) -> vec3<f32> {
    let c = sanitize_hdr(c_in);
    let lum = max(c.r, max(c.g, c.b));
    let k = max(knee, 1e-4);
    let rq = clamp(lum - threshold + k, 0.0, 2.0 * k);
    let soft = (rq * rq) / (4.0 * k);
    let contrib = max(soft, lum - threshold) / max(lum, 1e-5);
    return min(c * max(contrib, 0.0), vec3<f32>(65504.0));
}

@fragment
fn fs_prefilter_downsample(in: VsOut) -> @location(0) vec4<f32> {
    let t = u_bloom.texel_size;
    let s0 = sanitize_hdr(textureSample(t_src, s_linear, in.uv + vec2<f32>(-t.x, -t.y)).rgb);
    let s1 = sanitize_hdr(textureSample(t_src, s_linear, in.uv + vec2<f32>(t.x, -t.y)).rgb);
    let s2 = sanitize_hdr(textureSample(t_src, s_linear, in.uv + vec2<f32>(-t.x, t.y)).rgb);
    let s3 = sanitize_hdr(textureSample(t_src, s_linear, in.uv + vec2<f32>(t.x, t.y)).rgb);

    let c0 = quadratic_threshold(s0, u_bloom.threshold, u_bloom.knee);
    let c1 = quadratic_threshold(s1, u_bloom.threshold, u_bloom.knee);
    let c2 = quadratic_threshold(s2, u_bloom.threshold, u_bloom.knee);
    let c3 = quadratic_threshold(s3, u_bloom.threshold, u_bloom.knee);

    let w0 = karis_weight(c0);
    let w1 = karis_weight(c1);
    let w2 = karis_weight(c2);
    let w3 = karis_weight(c3);
    let sum = c0 * w0 + c1 * w1 + c2 * w2 + c3 * w3;
    let wsum = max(w0 + w1 + w2 + w3, 1e-5);
    return vec4<f32>(sanitize_hdr(sum / wsum), 1.0);
}

// 13-tap Jimenez downsample filter
@fragment
fn fs_downsample(in: VsOut) -> @location(0) vec4<f32> {
    let x = u_bloom.texel_size.x;
    let y = u_bloom.texel_size.y;
    let uv = in.uv;

    let a = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(-2.0 * x, 2.0 * y)).rgb);
    let b = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(0.0, 2.0 * y)).rgb);
    let c = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(2.0 * x, 2.0 * y)).rgb);

    let d = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(-2.0 * x, 0.0)).rgb);
    let e = sanitize_hdr(textureSample(t_src, s_linear, uv).rgb);
    let f = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(2.0 * x, 0.0)).rgb);

    let g = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(-2.0 * x, -2.0 * y)).rgb);
    let h = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(0.0, -2.0 * y)).rgb);
    let i = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(2.0 * x, -2.0 * y)).rgb);

    let j = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(-x, y)).rgb);
    let k = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(x, y)).rgb);
    let l = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(-x, -y)).rgb);
    let m = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(x, -y)).rgb);

    var out_c = e * 0.125;
    out_c += (a + c + g + i) * 0.03125;
    out_c += (b + d + f + h) * 0.0625;
    out_c += (j + k + l + m) * 0.125;
    return vec4<f32>(sanitize_hdr(out_c), 1.0);
}

// 9-tap tent upsample (additive blended into the target mip)
@fragment
fn fs_upsample(in: VsOut) -> @location(0) vec4<f32> {
    let x = u_bloom.texel_size.x * u_bloom.filter_radius;
    let y = u_bloom.texel_size.y * u_bloom.filter_radius;
    let uv = in.uv;

    let a = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(-x, y)).rgb);
    let b = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(0.0, y)).rgb);
    let c = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(x, y)).rgb);

    let d = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(-x, 0.0)).rgb);
    let e = sanitize_hdr(textureSample(t_src, s_linear, uv).rgb);
    let f = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(x, 0.0)).rgb);

    let g = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(-x, -y)).rgb);
    let h = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(0.0, -y)).rgb);
    let i = sanitize_hdr(textureSample(t_src, s_linear, uv + vec2<f32>(x, -y)).rgb);

    var upsample = e * 4.0;
    upsample += (b + d + f + h) * 2.0;
    upsample += a + c + g + i;
    return vec4<f32>(sanitize_hdr(upsample * (1.0 / 16.0)), 1.0);
}
