struct CameraUniform {
    view_proj: mat4x4<f32>,
    eye_pos: vec4<f32>,
    fog_color: vec4<f32>,
}

struct MaterialUniform {
    flags: vec4<u32>, // x = is_sky
}

@group(0) @binding(0)
var<uniform> u_cam: CameraUniform;

@group(0) @binding(1)
var t_lightmap: texture_2d<f32>;

@group(0) @binding(2)
var s_lightmap: sampler;

@group(1) @binding(0)
var t_albedo: texture_2d<f32>;

@group(1) @binding(1)
var s_albedo: sampler;

@group(1) @binding(2)
var<uniform> u_mat: MaterialUniform;

struct VsIn {
    @location(0) pos: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) uv: vec2<f32>,
    @location(3) lm_uv: vec2<f32>,
}

struct VsOut {
    @builtin(position) clip_pos: vec4<f32>,
    @location(0) world_pos: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) uv: vec2<f32>,
    @location(3) lm_uv: vec2<f32>,
}

@vertex
fn vs_main(in: VsIn) -> VsOut {
    var out: VsOut;
    out.clip_pos = u_cam.view_proj * vec4<f32>(in.pos, 1.0);
    out.world_pos = in.pos;
    out.normal = in.normal;
    out.uv = in.uv;
    out.lm_uv = in.lm_uv;
    return out;
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
    if u_mat.flags.x != 0u {
        let dir = normalize(in.world_pos - u_cam.eye_pos.xyz);
        let h = clamp(dir.z * 0.5 + 0.5, 0.0, 1.0);
        let horizon = vec3<f32>(0.55, 0.62, 0.72);
        let zenith = vec3<f32>(0.14, 0.24, 0.42);
        let ground = vec3<f32>(0.18, 0.17, 0.20);
        let sky = select(
            mix(ground, horizon, smoothstep(0.35, 0.52, h)),
            mix(horizon, zenith, smoothstep(0.50, 0.92, h)),
            dir.z >= 0.0,
        );
        return vec4<f32>(sky, 1.0);
    }

    let albedo = textureSample(t_albedo, s_albedo, in.uv);
    if albedo.a < 0.5 {
        discard;
    }

    // GoldSrc lightmaps are stored in sRGB-ish 0..1 with 2x overbright scaling.
    let lm = textureSample(t_lightmap, s_lightmap, in.lm_uv).rgb;
    let n = normalize(in.normal);
    let hemi = 0.06 + 0.06 * (n.z * 0.5 + 0.5);
    let lit = albedo.rgb * (lm * 2.15 + vec3<f32>(hemi));

    // Gentle distance fog for depth readability in large rooms / surf ramps.
    let dist = length(in.world_pos - u_cam.eye_pos.xyz);
    let fog_t = smoothstep(900.0, 5200.0, dist) * 0.55;
    let final_rgb = mix(lit, u_cam.fog_color.rgb, fog_t);

    return vec4<f32>(final_rgb, 1.0);
}
