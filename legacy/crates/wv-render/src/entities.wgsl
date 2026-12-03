struct EntityCameraUniform {
    view_proj: mat4x4<f32>,
    eye_pos: vec4<f32>,
    sun_dir: vec4<f32>,    // xyz = fallback key light dir, w = units_per_metre
    light_info: vec4<f32>, // x = light_count (0 => fallback rig), yzw = reserved
}

struct GpuLight {
    pos_range: vec4<f32>,       // xyz = position, w = range
    dir_kind: vec4<f32>,        // xyz = normalized direction, w = kind (0=Sun, 1=Point, 2=Spot)
    color_intensity: vec4<f32>, // rgb = color, w = intensity
    shadow_rect: vec4<f32>,     // xy = atlas uv min, zw = atlas uv size (z <= 0 => no shadow)
    light_vp: mat4x4<f32>,
}

struct LightBuffer {
    lights: array<GpuLight, 32>,
}

@group(0) @binding(0)
var<uniform> u_cam: EntityCameraUniform;

@group(0) @binding(1)
var t_walnut: texture_2d<f32>;

@group(0) @binding(2)
var s_walnut: sampler;

@group(0) @binding(3)
var<uniform> u_lights: LightBuffer;

@group(0) @binding(4)
var t_shadow_atlas: texture_depth_2d;

@group(0) @binding(5)
var s_shadow_cmp: sampler_comparison;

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

