struct EntityCameraUniform {
    view_proj: mat4x4<f32>,
    eye_pos: vec4<f32>,
    sun_dir: vec4<f32>, // xyz = key light dir, w = units_per_metre
}

@group(0) @binding(0)
var<uniform> u_cam: EntityCameraUniform;

struct VsIn {
    @location(0) pos: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) color: vec4<f32>,
    @location(3) emissive: vec3<f32>,
    @location(4) mat_params: vec4<f32>, // [roughness, metallic, surface_kind, extra]
}

struct VsOut {
    @builtin(position) clip_pos: vec4<f32>,
    @location(0) world_pos: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) color: vec4<f32>,
    @location(3) emissive: vec3<f32>,
    @location(4) mat_params: vec4<f32>,
}

@vertex
fn vs_main(in: VsIn) -> VsOut {
    var out: VsOut;
    out.clip_pos = u_cam.view_proj * vec4<f32>(in.pos, 1.0);
    out.world_pos = in.pos;
    out.normal = in.normal;
    out.color = in.color;
    out.emissive = in.emissive;
    out.mat_params = in.mat_params;
    return out;
}

fn hash21(p: vec2<f32>) -> f32 {
    let h = dot(p, vec2<f32>(127.1, 311.7));
    return fract(sin(h) * 43758.5453123);
}

