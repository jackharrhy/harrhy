struct SkyUniform {
    forward: vec4<f32>, // xyz = forward, w = tan(fov_y * 0.5)
    right: vec4<f32>,   // xyz = right, w = aspect
    up: vec4<f32>,      // xyz = up, w = sky_mode (0=tremor, 1=dusk, 2=footbag_stylized)
    params: vec4<f32>,  // x = sky_time (0..1), y = sky_clouds (0..1), z = sky_aurora, w = sky_stars
    extra: vec4<f32>,   // x = sun_azimuth_deg, y = time_secs, z = 0, w = 0
}

@group(0) @binding(0)
var<uniform> u_sky: SkyUniform;

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
}

@vertex
fn vs_sky(@builtin(vertex_index) vid: u32) -> VsOut {
    var out: VsOut;
    let x = f32((vid << 1u) & 2u);
    let y = f32(vid & 2u);
    out.pos = vec4<f32>(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.9999, 1.0);
    out.uv = vec2<f32>(x, y);
    return out;
}

fn hash21(p: vec2<f32>) -> f32 {
    let h = dot(p, vec2<f32>(127.1, 311.7));
    return fract(sin(h) * 43758.5453123);
}

fn hash31(p: vec3<f32>) -> f32 {
    let h = dot(p, vec3<f32>(127.1, 311.7, 74.7));
    return fract(sin(h) * 43758.5453123);
}

