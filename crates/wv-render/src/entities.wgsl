struct EntityCameraUniform {
    view_proj: mat4x4<f32>,
    eye_pos: vec4<f32>,
    sun_dir: vec4<f32>,
}

@group(0) @binding(0)
var<uniform> u_cam: EntityCameraUniform;

struct VsIn {
    @location(0) pos: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) color: vec4<f32>,
    @location(3) emissive: vec3<f32>,
}

struct VsOut {
    @builtin(position) clip_pos: vec4<f32>,
    @location(0) world_pos: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) color: vec4<f32>,
    @location(3) emissive: vec3<f32>,
}

@vertex
fn vs_main(in: VsIn) -> VsOut {
    var out: VsOut;
    out.clip_pos = u_cam.view_proj * vec4<f32>(in.pos, 1.0);
    out.world_pos = in.pos;
    out.normal = in.normal;
    out.color = in.color;
    out.emissive = in.emissive;
    return out;
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
    let n = normalize(in.normal);
    let sun = normalize(u_cam.sun_dir.xyz);
    let ndl = max(dot(n, sun), 0.0);
    let hemi = 0.24 + 0.14 * (n.z * 0.5 + 0.5);
    let diffuse = in.color.rgb * (hemi + ndl * 0.82);

    // Distance fog matching world atmosphere
    let dist = length(in.world_pos - u_cam.eye_pos.xyz);
    let fog_t = smoothstep(2400.0, 14000.0, dist) * 0.45;
    let fogged = mix(diffuse, vec3<f32>(0.18, 0.22, 0.28), fog_t);

    // Add linear HDR emissive directly (supports > 1.0 values for bloom & EDR)
    let hdr = fogged + in.emissive;
    return vec4<f32>(max(hdr, vec3<f32>(0.0)), in.color.a);
}