fn sample_shadow_pcf(light: GpuLight, world_pos: vec3<f32>, normal: vec3<f32>, light_dir: vec3<f32>) -> f32 {
    if light.shadow_rect.z <= 0.0 {
        return 1.0;
    }
    let ndl = max(dot(normal, light_dir), 0.0);
    // Small normal offset so pool balls cast tight, clean shadows onto the felt without acne
    let offset_pos = world_pos + normal * (0.35 + (1.0 - ndl) * 0.65);
    let clip = light.light_vp * vec4<f32>(offset_pos, 1.0);
    if clip.w <= 1e-4 {
        return 1.0;
    }
    let ndc = clip.xyz / clip.w;
    let local_uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    let depth = ndc.z;

    if local_uv.x <= 0.002 || local_uv.x >= 0.998 || local_uv.y <= 0.002 || local_uv.y >= 0.998 || depth <= 0.0 || depth >= 1.0 {
        return 1.0;
    }

    let atlas_texel = 1.0 / 2048.0;
    let uv_min = light.shadow_rect.xy + vec2<f32>(atlas_texel * 2.0);
    let uv_max = light.shadow_rect.xy + light.shadow_rect.zw - vec2<f32>(atlas_texel * 2.0);
    let center_uv = clamp(light.shadow_rect.xy + local_uv * light.shadow_rect.zw, uv_min, uv_max);

    let bias = max(0.0010 * (1.0 - ndl), 0.00032);
    let ref_depth = clamp(depth - bias, 0.0, 1.0);
    let spread = atlas_texel * 1.35;

    var sum = 0.0;
    for (var dy = -1; dy <= 1; dy = dy + 1) {
        for (var dx = -1; dx <= 1; dx = dx + 1) {
            let off = vec2<f32>(f32(dx) * spread, f32(dy) * spread);
            sum += textureSampleCompareLevel(
                t_shadow_atlas,
                s_shadow_cmp,
                clamp(center_uv + off, uv_min, uv_max),
                ref_depth,
            );
        }
    }
    return sum / 9.0;
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
    let surface_kind = in.mat_params.z;

    // Surface kind 5: soft alpha-blended contact shadow disc under pool balls
    if (surface_kind > 4.5) {
        return vec4<f32>(0.010, 0.024, 0.014, clamp(in.color.a, 0.0, 1.0));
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

    // Surface kind 1: real dark espresso-walnut texture (walnut.png)
    if (surface_kind > 0.5 && surface_kind < 1.5) {
        var along = p_m.y;
        var across = p_m.x + p_m.z * 0.55;
        if (extra > 0.5 && extra < 1.5) {
            along = p_m.x;
            across = p_m.y + p_m.z * 0.55;
        } else if (extra >= 1.5) {
            along = p_m.z;
            across = p_m.x + p_m.y;
        }
        // walnut.png grain runs along V; scale to match real walnut planks on rails/cabinet
        let walnut_uv = vec2<f32>(across * 1.35, along * 0.45);
        let walnut_tex = textureSampleLevel(t_walnut, s_walnut, walnut_uv, 0.0).rgb;
        // Scale linear walnut texture by vertex tint (walnut_tex is already deep espresso-walnut)
        base_col = walnut_tex * (base_col * 3.8);
        let tex_lum = dot(walnut_tex, vec3<f32>(0.3, 0.5, 0.2));
        roughness = clamp(roughness * mix(0.84, 1.14, clamp(tex_lum * 8.0, 0.0, 1.0)), 0.24, 0.88);
    }

    // Surface kind 2: tournament worsted felt nap weave
    var felt_velvet = vec3<f32>(0.0);
    if (surface_kind > 1.5 && surface_kind < 2.5) {
        let twill = 0.5 + 0.5 * sin((p_m.x + p_m.y) * 240.0) * sin((p_m.x - p_m.y) * 240.0);
        let nap = vnoise2(p_m.xy * 90.0 + p_m.z * 14.0);
        base_col = base_col * mix(0.95, 1.05, twill * 0.42 + nap * 0.58);
        felt_velvet = pow(1.0 - ndv, 3.2) * vec3<f32>(0.032, 0.085, 0.042);
    }

    let f0 = mix(vec3<f32>(0.04), base_col, metallic);
    let kd = (1.0 - metallic);
    let light_count = min(u32(u_cam.light_info.x + 0.5), 32u);

    var lit = vec3<f32>(0.0);
    var spec = vec3<f32>(0.0);

    if (light_count > 0u) {
        // Warm moody pool-hall hemisphere ambient
        let hemi_col = mix(vec3<f32>(0.09, 0.07, 0.05), vec3<f32>(0.24, 0.20, 0.16), n.z * 0.5 + 0.5);
        lit = base_col * kd * hemi_col;

        for (var i = 0u; i < light_count; i = i + 1u) {
            let light = u_lights.lights[i];
            let kind = u32(light.dir_kind.w + 0.5);

            var l_dir = vec3<f32>(0.0, 0.0, 1.0);
            var atten = 1.0;

            if (kind == 0u) {
                l_dir = normalize(-light.dir_kind.xyz);
                atten = 1.0;
            } else {
                let to_light = light.pos_range.xyz - in.world_pos;
                let l_dist = length(to_light);
                let range = max(light.pos_range.w, 1.0);
                if (l_dist >= range) {
                    continue;
                }
                l_dir = to_light / max(l_dist, 1e-4);
                let ratio = l_dist / range;
                let smooth_falloff = clamp(1.0 - ratio * ratio, 0.0, 1.0);
                atten = (smooth_falloff * smooth_falloff) / (1.0 + 0.35 * ratio * ratio);

                if (kind == 2u) {
                    let spot_dir = normalize(light.dir_kind.xyz);
                    let cos_ang = dot(-l_dir, spot_dir);
                    let cone = smoothstep(0.44, 0.85, cos_ang);
                    atten *= cone;
                }
            }

            let ndl = max(dot(n, l_dir), 0.0);
            if (ndl <= 0.0 || atten <= 1e-4) {
                continue;
            }

            // Sample real 4x4 shadow atlas (balls cast shadows onto felt; table/pawns shadow floor)
            let shadow = sample_shadow_pcf(light, in.world_pos, n, l_dir);
            let radiance = light.color_intensity.rgb * (light.color_intensity.w * atten * shadow);
            lit += base_col * kd * radiance * ndl;
            spec += ggx_specular(n, v, l_dir, roughness, f0) * radiance * 0.85;

            // Surface kind 4: phenolic pool ball clearcoat
            if (surface_kind > 3.5 && surface_kind < 4.5) {
                let cc_f0 = vec3<f32>(0.055);
                spec += ggx_specular(n, v, l_dir, 0.08, cc_f0) * radiance * 1.1;
            }
        }

        if (surface_kind > 3.5 && surface_kind < 4.5) {
            let rim = pow(1.0 - ndv, 4.0) * vec3<f32>(0.14, 0.16, 0.14);
            let felt_bounce = max(-n.z, 0.0) * vec3<f32>(0.04, 0.16, 0.07) * base_col;
            lit += rim + felt_bounce;
        }
    } else {
        // Standalone fallback lighting rig (when not bound to WmapRenderer)
        let sun = normalize(u_cam.sun_dir.xyz);
        let lamp_a = normalize(vec3<f32>(0.08, 0.26, 0.96));
        let lamp_b = normalize(vec3<f32>(-0.08, -0.26, 0.96));
        let lamp_col = vec3<f32>(1.04, 0.88, 0.66);

        let ndl_sun = max(dot(n, sun), 0.0);
        let ndl_a = max(dot(n, lamp_a), 0.0);
        let ndl_b = max(dot(n, lamp_b), 0.0);

        let hemi = 0.22 + 0.14 * (n.z * 0.5 + 0.5);
        lit = base_col * kd * (hemi + ndl_sun * 0.52);

        let is_pool_surface = surface_kind > 0.5 && surface_kind < 4.5;
        if (is_pool_surface) {
            let cone = select(0.92, clamp(extra, 0.55, 1.25), surface_kind > 1.5 && surface_kind < 2.5 && extra > 0.05);
            lit = lit + base_col * kd * lamp_col * (ndl_a + ndl_b) * 0.34 * cone;
        } else {
            lit = lit + base_col * kd * vec3<f32>(0.96, 0.92, 0.86) * ndl_sun * 0.26;
        }

        spec = ggx_specular(n, v, sun, roughness, f0) * 0.55;
        if (is_pool_surface) {
            spec = spec + ggx_specular(n, v, lamp_a, roughness, f0) * lamp_col * 0.72;
            spec = spec + ggx_specular(n, v, lamp_b, roughness, f0) * lamp_col * 0.72;
        }
        if (surface_kind > 3.5 && surface_kind < 4.5) {
            let cc_f0 = vec3<f32>(0.055);
            let clearcoat = ggx_specular(n, v, lamp_a, 0.085, cc_f0) * lamp_col * 1.15
                + ggx_specular(n, v, lamp_b, 0.085, cc_f0) * lamp_col * 1.15;
            let rim = pow(1.0 - ndv, 4.0) * vec3<f32>(0.18, 0.20, 0.19);
            let felt_bounce = max(-n.z, 0.0) * vec3<f32>(0.04, 0.18, 0.09) * base_col;
            lit = lit + clearcoat + rim + felt_bounce;
        }
    }

    // Surface kind 3: warm brass rim reflection
    if (surface_kind > 2.5 && surface_kind < 3.5) {
        let brass_env = pow(1.0 - ndv, 3.0) * base_col * 0.32;
        lit = lit + brass_env;
    }

    let shaded = lit + spec + felt_velvet;

    // Distance fog matching moody warm pool hall
    let dist = length(in.world_pos - u_cam.eye_pos.xyz);
    let fog_t = smoothstep(900.0, 5200.0, dist) * 0.52;
    let fogged = mix(shaded, vec3<f32>(0.07, 0.05, 0.035), fog_t);

    // Add linear HDR emissive directly (supports > 1.0 values for bloom & EDR)
    let hdr = fogged + in.emissive;
    return vec4<f32>(max(hdr, vec3<f32>(0.0)), in.color.a);
}
