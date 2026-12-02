struct WmapCameraUniform {
    view_proj: mat4x4<f32>,
    eye_pos: vec4<f32>,        // xyz = eye, w = time_secs
    fog_color: vec4<f32>,      // rgb = fog, w = dark_floor (1.0 = moody dark floor, 0.0 = warm lift)
    ambient_color: vec4<f32>,  // rgb = map ambient, w = light_count (as f32)
    sauce_flags: vec4<u32>,    // x = color_mode (0=24bit, 1=rgb565+bayer, 2=quake_bands+bayer), y = sky_mode, z = overbright_glow, w = liquid_swell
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
var<uniform> u_cam: WmapCameraUniform;

@group(0) @binding(1)
var<uniform> u_lights: LightBuffer;

@group(0) @binding(2)
var t_shadow_atlas: texture_depth_2d;

@group(0) @binding(3)
var s_shadow_cmp: sampler_comparison;

@group(0) @binding(4)
var t_walnut: texture_2d<f32>;

@group(0) @binding(5)
var s_walnut: sampler;

struct VsIn {
    @location(0) pos: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) color: vec4<f32>,
    @location(3) emissive: vec3<f32>,
    @location(4) mat_params: vec3<f32>, // x = uv_scale, y = roughness, z = metallic
    @location(5) ids: vec2<u32>,        // x = pattern_id, y = mat_id
}

struct VsOut {
    @builtin(position) clip_pos: vec4<f32>,
    @location(0) world_pos: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) color: vec4<f32>,
    @location(3) emissive: vec3<f32>,
    @location(4) mat_params: vec3<f32>,
    @location(5) @interpolate(flat) pattern_id: u32,
}

@vertex
fn vs_main(in: VsIn) -> VsOut {
    var pos = in.pos;
    // Animated water vertex swell when liquid_swell sauce is enabled (pattern_id == 9u)
    if in.ids.x == 9u && u_cam.sauce_flags.w != 0u {
        let t = u_cam.eye_pos.w;
        pos.z += sin(pos.x * 0.045 + t * 2.4) * 1.8 + cos(pos.y * 0.045 + t * 1.9) * 1.8;
    }

    var out: VsOut;
    out.clip_pos = u_cam.view_proj * vec4<f32>(pos, 1.0);
    out.world_pos = pos;
    out.normal = in.normal;
    out.color = in.color;
    out.emissive = in.emissive;
    out.mat_params = in.mat_params;
    out.pattern_id = in.ids.x;
    return out;
}

// --- Deterministic hashes & 2D value noise ---

fn hash21(p: vec2<f32>) -> f32 {
    let h = dot(p, vec2<f32>(127.1, 311.7));
    return fract(sin(h) * 43758.5453123);
}

