struct Invocation { view: mat4x4f, extent: vec2u, count: vec2u, args: vec4f, }
@group(0) @binding(0) var<uniform> root: Invocation;
struct Point { x:f32, y:f32, z:f32, nx:f32, ny:f32, nz:f32, u:f32, v:f32, color:u32, }
@group(0) @binding(2) var<storage, read> fePoints: array<Point>;
struct Row { x:f32, y:f32, z:f32, qx:f32, qy:f32, qz:f32, qw:f32, sx:f32, sy:f32, sz:f32, color:u32, pad:u32, }
@group(0) @binding(3) var<storage, read> feRows: array<Row>;
@group(0) @binding(1) var<uniform> feDraw: vec4u;
@group(0) @binding(4) var albedo: texture_2d<f32>;
@group(0) @binding(7) var material: sampler;
@group(0) @binding(5) var source: texture_2d<f32>;
@group(0) @binding(5) var source_array: texture_2d_array<f32>;
@group(0) @binding(5) var source_cube: texture_cube<f32>;
@group(0) @binding(5) var source_volume: texture_3d<f32>;
@group(0) @binding(5) var source_cubes: texture_cube_array<f32>;
@group(0) @binding(11) var source_depth: texture_depth_2d;
@group(0) @binding(11) var source_depth_array: texture_depth_2d_array;
@group(0) @binding(14) var source_filter: sampler;
@group(0) @binding(6) var detail: texture_2d<f32>;
@group(0) @binding(6) var detail_array: texture_2d_array<f32>;
@group(0) @binding(6) var detail_cube: texture_cube<f32>;
@group(0) @binding(6) var detail_volume: texture_3d<f32>;
@group(0) @binding(6) var detail_cubes: texture_cube_array<f32>;
@group(0) @binding(12) var detail_depth: texture_depth_2d;
@group(0) @binding(12) var detail_depth_array: texture_depth_2d_array;
@group(0) @binding(15) var detail_filter: sampler;
@group(0) @binding(13) var nearest: sampler;
@group(0) @binding(8) var<storage, read> data0: array<u32>;
@group(0) @binding(9) var<storage, read> data1: array<u32>;
@group(0) @binding(10) var<storage, read> arguments: array<u32>;
fn arg4(i:u32) -> vec4f { return bitcast<vec4f>(vec4u(arguments[4u*i+0u], arguments[4u*i+1u], arguments[4u*i+2u], arguments[4u*i+3u])); }

fn feRotation(r1: vec4<f32>) -> vec4<f32> {
    let r4: vec4<f32> = abs(r1);
    let r8: f32 = r4[0u];
    let r10: f32 = r4[1u];
    let r11: f32 = max(r8, r10);
    let r13: f32 = r4[2u];
    let r15: f32 = r4[3u];
    let r16: f32 = max(r13, r15);
    let r17: f32 = max(r11, r16);
    let r18: vec4<f32> = r1 / vec4<f32>(r17);
    let r19: vec4<f32> = normalize(r18);
    return r19;
}


fn rotate(r1: vec4<f32>, r2: vec3<f32>) -> vec3<f32> {
    let r7: vec3<f32> = r1.xyz;
    let r9: vec3<f32> = r1.xyz;
    let r11: vec3<f32> = cross(r7, r2);
    let r13: f32 = r1[3u];
    let r15: vec3<f32> = r2 * vec3<f32>(r13);
    let r16: vec3<f32> = r11 + r15;
    let r17: vec3<f32> = cross(r7, r16);
    let r18: vec3<f32> = r17 * vec3<f32>(2.0f);
    let r19: vec3<f32> = r2 + r18;
    return r19;
}


fn feNormal(r1: vec3<f32>, r2: vec3<f32>) -> vec3<f32> {
    let r6: f32 = r1[0u];
    let r7: bool = r6 >= 2.0f;
    let r9: f32 = r2[0u];
    let r11: f32 = r2[1u];
    let r12: bool = r9 == r11;
    let r14: f32 = r2[1u];
    let r16: f32 = r2[2u];
    let r17: bool = r11 == r16;
    let r18: bool = r12 & r17;
    let r20: f32 = r2[0u];
    let r21: bool = r9 >= 0.0f;
    let r22: bool = r18 & r21;
    let r23: bool = r7 | r22;
    if (r23) {
        return r1;
    }
    let r26: f32 = r2[0u];
    let r27: bool = r9 == 0.0f;
    var r30: f32;
    if (r27) {
        r30 = 1.0f;
    } else {
        let r29: f32 = r2[0u];
        r30 = r9;
    }
    let r32: f32 = r2[1u];
    let r33: bool = r11 == 0.0f;
    var r36: f32;
    if (r33) {
        r36 = 1.0f;
    } else {
        let r35: f32 = r2[1u];
        r36 = r11;
    }
    let r38: f32 = r2[2u];
    let r39: bool = r16 == 0.0f;
    var r42: f32;
    if (r39) {
        r42 = 1.0f;
    } else {
        let r41: f32 = r2[2u];
        r42 = r16;
    }
    let r43: vec3<f32> = vec3<f32>(r30, r36, r42);
    let r47: vec3<f32> = r1 / r43;
    let r52: f32 = dot(r1, r1);
    let r55: f32 = dot(r47, r47);
    let r56: f32 = max(r55, 1.0e-30f);
    let r57: f32 = r52 / r56;
    let r58: f32 = sqrt(r57);
    let r59: vec3<f32> = r47 * vec3<f32>(r58);
    return r59;
}


