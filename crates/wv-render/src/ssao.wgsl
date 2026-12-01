@group(0) @binding(0)
var t_depth: texture_depth_2d;

struct SsaoUniform {
    inv_proj: mat4x4<f32>,
    proj: mat4x4<f32>,
    params: vec4<f32>, // x = strength, y = radius, z = bias, w = inv_width
    screen: vec4<f32>, // x = width, y = height, z = inv_height, w = 0.0
}

@group(0) @binding(1)
var<uniform> u_ssao: SsaoUniform;

struct VsOut {
    @builtin(position) clip_pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
}

@vertex
fn vs_ssao(@builtin(vertex_index) vid: u32) -> VsOut {
    var out: VsOut;
    let x = f32((vid << 1u) & 2u);
    let y = f32(vid & 2u);
    out.clip_pos = vec4<f32>(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0);
    out.uv = vec2<f32>(x, y);
    return out;
}

fn load_depth_clamped(px: vec2<i32>, dims: vec2<i32>) -> f32 {
    let c = clamp(px, vec2<i32>(0, 0), dims - vec2<i32>(1, 1));
    return textureLoad(t_depth, c, 0);
}

fn reconstruct_view_pos(uv: vec2<f32>, depth: f32) -> vec3<f32> {
    let ndc = vec4<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, depth, 1.0);
    let v = u_ssao.inv_proj * ndc;
    return v.xyz / max(abs(v.w), 1e-6) * select(-1.0, 1.0, v.w >= 0.0);
}

fn interleaved_gradient_noise(p: vec2<f32>) -> f32 {
    return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}

@fragment
fn fs_ssao(in: VsOut) -> @location(0) vec4<f32> {
    let w = max(i32(u_ssao.screen.x), 1);
    let h = max(i32(u_ssao.screen.y), 1);
    let dims = vec2<i32>(w, h);
    let px = clamp(vec2<i32>(in.clip_pos.xy), vec2<i32>(0, 0), dims - vec2<i32>(1, 1));

    let center_depth = load_depth_clamped(px, dims);
    if center_depth >= 0.9999 {
        return vec4<f32>(1.0, 1.0, 1.0, 1.0);
    }

    let inv_size = vec2<f32>(u_ssao.params.w, u_ssao.screen.z);
    let center_uv = (vec2<f32>(px) + vec2<f32>(0.5)) * inv_size;
    let origin = reconstruct_view_pos(center_uv, center_depth);

    // Edge-preserving view-space normal reconstruction from closest neighbor differences
    let d_l = load_depth_clamped(px + vec2<i32>(-1, 0), dims);
    let d_r = load_depth_clamped(px + vec2<i32>( 1, 0), dims);
    let d_u = load_depth_clamped(px + vec2<i32>( 0,-1), dims);
    let d_d = load_depth_clamped(px + vec2<i32>( 0, 1), dims);

    let p_l = reconstruct_view_pos(center_uv - vec2<f32>(inv_size.x, 0.0), d_l);
    let p_r = reconstruct_view_pos(center_uv + vec2<f32>(inv_size.x, 0.0), d_r);
    let p_u = reconstruct_view_pos(center_uv - vec2<f32>(0.0, inv_size.y), d_u);
    let p_d = reconstruct_view_pos(center_uv + vec2<f32>(0.0, inv_size.y), d_d);

    let dx = select(origin - p_l, p_r - origin, abs(p_r.z - origin.z) < abs(origin.z - p_l.z));
    let dy = select(origin - p_u, p_d - origin, abs(p_d.z - origin.z) < abs(origin.z - p_u.z));
    var normal = normalize(cross(dy, dx));
    if normal.z < 0.0 {
        normal = -normal;
    }

    // Orthonormal tangent frame around reconstructed view-space normal
    let up_ref = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), abs(normal.y) > 0.9);
    let tangent = normalize(cross(up_ref, normal));
    let bitangent = cross(normal, tangent);

    let strength = u_ssao.params.x;
    let radius = u_ssao.params.y;
    let bias = u_ssao.params.z;

    let rot_angle = interleaved_gradient_noise(in.clip_pos.xy) * 6.2831853;
    let golden_angle = 2.39996323;
    let sample_count = 10u;
    var occlusion = 0.0;

    for (var i = 0u; i < sample_count; i = i + 1u) {
        let fi = f32(i) + 0.5;
        let frac = fi / f32(sample_count);
        let angle = rot_angle + fi * golden_angle;
        let radial = sqrt(frac);
        let hemi_z = sqrt(max(1.0 - radial * radial * 0.85, 0.08));

        let dir = tangent * (cos(angle) * radial)
                + bitangent * (sin(angle) * radial)
                + normal * hemi_z;
        let sample_scale = mix(0.22, 1.0, frac * frac);
        let sample_pos = origin + dir * (radius * sample_scale);

        let offset_clip = u_ssao.proj * vec4<f32>(sample_pos, 1.0);
        if offset_clip.w <= 1e-4 {
            continue;
        }
        let offset_ndc = offset_clip.xyz / offset_clip.w;
        let sample_uv = vec2<f32>(offset_ndc.x * 0.5 + 0.5, 0.5 - offset_ndc.y * 0.5);
        if sample_uv.x < 0.0 || sample_uv.x > 1.0 || sample_uv.y < 0.0 || sample_uv.y > 1.0 {
            continue;
        }

        let sample_px = clamp(
            vec2<i32>(sample_uv * vec2<f32>(u_ssao.screen.x, u_ssao.screen.y)),
            vec2<i32>(0, 0),
            dims - vec2<i32>(1, 1),
        );
        let sample_depth = load_depth_clamped(sample_px, dims);
        if sample_depth >= 0.9999 {
            continue;
        }
        let occluder = reconstruct_view_pos(sample_uv, sample_depth);

        // Bilateral depth edge falloff prevents dark halos across large depth discontinuities
        let dz = abs(origin.z - occluder.z);
        let range_check = smoothstep(0.0, 1.0, radius / max(dz, 1e-4));
        // Right-handed view space: closer to camera means larger (less negative) Z
        if occluder.z >= sample_pos.z + bias {
            occlusion += range_check;
        }
    }

    let ao = clamp(1.0 - (occlusion / f32(sample_count)) * strength, 0.18, 1.0);
    return vec4<f32>(ao, ao, ao, 1.0);
}
