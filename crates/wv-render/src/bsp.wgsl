struct CameraUniform {
    view_proj: mat4x4<f32>,
    eye_pos: vec4<f32>,      // xyz = eye, w = time_secs
    fog_color: vec4<f32>,    // rgb = fog, w = dark_floor (1.0 = moody dark floor, 0.0 = warm lift)
    sauce_flags: vec4<u32>,  // x = color_mode (0=24bit, 1=rgb565+bayer, 2=quake_bands+bayer), y = sky_mode (0=tremor_night, 1=dusk), z = overbright_glow, w = liquid_swell
}

struct MaterialUniform {
    flags: vec4<u32>, // x = is_sky, y = is_liquid
}

@group(0) @binding(0)
var<uniform> u_cam: CameraUniform;

@group(0) @binding(1)
var t_lightmap: texture_2d<f32>;

@group(0) @binding(2)
var s_lightmap: sampler;

@group(0) @binding(3)
var s_albedo: sampler;

@group(1) @binding(0)
var t_albedo: texture_2d<f32>;

@group(1) @binding(1)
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
    var pos = in.pos;
    if u_mat.flags.y != 0u && u_cam.sauce_flags.w != 0u {
        let t = u_cam.eye_pos.w;
        pos.z += sin(pos.x * 0.045 + t * 2.4) * 2.2 + cos(pos.y * 0.045 + t * 1.9) * 2.2;
    }
    var out: VsOut;
    out.clip_pos = u_cam.view_proj * vec4<f32>(pos, 1.0);
    out.world_pos = pos;
    out.normal = in.normal;
    out.uv = in.uv;
    out.lm_uv = in.lm_uv;
    return out;
}

fn bayer4x4(p: vec2<u32>) -> f32 {
    let x = p.x & 3u;
    let y = p.y & 3u;
    let idx = y * 4u + x;
    var m = array<f32, 16>(
         0.0,  8.0,  2.0, 10.0,
        12.0,  4.0, 14.0,  6.0,
         3.0, 11.0,  1.0,  9.0,
        15.0,  7.0, 13.0,  5.0,
    );
    return (m[idx] + 0.5) / 16.0 - 0.5;
}

fn hash21(p: vec2<f32>) -> f32 {
    let h = dot(p, vec2<f32>(127.1, 311.7));
    return fract(sin(h) * 43758.5453123);
}

fn render_tremor_sky(dir: vec3<f32>, time: f32) -> vec3<f32> {
    // Plush tremor cubic horizon-to-zenith falloff
    let up = clamp(dir.z, 0.0, 1.0);
    let t = pow(max(1.0 - up, 1e-5), 3.0);
    let zenith = vec3<f32>(0.025, 0.04, 0.095);
    let horizon = vec3<f32>(0.18, 0.22, 0.34);
    let nadir = vec3<f32>(0.02, 0.02, 0.03);
    var sky = select(
        mix(nadir, horizon, smoothstep(-0.35, 0.02, dir.z)),
        mix(zenith, horizon, t),
        dir.z >= 0.0,
    );

    // Deterministic twinkling starfield above horizon
    if dir.z > 0.04 {
        let az = atan2(dir.y, dir.x);
        let el = asin(clamp(dir.z, -1.0, 1.0));
        let cell = floor(vec2<f32>(az * 42.0, el * 42.0));
        let rnd = hash21(cell);
        if rnd > 0.968 {
            let local = fract(vec2<f32>(az * 42.0, el * 42.0)) - vec2<f32>(0.5);
            let d = length(local);
            let twinkle = 0.65 + 0.35 * sin(time * 2.5 + rnd * 90.0);
            let star = smoothstep(0.24, 0.04, d) * smoothstep(0.04, 0.22, dir.z) * twinkle;
            sky += vec3<f32>(0.90, 0.95, 1.05) * star * 1.45;
        }
    }

    // Moon disc with maria blotches + quadratic (1-r)^2 additive halo (>1.0 HDR corona)
    let moon_dir = normalize(vec3<f32>(0.52, 0.44, 0.73));
    let ang = acos(clamp(dot(dir, moon_dir), -1.0, 1.0));
    let moon_r = 0.058;
    let halo_r = 0.28;
    if ang < halo_r {
        let ht = clamp(1.0 - ang / halo_r, 0.0, 1.0);
        sky += vec3<f32>(0.25, 0.32, 0.48) * (ht * ht) * 0.95;
    }
    if ang < moon_r {
        let u_axis = normalize(cross(vec3<f32>(0.0, 0.0, 1.0), moon_dir));
        let v_axis = cross(moon_dir, u_axis);
        let local = vec2<f32>(dot(dir - moon_dir, u_axis), dot(dir - moon_dir, v_axis)) / moon_r;
        let maria = smoothstep(0.2, 0.75, sin(local.x * 4.5 + 0.7) * cos(local.y * 4.0 - 0.4));
        let moon_col = mix(vec3<f32>(1.85, 1.82, 1.70), vec3<f32>(0.95, 0.98, 1.02), maria * 0.45);
        let edge = smoothstep(moon_r, moon_r * 0.88, ang);
        sky = mix(sky, moon_col, edge);
    }

    return sky;
}

