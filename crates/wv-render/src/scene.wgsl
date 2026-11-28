struct CameraUniform {
    view_proj: mat4x4<f32>,
    sun_dir: vec4<f32>,
}

@group(0) @binding(0)
var<uniform> u_cam: CameraUniform;

struct VsIn {
    @location(0) pos: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) color: vec3<f32>,
}

struct VsOut {
    @builtin(position) clip_pos: vec4<f32>,
    @location(0) world_pos: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) color: vec3<f32>,
}

@vertex
fn vs_main(in: VsIn) -> VsOut {
    var out: VsOut;
    out.clip_pos = u_cam.view_proj * vec4<f32>(in.pos, 1.0);
    out.world_pos = in.pos;
    out.normal = in.normal;
    out.color = in.color;
    return out;
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
    let n = normalize(in.normal);
    let sun = normalize(u_cam.sun_dir.xyz);
    let ndl = max(dot(n, sun), 0.0);
    let hemi = 0.5 + 0.5 * n.z;
    let sky_fill = mix(vec3<f32>(0.16, 0.19, 0.24), vec3<f32>(0.38, 0.44, 0.52), hemi);
    let lit = in.color * (sky_fill + vec3<f32>(0.88, 0.84, 0.76) * ndl);

    // Subtle 8 m world grid lines on horizontal surfaces so scale reads immediately.
    let gx = abs(fract(in.world_pos.x / 8.0 + 0.5) - 0.5);
    let gy = abs(fract(in.world_pos.y / 8.0 + 0.5) - 0.5);
    let line = 1.0 - smoothstep(0.012, 0.025, min(gx, gy));
    let flat_mask = smoothstep(0.75, 0.95, abs(n.z));
    let shaded = mix(lit, lit * 0.78, line * flat_mask * 0.45);

    return vec4<f32>(shaded, 1.0);
}