fn vnoise2(p: vec2<f32>) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    let a = hash21(i);
    let b = hash21(i + vec2<f32>(1.0, 0.0));
    let c = hash21(i + vec2<f32>(0.0, 1.0));
    let d = hash21(i + vec2<f32>(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn ggx_specular(n: vec3<f32>, v: vec3<f32>, l: vec3<f32>, roughness: f32, f0: vec3<f32>) -> vec3<f32> {
    let ndl = max(dot(n, l), 0.0);
    let ndv = max(dot(n, v), 0.001);
    if (ndl <= 0.0) {
        return vec3<f32>(0.0);
    }
    let h = normalize(v + l);
    let ndh = max(dot(n, h), 0.0);
    let vdh = max(dot(v, h), 0.0);

    let a = max(roughness * roughness, 0.002);
    let a2 = a * a;
    let denom = ndh * ndh * (a2 - 1.0) + 1.0;
    let d = a2 / (3.14159265 * denom * denom + 1e-5);

    let k = (roughness + 1.0) * (roughness + 1.0) * 0.125;
    let g_v = ndv / (ndv * (1.0 - k) + k);
    let g_l = ndl / (ndl * (1.0 - k) + k);
    let g = g_v * g_l;

    let fresnel = f0 + (vec3<f32>(1.0) - f0) * pow(1.0 - vdh, 5.0);
    let spec = (d * g * fresnel) / (4.0 * ndv * ndl + 1e-4);
    return spec * ndl;
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
    let surface_kind = in.mat_params.z;

    // Surface kind 5: soft alpha-blended contact shadow disc under pool balls
    if (surface_kind > 4.5) {
        return vec4<f32>(0.012, 0.032, 0.018, clamp(in.color.a, 0.0, 1.0));
    }

    let n = normalize(in.normal);
    let v = normalize(u_cam.eye_pos.xyz - in.world_pos);
    let ndv = max(dot(n, v), 0.0);
    let upm = max(u_cam.sun_dir.w, 1.0);
    let p_m = in.world_pos / upm;

    var base_col = pow(max(in.color.rgb, vec3<f32>(0.0)), vec3<f32>(2.2));
    var roughness = clamp(in.mat_params.x, 0.05, 1.0);
    let metallic = clamp(in.mat_params.y, 0.0, 1.0);
    let extra = in.mat_params.w;

    // Surface kind 1: warm American walnut grain
    if (surface_kind > 0.5 && surface_kind < 1.5) {
        var along = p_m.y;
        var across = p_m.x + p_m.z * 0.65;
        if (extra > 0.5 && extra < 1.5) {
            along = p_m.x;
            across = p_m.y + p_m.z * 0.65;
        } else if (extra >= 1.5) {
            along = p_m.z;
            across = p_m.x + p_m.y;
        }
        let warp = vnoise2(vec2<f32>(along * 2.1, across * 8.0)) * 2.3
            + vnoise2(vec2<f32>(along * 6.4, across * 22.0)) * 0.55;
        let rings = 0.5 + 0.5 * sin(across * 25.0 + warp);
        let pores = vnoise2(vec2<f32>(along * 34.0, across * 140.0));
        let grain_shade = mix(0.76, 1.18, rings) * mix(0.92, 1.05, pores);
        base_col = base_col * grain_shade;
        roughness = clamp(roughness * mix(0.88, 1.12, rings), 0.25, 0.92);
    }

    // Surface kind 2: tournament worsted felt nap weave
    var felt_velvet = vec3<f32>(0.0);
    if (surface_kind > 1.5 && surface_kind < 2.5) {
        let twill = 0.5 + 0.5 * sin((p_m.x + p_m.y) * 240.0) * sin((p_m.x - p_m.y) * 240.0);
        let nap = vnoise2(p_m.xy * 90.0 + p_m.z * 14.0);
        base_col = base_col * mix(0.94, 1.06, twill * 0.45 + nap * 0.55);
        felt_velvet = pow(1.0 - ndv, 3.0) * vec3<f32>(0.045, 0.14, 0.075);
    }

    // Lighting rig: ambient hemisphere + room key light + warm twin overhead billiards lamps
    let sun = normalize(u_cam.sun_dir.xyz);
    let lamp_a = normalize(vec3<f32>(0.08, 0.26, 0.96));
    let lamp_b = normalize(vec3<f32>(-0.08, -0.26, 0.96));
    let lamp_col = vec3<f32>(1.04, 0.88, 0.66);

    let ndl_sun = max(dot(n, sun), 0.0);
    let ndl_a = max(dot(n, lamp_a), 0.0);
    let ndl_b = max(dot(n, lamp_b), 0.0);

    let f0 = mix(vec3<f32>(0.04), base_col, metallic);
    let kd = (1.0 - metallic);

    let hemi = 0.22 + 0.14 * (n.z * 0.5 + 0.5);
    var lit = base_col * kd * (hemi + ndl_sun * 0.52);

    // Local warm overhead pool-lamp cone (strongest on pool table surfaces)
    let is_pool_surface = surface_kind > 0.5 && surface_kind < 4.5;
    if (is_pool_surface) {
        let cone = select(0.92, clamp(extra, 0.55, 1.25), surface_kind > 1.5 && surface_kind < 2.5 && extra > 0.05);
        lit = lit + base_col * kd * lamp_col * (ndl_a + ndl_b) * 0.34 * cone;
    } else {
        lit = lit + base_col * kd * vec3<f32>(0.96, 0.92, 0.86) * ndl_sun * 0.26;
    }

    // Primary specular from key light + overhead billiards lamps
    var spec = ggx_specular(n, v, sun, roughness, f0) * 0.55;
    if (is_pool_surface) {
        spec = spec + ggx_specular(n, v, lamp_a, roughness, f0) * lamp_col * 0.72;
        spec = spec + ggx_specular(n, v, lamp_b, roughness, f0) * lamp_col * 0.72;
    }

    // Surface kind 4: phenolic pool ball clearcoat + emerald felt under-bounce
    if (surface_kind > 3.5 && surface_kind < 4.5) {
        let cc_f0 = vec3<f32>(0.055);
        let clearcoat = ggx_specular(n, v, lamp_a, 0.085, cc_f0) * lamp_col * 1.15
            + ggx_specular(n, v, lamp_b, 0.085, cc_f0) * lamp_col * 1.15;
        let rim = pow(1.0 - ndv, 4.0) * vec3<f32>(0.18, 0.20, 0.19);
        let felt_bounce = max(-n.z, 0.0) * vec3<f32>(0.04, 0.18, 0.09) * base_col;
        lit = lit + clearcoat + rim + felt_bounce;
    }

    // Surface kind 3: warm brass rim reflection
    if (surface_kind > 2.5 && surface_kind < 3.5) {
        let brass_env = pow(1.0 - ndv, 3.0) * base_col * 0.35;
        lit = lit + brass_env;
    }

    let shaded = lit + spec + felt_velvet;

    // Distance fog matching world atmosphere
    let dist = length(in.world_pos - u_cam.eye_pos.xyz);
    let fog_t = smoothstep(2400.0, 14000.0, dist) * 0.45;
    let fogged = mix(shaded, vec3<f32>(0.18, 0.22, 0.28), fog_t);

    // Add linear HDR emissive directly (supports > 1.0 values for bloom & EDR)
    let hdr = fogged + in.emissive;
    return vec4<f32>(max(hdr, vec3<f32>(0.0)), in.color.a);
}