fn value_noise2(p: vec2<f32>) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
    let a = hash21(i);
    let b = hash21(i + vec2<f32>(1.0, 0.0));
    let c = hash21(i + vec2<f32>(0.0, 1.0));
    let d = hash21(i + vec2<f32>(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn fbm3(p_in: vec2<f32>) -> f32 {
    var p = p_in;
    var val = 0.0;
    var amp = 0.54;
    let rot = mat2x2<f32>(vec2<f32>(0.8, -0.6), vec2<f32>(0.6, 0.8));
    for (var i = 0; i < 3; i++) {
        val += amp * value_noise2(p);
        p = rot * p * 2.03;
        amp *= 0.5;
    }
    return val;
}

fn render_tremor_sky(dir: vec3<f32>, time: f32) -> vec3<f32> {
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

fn render_footbag_stylized_sky(dir: vec3<f32>) -> vec3<f32> {
    let t_day = fract(u_sky.params.x);
    let clouds = clamp(u_sky.params.y, 0.0, 1.0);
    let aurora_str = max(u_sky.params.z, 0.0);
    let stars_boost = max(u_sky.params.w, 0.0);
    let az = radians(u_sky.extra.x);
    let time = u_sky.extra.y;

    let day_frac = 720.0 / 1080.0;
    let pi = 3.14159265;
    var sun_elev: f32;
    if t_day < day_frac {
        sun_elev = sin((t_day / day_frac) * pi);
    } else {
        sun_elev = -sin(((t_day - day_frac) / (1.0 - day_frac)) * pi);
    }

    let elev_ang = asin(clamp(sun_elev, -1.0, 1.0));
    let sun_dir = normalize(vec3<f32>(
        cos(elev_ang) * cos(az),
        cos(elev_ang) * sin(az),
        sin(elev_ang),
    ));
    let moon_dir = -sun_dir;

    let d_ev = (sun_elev - 0.10) / 0.24;
    let evening_raw = exp(-(d_ev * d_ev));
    let night_raw = smoothstep(0.08, -0.22, sun_elev);
    let day_raw = smoothstep(-0.02, 0.34, sun_elev);
    let w_sum = max(evening_raw + night_raw + day_raw, 1e-4);
    let dw = day_raw / w_sum;
    let ew = evening_raw / w_sum;
    let nw = night_raw / w_sum;

    let sun_vis = smoothstep(-0.12, 0.14, sun_elev);
    let night_fx = smoothstep(0.10, -0.18, sun_elev);

    // Palettes (day, evening, night)
    let zenith_col = vec3<f32>(0.20, 0.28, 0.38) * dw
        + vec3<f32>(0.26, 0.30, 0.38) * ew
        + vec3<f32>(0.07, 0.09, 0.13) * nw;
    let mid_col = vec3<f32>(0.36, 0.44, 0.52) * dw
        + vec3<f32>(0.52, 0.46, 0.46) * ew
        + vec3<f32>(0.11, 0.14, 0.19) * nw;
    let horizon_col = vec3<f32>(0.56, 0.61, 0.66) * dw
        + vec3<f32>(0.76, 0.64, 0.52) * ew
        + vec3<f32>(0.17, 0.20, 0.25) * nw;
    let nadir_mid_col = vec3<f32>(0.09, 0.11, 0.14) * dw
        + vec3<f32>(0.16, 0.17, 0.20) * ew
        + vec3<f32>(0.05, 0.06, 0.08) * nw;
    let nadir_col = vec3<f32>(0.03, 0.035, 0.045) * dw
        + vec3<f32>(0.08, 0.09, 0.11) * ew
        + vec3<f32>(0.03, 0.035, 0.045) * nw;
    let cloud_lit_col = vec3<f32>(0.84, 0.86, 0.89) * dw
        + vec3<f32>(0.78, 0.70, 0.62) * ew
        + vec3<f32>(0.22, 0.25, 0.30) * nw;
    let cloud_shadow_col = vec3<f32>(0.28, 0.33, 0.40) * dw
        + vec3<f32>(0.32, 0.33, 0.38) * ew
        + vec3<f32>(0.09, 0.11, 0.14) * nw;
    let sun_col = vec3<f32>(0.95, 0.92, 0.86) * dw
        + vec3<f32>(0.92, 0.76, 0.58) * ew
        + vec3<f32>(0.85, 0.72, 0.54) * nw;
    let moon_col = vec3<f32>(0.76, 0.82, 0.88);

    // Z-up vertical blend
    let ez = dir.z;
    let mid_t = pow(max(smoothstep(0.0, 0.42, max(ez, 0.0)), 1e-5), 0.78);
    let top_t = smoothstep(0.24, 0.96, max(ez, 0.0));
    var sky = mix(horizon_col, mid_col, mid_t);
    sky = mix(sky, zenith_col, top_t);
    if ez < 0.0 {
        let down_mid = smoothstep(0.0, -0.30, ez);
        let down_deep = smoothstep(-0.25, -0.88, ez);
        var lower = mix(horizon_col, nadir_mid_col, down_mid);
        lower = mix(lower, nadir_col, down_deep);
        sky = lower;
    }

    let sun_dot = dot(dir, sun_dir);
    let horizon_glow_strength = 0.04 * dw + 0.48 * ew + 0.02 * nw;
    let glow_band = pow(max(1.0 - abs(ez), 1e-5), 5.0) * (0.45 + 0.55 * smoothstep(-0.35, 0.95, sun_dot));
    sky += vec3<f32>(1.0, 0.62, 0.34) * glow_band * horizon_glow_strength;

    // 3D grid twinkling stars
    let star_vis = clamp(night_fx + stars_boost, 0.0, 1.5);
    if ez > 0.0 && star_vis > 0.01 {
        let cell = floor(dir * 190.0);
        let rnd = hash31(cell);
        let star_mask = smoothstep(0.9945, 0.9995, rnd);
        let twinkle = 0.65 + 0.35 * sin(time * 2.2 + rnd * 120.0);
        sky += vec3<f32>(0.90, 0.95, 1.05) * star_mask * twinkle * star_vis * smoothstep(0.0, 0.25, ez);
    }

    // Sun disc (2.2x HDR) + halo
    if sun_vis > 0.01 {
        let s_ang = acos(clamp(sun_dot, -1.0, 1.0));
        let sun_disc = smoothstep(0.045, 0.045 * 0.78, s_ang);
        let sun_halo = exp(-s_ang * 6.5) * 0.42 + exp(-s_ang * 2.2) * 0.14;
        sky += sun_col * (sun_disc * 2.2 + sun_halo) * sun_vis;
    }

    // Crescent moon (1.65x HDR) + halo
    if night_fx > 0.01 {
        let m_ang = acos(clamp(dot(dir, moon_dir), -1.0, 1.0));
        let moon_disc = smoothstep(0.036, 0.036 * 0.82, m_ang);
        let cut_dir = normalize(moon_dir + vec3<f32>(0.022, 0.0, 0.016));
        let cut_ang = acos(clamp(dot(dir, cut_dir), -1.0, 1.0));
        let cut_disc = smoothstep(0.036 * 0.96, 0.036 * 0.78, cut_ang);
        let crescent = max(moon_disc - cut_disc, 0.0);
        let moon_halo = exp(-m_ang * 8.0) * 0.28;
        sky += moon_col * (crescent * 1.65 + moon_halo) * night_fx;
    }

    // Curtain aurora
    let aur_vis = max(aurora_str, night_fx * 0.25);
    if ez > 0.04 && aur_vis > 0.01 {
        let ap = dir.xy / (ez + 0.35);
        let wave1 = sin(ap.x * 2.3 + time * 0.22 + sin(ap.y * 1.7 - time * 0.15));
        let wave2 = sin(ap.y * 2.8 - time * 0.18 + ap.x * 1.1);
        let ribbon = exp(-abs(wave1 + wave2 * 0.55) * 2.4);
        let aur_col = mix(vec3<f32>(0.18, 0.92, 0.68), vec3<f32>(0.54, 0.28, 0.94), clamp(ez * 1.2, 0.0, 1.0));
        sky += aur_col * ribbon * smoothstep(0.04, 0.32, ez) * aur_vis * 0.85;
    }

    // 3-octave FBM clouds with domain warp + silver lining
    if ez > 0.015 && clouds > 0.01 {
        let uv = dir.xy / (ez + 0.18) * 1.8 + vec2<f32>(time * 0.012, time * 0.006);
        let warp = vec2<f32>(fbm3(uv + vec2<f32>(3.1, 1.7)), fbm3(uv + vec2<f32>(7.4, 5.2))) * 0.75;
        let base_n = fbm3(uv + warp);
        let wisp_n = fbm3(uv * 2.2 - warp * 0.5) * 0.32;
        let density = smoothstep(1.0 - clouds - 0.10, 1.0 - clouds + 0.10, base_n + wisp_n * 0.35);

        let shadow_uv = uv + sun_dir.xy * 0.14 + warp;
        let shadow_n = fbm3(shadow_uv);
        let self_shadow = smoothstep(0.35, 0.75, shadow_n);
        let silver = pow(max(sun_dot, 1e-5), 6.0) * 0.55;
        let c_col = mix(cloud_lit_col, cloud_shadow_col, self_shadow * 0.65) + sun_col * silver;
        let horizon_fade = smoothstep(0.015, 0.14, ez);
        sky = mix(sky, c_col, density * horizon_fade * 0.88);
    }

    return max(sky, vec3<f32>(0.0));
}

@fragment
fn fs_sky(in: VsOut) -> @location(0) vec4<f32> {
    let ndc_x = in.uv.x * 2.0 - 1.0;
    let ndc_y = 1.0 - in.uv.y * 2.0;
    let tan_half_fov = u_sky.forward.w;
    let aspect = u_sky.right.w;
    let dir = normalize(
        u_sky.forward.xyz
            + u_sky.right.xyz * (ndc_x * aspect * tan_half_fov)
            + u_sky.up.xyz * (ndc_y * tan_half_fov),
    );

    let mode = u32(u_sky.up.w + 0.5);
    let time = u_sky.extra.y;
    var rgb: vec3<f32>;
    if mode == 2u {
        rgb = render_footbag_stylized_sky(dir);
    } else if mode == 1u {
        let h = clamp(dir.z * 0.5 + 0.5, 0.0, 1.0);
        let horizon = vec3<f32>(0.55, 0.62, 0.72);
        let zenith = vec3<f32>(0.14, 0.24, 0.42);
        let ground = vec3<f32>(0.18, 0.17, 0.20);
        rgb = select(
            mix(ground, horizon, smoothstep(0.35, 0.52, h)),
            mix(horizon, zenith, smoothstep(0.50, 0.92, h)),
            dir.z >= 0.0,
        );
    } else {
        rgb = render_tremor_sky(dir, time);
    }
    return vec4<f32>(rgb, 1.0);
}