fn render_footbag_bsp_sky(dir: vec3<f32>) -> vec3<f32> {
    let ez = dir.z;
    let sun_dir = normalize(vec3<f32>(0.65, 0.58, 0.48));
    let zenith = vec3<f32>(0.20, 0.28, 0.38);
    let mid = vec3<f32>(0.36, 0.44, 0.52);
    let horizon = vec3<f32>(0.56, 0.61, 0.66);
    let nadir = vec3<f32>(0.03, 0.035, 0.045);

    var sky = select(
        mix(nadir, horizon, smoothstep(-0.6, 0.0, ez)),
        mix(mix(horizon, mid, pow(max(smoothstep(0.0, 0.42, ez), 1e-5), 0.78)), zenith, smoothstep(0.24, 0.96, ez)),
        ez >= 0.0,
    );
    let ang = acos(clamp(dot(dir, sun_dir), -1.0, 1.0));
    let sun_disc = smoothstep(0.045, 0.035, ang);
    let sun_halo = exp(-ang * 6.5) * 0.42 + exp(-ang * 2.2) * 0.14;
    sky += vec3<f32>(0.95, 0.92, 0.86) * (sun_disc * 2.2 + sun_halo);
    return sky;
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
    let time = u_cam.eye_pos.w;
    let pix = vec2<u32>(u32(in.clip_pos.x), u32(in.clip_pos.y));
    let dither = bayer4x4(pix);

    var final_rgb: vec3<f32>;

    if u_mat.flags.x != 0u {
        let dir = normalize(in.world_pos - u_cam.eye_pos.xyz);
        if u_cam.sauce_flags.y == 0u {
            final_rgb = render_tremor_sky(dir, time);
        } else if u_cam.sauce_flags.y == 2u {
            final_rgb = render_footbag_bsp_sky(dir);
        } else {
            let h = clamp(dir.z * 0.5 + 0.5, 0.0, 1.0);
            let horizon = vec3<f32>(0.55, 0.62, 0.72);
            let zenith = vec3<f32>(0.14, 0.24, 0.42);
            let ground = vec3<f32>(0.18, 0.17, 0.20);
            final_rgb = select(
                mix(ground, horizon, smoothstep(0.35, 0.52, h)),
                mix(horizon, zenith, smoothstep(0.50, 0.92, h)),
                dir.z >= 0.0,
            );
        }
    } else {
        var uv = in.uv;
        if u_mat.flags.y != 0u && u_cam.sauce_flags.w != 0u {
            uv.x += sin(uv.y * 6.28318 + time * 2.2) * 0.035;
            uv.y += cos(uv.x * 6.28318 + time * 1.8) * 0.035;
        }

        let albedo = textureSample(t_albedo, s_albedo, uv);
        if albedo.a < 0.5 {
            discard;
        }

        var lm = textureSample(t_lightmap, s_lightmap, in.lm_uv).rgb;

        // Quake colormap discrete light-band quantization (perceptual sRGB bands + Bayer dither)
        if u_cam.sauce_flags.x == 2u {
            let lm_srgb = pow(max(lm, vec3<f32>(1e-5)), vec3<f32>(1.0 / 2.2));
            let bands = 14.0;
            let q = clamp(floor(lm_srgb * bands + dither * 0.75 + 0.5) / bands, vec3<f32>(1e-5), vec3<f32>(1.0));
            lm = pow(q, vec3<f32>(2.2));
        }

        let n = normalize(in.normal);
        let dark_floor = u_cam.fog_color.w > 0.5;
        let ambient = select(
            0.06 + 0.06 * (n.z * 0.5 + 0.5),
            0.025 + 0.015 * (n.z * 0.5 + 0.5),
            dark_floor,
        );
        let lm_gain = select(2.15, 2.45, dark_floor);
        var lit = albedo.rgb * (lm * lm_gain + vec3<f32>(ambient));

        // High-energy >1.0 linear HDR additive overbright glow on hot light pools (for bloom & EDR)
        if u_cam.sauce_flags.z != 0u {
            let lum = dot(lm, vec3<f32>(0.299, 0.587, 0.114));
            let hot = max(lum - 0.45, 0.0);
            lit = max(lit + albedo.rgb * lm * (hot * hot * 4.2), vec3<f32>(0.0));
        }

        let dist = length(in.world_pos - u_cam.eye_pos.xyz);
        let fog_t = smoothstep(850.0, 4800.0, dist) * 0.58;
        final_rgb = mix(lit, u_cam.fog_color.rgb, fog_t);
    }

    // 16-bit 3dfx Voodoo RGB565 + 4x4 Bayer ordered dithering (in perceptual sRGB space)
    if u_cam.sauce_flags.x == 1u {
        let srgb = pow(clamp(final_rgb, vec3<f32>(1e-5), vec3<f32>(1.0)), vec3<f32>(1.0 / 2.2));
        let r = clamp(floor(srgb.r * 31.0 + dither + 0.5) / 31.0, 0.0, 1.0);
        let g = clamp(floor(srgb.g * 63.0 + dither + 0.5) / 63.0, 0.0, 1.0);
        let b = clamp(floor(srgb.b * 31.0 + dither + 0.5) / 31.0, 0.0, 1.0);
        final_rgb = pow(max(vec3<f32>(r, g, b), vec3<f32>(1e-5)), vec3<f32>(2.2));
    }

    return vec4<f32>(final_rgb, 1.0);
}