fn feWorld(r1: vec4<f32>, r2: vec3<f32>, r3: vec3<f32>, r4: vec3<f32>) -> vec3<f32> {
    let r13: vec3<f32> = r2 * r3;
    let r16: vec3<f32> = r1.xyz;
    let r17: vec3<f32> = r1.xyz;
    let r18: vec3<f32> = cross(r16, r13);
    let r19: f32 = r1[3u];
    let r20: vec3<f32> = r13 * vec3<f32>(r19);
    let r21: vec3<f32> = r18 + r20;
    let r22: vec3<f32> = cross(r16, r21);
    let r23: vec3<f32> = r22 * vec3<f32>(2.0f);
    let r24: vec3<f32> = r13 + r23;
    let r15: vec3<f32> = r4 + r24;
    return r15;
}


fn feProject(r1: mat4x4<f32>, r2: vec3<f32>) -> vec4<f32> {
    let r7: vec4<f32> = vec4<f32>(r2, 1.0f);
    let r8: vec4<f32> = r1 * r7;
    return r8;
}


fn feTint(r1: vec4<f32>, r2: vec4<f32>) -> vec4<f32> {
    let r7: vec4<f32> = r1 * r2;
    return r7;
}


fn feRow(r1: u32, r2: u32) -> u32 {
    let r7: u32 = r2 - 1u;
    let r8: u32 = min(r1, r7);
    return r8;
}

struct Vertex { id:u32, instance:u32, local:vec3f, world:vec3f, normal:vec3f, uv:vec2f, color:vec4f, tint:vec4f, }
fn fePoint(i:u32, j:u32) -> Pixel {
    if root.count.x == 0u { var v: Vertex; v.id=i; v.instance=feDraw.x+j; v.color=vec4f(1); v.tint=vec4f(1); return meshVertex(v); }
    if i >= root.count.x { var rejected: Pixel; rejected.clip=vec4f(0,0,-1,1); return rejected; }
    let p=fePoints[i]; let r=feRows[feRow(j,arrayLength(&feRows))];
    let q=feRotation(vec4f(r.qx,r.qy,r.qz,r.qw)); let local=vec3f(p.x,p.y,p.z);
    let world=feWorld(q,local,vec3f(r.sx,r.sy,r.sz),vec3f(r.x,r.y,r.z));
    return meshVertex(Vertex(i,feDraw.x+j,local,world,rotate(q,feNormal(vec3f(p.nx,p.ny,p.nz),vec3f(r.sx,r.sy,r.sz))),vec2f(p.u,p.v),unpack4x8unorm(p.color),unpack4x8unorm(r.color)));
}
@vertex fn feVertex(@builtin(vertex_index) i:u32, @builtin(instance_index) j:u32) -> Pixel { return fePoint(i,j); }
@fragment fn fePixel(p: Pixel) -> @location(0) vec4f { return meshPixel(p); }
@vertex fn feVertexCenter(@builtin(vertex_index) i:u32, @builtin(instance_index) j:u32) -> CenterPixel { return feToCenter(fePoint(i,j)); }
@fragment fn fePixelCenter(p: CenterPixel) -> @location(0) vec4f { return meshPixel(feFromCenter(p)); }
// Legacy mesh interface
struct Pixel {
    @builtin(position) clip:vec4f,
    @location(0) @interpolate(perspective, sample) uv:vec2f,
    @location(1) @interpolate(perspective, sample) color:vec4f,
    @location(2) @interpolate(perspective, sample) world:vec3f,
    @location(3) @interpolate(perspective, sample) normal:vec3f,
    @location(4) @interpolate(perspective, sample) extra:vec4f,
}
fn feFromCenter(p: CenterPixel) -> Pixel { return Pixel(p.clip,p.uv,p.color,p.world,p.normal,p.extra); }
struct CenterPixel {
    @builtin(position) clip:vec4f,
    @location(0) uv:vec2f,
    @location(1) color:vec4f,
    @location(2) world:vec3f,
    @location(3) normal:vec3f,
    @location(4) extra:vec4f,
}
fn feToCenter(p: Pixel) -> CenterPixel { return CenterPixel(p.clip,p.uv,p.color,p.world,p.normal,p.extra); }
fn project(v: Vertex) -> Pixel { return Pixel(feProject(root.view,v.world),v.uv,feTint(v.color,v.tint),v.world,v.normal,vec4f(0)); }