fn value_noise(p: vec2<f32>) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    let a = hash21(i);
    let b = hash21(i + vec2<f32>(1.0, 0.0));
    let c = hash21(i + vec2<f32>(0.0, 1.0));
    let d = hash21(i + vec2<f32>(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn fbm2(p: vec2<f32>) -> f32 {
    return value_noise(p) * 0.65 + value_noise(p * 2.13 + vec2<f32>(17.3, 9.1)) * 0.35;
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

// --- Procedural 2D surface pattern evaluator (called per triplanar projection plane) ---

fn eval_pattern_2d(uv: vec2<f32>, pattern_id: u32, time: f32, liquid_swell: bool) -> vec3<f32> {
    // Returns (albedo_mul, roughness_delta, extra_spec)
    switch pattern_id {
        // 1: Brick (running bond mortar + per-brick tint variance)
        case 1u: {
            let scaled = uv * vec2<f32>(1.6, 3.2);
            let row = floor(scaled.y);
            let shifted_x = scaled.x + (row - floor(row * 0.5) * 2.0) * 0.5;
            let cell = vec2<f32>(floor(shifted_x), row);
            let local = fract(vec2<f32>(shifted_x, scaled.y));
            let mortar_x = smoothstep(0.0, 0.055, local.x) * smoothstep(0.0, 0.055, 1.0 - local.x);
            let mortar_y = smoothstep(0.0, 0.09, local.y) * smoothstep(0.0, 0.09, 1.0 - local.y);
            let brick_mask = mortar_x * mortar_y;
            let tone = 0.86 + hash21(cell) * 0.28;
            let grit = 0.94 + value_noise(uv * 18.0) * 0.12;
            let mul = mix(0.46, tone * grit, brick_mask);
            return vec3<f32>(mul, mix(0.10, 0.0, brick_mask), 0.0);
        }
        // 2: WoodPlanks (rich dark stained oak/walnut hardwood planks using real walnut grain)
        case 2u: {
            let plank_y = uv.y * 6.8;
            let row = floor(plank_y);
            let plank_x = uv.x * 1.10 + hash21(vec2<f32>(row, 3.7)) * 3.0;
            let local_y = fract(plank_y);
            let local_x = fract(plank_x);
            // Soft recessed plank seams (subtle dark bevels, zero harsh cartoon gridlines)
            let seam_y = smoothstep(0.0, 0.045, local_y) * smoothstep(0.0, 0.045, 1.0 - local_y);
            let seam_x = smoothstep(0.0, 0.018, local_x) * smoothstep(0.0, 0.018, 1.0 - local_x);
            let seam = mix(0.38, 1.0, seam_x * seam_y);
            // Sample real walnut grain rotated horizontally along each plank with per-plank UV jitter
            let plank_id = vec2<f32>(floor(plank_x), row);
            let jitter = vec2<f32>(hash21(plank_id + vec2<f32>(11.3, 4.1)), hash21(plank_id + vec2<f32>(2.7, 19.3)));
            let tex_uv = vec2<f32>(uv.y * 2.2, uv.x * 0.65) + jitter;
            let grain_sample = textureSampleLevel(t_walnut, s_walnut, tex_uv, 0.0).rgb;
            let grain_lum = clamp(dot(grain_sample, vec3<f32>(0.35, 0.45, 0.20)) * 9.0, 0.55, 1.25);
            let plank_var = 0.80 + hash21(plank_id) * 0.32;
            let mul = seam * plank_var * grain_lum;
            return vec3<f32>(mul, mix(0.12, -0.06, seam_x * seam_y), 0.06 * seam_x * seam_y);
        }
        // 3: Concrete (formwork panels + multi-octave speckle)
        case 3u: {
            let n = fbm2(uv * 5.5);
            let fine = value_noise(uv * 24.0);
            let panel = fract(uv * 0.5);
            let seam = smoothstep(0.0, 0.015, panel.x) * smoothstep(0.0, 0.015, 1.0 - panel.x)
                     * smoothstep(0.0, 0.015, panel.y) * smoothstep(0.0, 0.015, 1.0 - panel.y);
            let mul = (0.86 + n * 0.20 + (fine - 0.5) * 0.08) * mix(0.76, 1.0, seam);
            return vec3<f32>(mul, (0.5 - n) * 0.08, 0.0);
        }
        // 4: Tile (crisp grid + grout)
        case 4u: {
            let grid = uv * 2.4;
            let cell = floor(grid);
            let local = fract(grid);
            let grout = smoothstep(0.0, 0.045, local.x) * smoothstep(0.0, 0.045, 1.0 - local.x)
                      * smoothstep(0.0, 0.045, local.y) * smoothstep(0.0, 0.045, 1.0 - local.y);
            let checker = 0.94 + hash21(cell) * 0.12;
            let mul = mix(0.50, checker, grout);
            return vec3<f32>(mul, mix(0.22, -0.08, grout), 0.08 * grout);
        }
        // 5: Felt (fine baize textile weave)
        case 5u: {
            let weave = sin(uv.x * 95.0) * sin(uv.y * 95.0) * 0.035;
            let fuzz = (value_noise(uv * 36.0) - 0.5) * 0.08;
            return vec3<f32>(0.97 + weave + fuzz, 0.05, 0.0);
        }
        // 6: Steel (brushed anisotropic streaks + riveted seam)
        case 6u: {
            let brush = (value_noise(uv * vec2<f32>(2.0, 42.0)) - 0.5) * 0.14;
            let panel = fract(uv * 0.75);
            let seam = smoothstep(0.0, 0.02, panel.x) * smoothstep(0.0, 0.02, 1.0 - panel.x)
                     * smoothstep(0.0, 0.02, panel.y) * smoothstep(0.0, 0.02, 1.0 - panel.y);
            let mul = (0.94 + brush) * mix(0.68, 1.0, seam);
            return vec3<f32>(mul, mix(0.15, -0.05, seam), 0.18 * seam);
        }
        // 7: Wainscot (vertical dado panels + recessed bevel)
        case 7u: {
            let p = fract(uv * vec2<f32>(1.4, 0.8));
            let frame = smoothstep(0.08, 0.12, p.x) * smoothstep(0.08, 0.12, 1.0 - p.x)
                      * smoothstep(0.10, 0.14, p.y) * smoothstep(0.10, 0.14, 1.0 - p.y);
            let inner = smoothstep(0.16, 0.20, p.x) * smoothstep(0.16, 0.20, 1.0 - p.x)
                      * smoothstep(0.18, 0.22, p.y) * smoothstep(0.18, 0.22, 1.0 - p.y);
            let bevel = frame - inner;
            let grain = (value_noise(uv * vec2<f32>(18.0, 2.5)) - 0.5) * 0.09;
            let mul = 0.94 + grain - bevel * 0.24 + inner * 0.06;
            return vec3<f32>(mul, 0.0, 0.05);
        }
        // 8: Asphalt (dark gritty aggregate)
        case 8u: {
            let coarse = value_noise(uv * 16.0);
            let fine = value_noise(uv * 54.0);
            let mul = 0.82 + coarse * 0.18 + (fine - 0.5) * 0.16;
            return vec3<f32>(mul, 0.08, 0.0);
        }
        // 9: Water (animated dual-sine ripple shimmer)
        case 9u: {
            let t = select(0.0, time, liquid_swell);
            let w1 = sin(uv.x * 11.0 + t * 2.2 + cos(uv.y * 8.0 - t * 1.6));
            let w2 = cos(uv.y * 13.0 - t * 1.9 + sin(uv.x * 7.0 + t * 1.4));
            let ripple = (w1 + w2) * 0.5;
            let mul = 0.92 + ripple * 0.16;
            return vec3<f32>(mul, -0.15, 0.28 + max(ripple, 0.0) * 0.18);
        }
        // 10: Glass (clean diagonal reflection band + subtle border)
        case 10u: {
            let sheen = smoothstep(0.2, 0.8, sin((uv.x + uv.y) * 3.5) * 0.5 + 0.5);
            let frame = fract(uv * 0.6);
            let edge = smoothstep(0.0, 0.03, frame.x) * smoothstep(0.0, 0.03, 1.0 - frame.x)
                     * smoothstep(0.0, 0.03, frame.y) * smoothstep(0.0, 0.03, 1.0 - frame.y);
            let mul = mix(0.75, 0.96 + sheen * 0.18, edge);
            return vec3<f32>(mul, -0.25, 0.35);
        }
        // 0: Solid (subtle micro-variation)
        default: {
            let micro = (value_noise(uv * 8.0) - 0.5) * 0.04;
            return vec3<f32>(1.0 + micro, 0.0, 0.0);
        }
    }
}

fn eval_triplanar(world_pos: vec3<f32>, normal: vec3<f32>, uv_scale: f32, pattern_id: u32, time: f32, liquid_swell: bool) -> vec3<f32> {
    let blend_raw = pow(abs(normal), vec3<f32>(4.0));
    let blend = blend_raw / max(blend_raw.x + blend_raw.y + blend_raw.z, 1e-4);

    let px = eval_pattern_2d(world_pos.yz * uv_scale, pattern_id, time, liquid_swell);
    let py = eval_pattern_2d(world_pos.xz * uv_scale, pattern_id, time, liquid_swell);
    let pz = eval_pattern_2d(world_pos.xy * uv_scale, pattern_id, time, liquid_swell);
    return px * blend.x + py * blend.y + pz * blend.z;
}

// --- 4-Tap PCF Shadow Atlas Sampling (100% Metal + WebGPU portable via textureSampleCompareLevel) ---

fn sample_shadow_pcf(light: GpuLight, world_pos: vec3<f32>, normal: vec3<f32>, light_dir: vec3<f32>) -> f32 {
    if light.shadow_rect.z <= 0.0 {
        return 1.0;
    }
    let ndl = max(dot(normal, light_dir), 0.0);
    // Offset slightly along world normal to prevent self-shadowing acne on angled brushes
    let offset_pos = world_pos + normal * (1.25 + (1.0 - ndl) * 2.0);
    let clip = light.light_vp * vec4<f32>(offset_pos, 1.0);
    if clip.w <= 1e-4 {
        return 1.0;
    }
    let ndc = clip.xyz / clip.w;
    let local_uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    let depth = ndc.z;

    // Gracefully fall back to unshadowed outside frustum bounds (important for omni/point lights)
    if local_uv.x <= 0.002 || local_uv.x >= 0.998 || local_uv.y <= 0.002 || local_uv.y >= 0.998 || depth <= 0.0 || depth >= 1.0 {
        return 1.0;
    }

    let atlas_texel = 1.0 / 2048.0;
    let uv_min = light.shadow_rect.xy + vec2<f32>(atlas_texel * 2.5);
    let uv_max = light.shadow_rect.xy + light.shadow_rect.zw - vec2<f32>(atlas_texel * 2.5);
    let center_uv = clamp(light.shadow_rect.xy + local_uv * light.shadow_rect.zw, uv_min, uv_max);

    let bias = max(0.0012 * (1.0 - ndl), 0.00038);
    let ref_depth = clamp(depth - bias, 0.0, 1.0);
    let spread = atlas_texel * 1.65;

    // 9-tap soft 3x3 PCF for smooth pool-hall overhead spotlight penumbra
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
    let time = u_cam.eye_pos.w;
    let n = normalize(in.normal);
    let view_vec = u_cam.eye_pos.xyz - in.world_pos;
    let dist = length(view_vec);
    let v = view_vec / max(dist, 1e-4);

    let pix = vec2<u32>(u32(in.clip_pos.x), u32(in.clip_pos.y));
    let dither = bayer4x4(pix);
    let liquid_swell = u_cam.sauce_flags.w != 0u;

    let pat = eval_triplanar(in.world_pos, n, in.mat_params.x, in.pattern_id, time, liquid_swell);
    // Convert sRGB brush albedo to linear before shading so dark stained wood & green wainscoting stay rich
    let linear_base = pow(max(in.color.rgb, vec3<f32>(0.0)), vec3<f32>(2.2));
    let albedo = max(linear_base * pat.x, vec3<f32>(0.0));
    let roughness = clamp(in.mat_params.y + pat.y, 0.04, 1.0);
    let metallic = clamp(in.mat_params.z, 0.0, 1.0);
    let spec_pow = mix(96.0, 8.0, roughness * roughness);
    let spec_strength = mix(0.06 + pat.z, 0.65, metallic) * (1.0 - roughness * 0.65);

    // Hemisphere ambient modulated by dark_floor sauce toggle
    let dark_floor = u_cam.fog_color.w > 0.5;
    let hemi_factor = n.z * 0.5 + 0.5;
    let sky_tint = u_cam.ambient_color.rgb * select(1.15, 0.72, dark_floor);
    let ground_tint = u_cam.ambient_color.rgb * select(0.55, 0.24, dark_floor);
    var direct_light = vec3<f32>(0.0);
    var spec_light = vec3<f32>(0.0);

    let light_count = min(u32(u_cam.ambient_color.w + 0.5), 32u);
    for (var i = 0u; i < light_count; i = i + 1u) {
        let light = u_lights.lights[i];
        let kind = u32(light.dir_kind.w + 0.5);

        var l_dir = vec3<f32>(0.0, 0.0, 1.0);
        var atten = 1.0;

        if kind == 0u {
            // Directional Sun (light.dir_kind.xyz points along light travel direction)
            l_dir = normalize(-light.dir_kind.xyz);
            atten = 1.0;
        } else {
            let to_light = light.pos_range.xyz - in.world_pos;
            let l_dist = length(to_light);
            let range = max(light.pos_range.w, 1.0);
            if l_dist >= range {
                continue;
            }
            l_dir = to_light / max(l_dist, 1e-4);
            let ratio = l_dist / range;
            let smooth_falloff = clamp(1.0 - ratio * ratio, 0.0, 1.0);
            atten = (smooth_falloff * smooth_falloff) / (1.0 + 0.35 * ratio * ratio);

            if kind == 2u {
                // Spot cone attenuation — bright pool over table + pawns, smooth falloff to moody dark corners
                let spot_dir = normalize(light.dir_kind.xyz);
                let cos_ang = dot(-l_dir, spot_dir);
                let cone = smoothstep(0.46, 0.86, cos_ang);
                atten *= cone;
            }
        }

        let ndl = max(dot(n, l_dir), 0.0);
        if ndl <= 0.0 || atten <= 1e-4 {
            continue;
        }

        let shadow = sample_shadow_pcf(light, in.world_pos, n, l_dir);
        let radiance = light.color_intensity.rgb * (light.color_intensity.w * atten * shadow);
        direct_light += radiance * ndl;

        let h = normalize(l_dir + v);
        let ndh = max(dot(n, h), 0.0);
        spec_light += radiance * pow(ndh, spec_pow) * spec_strength;
    }

    // Quake colormap discrete light-band quantization (perceptual sRGB bands + Bayer dither)
    var quant_direct = direct_light;
    if u_cam.sauce_flags.x == 2u {
        let clamped = clamp(quant_direct, vec3<f32>(1e-5), vec3<f32>(4.0));
        let srgb = pow(clamped * 0.25, vec3<f32>(1.0 / 2.2));
        let bands = 14.0;
        let q = clamp(floor(srgb * bands + dither * 0.75 + 0.5) / bands, vec3<f32>(0.0), vec3<f32>(1.0));
        quant_direct = pow(max(q, vec3<f32>(1e-5)), vec3<f32>(2.2)) * 4.0;
    }

    let ambient = mix(ground_tint, sky_tint, hemi_factor);
    var lit = albedo * (ambient + quant_direct) + spec_light;

    // Subtle warm overbright lift on genuinely hot light pools without blowing out wood/brick floors
    if u_cam.sauce_flags.z != 0u {
        let lum = dot(quant_direct, vec3<f32>(0.299, 0.587, 0.114));
        let hot = max(lum - 1.15, 0.0);
        lit += albedo * quant_direct * min(hot * 0.22, 0.35);
    }

    // Distance fog
    let fog_t = smoothstep(850.0, 5200.0, dist) * 0.56;
    var final_rgb = mix(lit, u_cam.fog_color.rgb, fog_t);

    // Add linear HDR emissive directly after fog (> 1.0 drives bloom + Apple EDR)
    final_rgb += in.emissive;

    // 16-bit 3dfx Voodoo RGB565 + 4x4 Bayer ordered dithering (preserve HDR headroom above 1.0)
    if u_cam.sauce_flags.x == 1u {
        let base = clamp(final_rgb, vec3<f32>(1e-5), vec3<f32>(1.0));
        let excess = max(final_rgb - vec3<f32>(1.0), vec3<f32>(0.0));
        let srgb = pow(base, vec3<f32>(1.0 / 2.2));
        let r = clamp(floor(srgb.r * 31.0 + dither + 0.5) / 31.0, 0.0, 1.0);
        let g = clamp(floor(srgb.g * 63.0 + dither + 0.5) / 63.0, 0.0, 1.0);
        let b = clamp(floor(srgb.b * 31.0 + dither + 0.5) / 31.0, 0.0, 1.0);
        final_rgb = pow(max(vec3<f32>(r, g, b), vec3<f32>(1e-5)), vec3<f32>(2.2)) + excess;
    }

    return vec4<f32>(max(final_rgb, vec3<f32>(0.0)), in.color.a);
}

// --- Coopedit 3D Overlay / Gizmo Pass (shares u_cam + depth buffer) ---

struct GizmoVsIn {
    @location(0) pos: vec3<f32>,
    @location(1) color: vec4<f32>,
}

struct GizmoVsOut {
    @builtin(position) clip_pos: vec4<f32>,
    @location(0) color: vec4<f32>,
}

@vertex
fn vs_gizmo(in: GizmoVsIn) -> GizmoVsOut {
    var out: GizmoVsOut;
    out.clip_pos = u_cam.view_proj * vec4<f32>(in.pos, 1.0);
    out.color = in.color;
    return out;
}

@fragment
fn fs_gizmo(in: GizmoVsOut) -> @location(0) vec4<f32> {
    return in.color;
}
