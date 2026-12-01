struct SkyUniform {
    forward: vec4<f32>, // xyz = forward, w = tan(fov_y * 0.5)
    right: vec4<f32>,   // xyz = right, w = aspect
    up: vec4<f32>,      // xyz = up, w = sky_mode (0=tremor, 1=dusk)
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
    if mode == 1u {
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
