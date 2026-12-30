// Each native device consumes the same immutable pipeline descriptions.
// The shader sources are shared with the browser presenter.
package graphics

SURFACES :: #load("../../../../core/shaders/gen/surfaces.wgsl", string)
OPTICS :: #load("../../../../core/shaders/gen/optics.wgsl", string)
CLIP :: #load("../../../../core/shaders/gen/clip.wgsl", string)

Module :: enum u8 { Surfaces, Optics, Clip }
Cull :: enum u8 { None, Back, Front }
Filter :: struct {
    address: [3]u8,
    min_linear, mag_linear, mip_linear: bool,
    anisotropy, compare: u8,
}
Raster :: struct {
    vertex, fragment: string,
    color: Blend,
    vertex_module, fragment_module: Module,
    cull: Cull,
    compare: u8, // Zero omits depth. Otherwise the comparison index plus one.
    write_depth, strip, linear: bool,
}
MESH_VARIANTS :: 8
Builtins :: struct {
    meshes: [MESH_VARIANTS]Raster,
    slug, blit, indexed, project, resolve, reduce_depth, resolve_depth: Raster,
    meter, adapt, copy_rows: string,
    materials: [4]u16,
}

@(private)
solid :: Blend{write_mask=15}
@(private)
alpha :: Blend{15,{6,7,1},{1,7,1}}

filter :: proc(code: u16) -> Filter {
    s: Filter
    for &axis,i in s.address {
        bits := u8((code>>(4+2*u32(i)))&3)
        axis = bits if bits < 3 else 0
    }
    if code >= 768 {
        s.compare = u8(code&7)+1
        s.min_linear, s.mag_linear = code&8 != 0,code&8 != 0
    } else {
        s.min_linear, s.mag_linear, s.mip_linear = code&1 != 0,code&2 != 0,code&4 != 0
    }
    s.anisotropy = 4 if s.compare == 0 && code&8 != 0 else 1
    return s
}

builtins :: proc() -> Builtins {
    b := Builtins{meter="meter",adapt="adapt",copy_rows="copy_rows",materials={0,7,0x50,0x57}}
    b.slug = {vertex="slugVS", fragment="slugFS", color=alpha, strip=true}
    b.blit = {vertex="rgbaVS", fragment="rgbaFS", color=alpha, strip=true}
    b.indexed = {vertex="indexedVS", fragment="indexedFS", color=solid}
    b.project = {vertex="projectVS", compare=2, write_depth=true}
    b.resolve = {vertex="triangle", fragment="resolve", color=solid, vertex_module=.Optics, fragment_module=.Optics}
    b.reduce_depth, b.resolve_depth = b.resolve,b.resolve
    b.reduce_depth.fragment, b.reduce_depth.linear = "reduceDepth",true
    b.resolve_depth.fragment = "resolveDepth"

    base := Raster{vertex="mesh3dVS", fragment="mesh3dFS", color=solid, cull=.Back, compare=2, write_depth=true}
    b.meshes[0] = base
    base.linear = true
    b.meshes[2] = base
    b.meshes[2].vertex, b.meshes[2].fragment = "mesh1VS","mesh1FS"
    b.meshes[3] = b.meshes[2]
    b.meshes[3].fragment = "mesh1ProjectedFS"
    base.fragment_module,base.fragment = .Optics,"linearWorld"
    b.meshes[1] = base
    base.write_depth,base.fragment = false,"linearBlend"
    for i in 4..<8 {
        base.compare = 8 if i >= 6 else 4
        base.color = {15,{6,1 if i&1 != 0 else 7,1},{0,1,1}}
        b.meshes[i] = base
    }
    return b
}

fragment_pipeline :: proc() -> Raster {
    p := builtins().blit
    p.fragment = "surfaceFS"
    return p
}

clip_pipeline :: proc(state: u32) -> Raster {
    p := Raster{vertex="vertex",fragment="fragment",vertex_module=.Clip,fragment_module=.Clip}
    if state&512 != 0 { p.fragment = "volume_fragment" }
    depth := [4]u8{8,4,7,3}
    p.compare = depth[state&3]
    p.write_depth = state&4 != 0
    faces := [4]Cull{.None,.Back,.Front,.None}
    p.cull = faces[(state>>3)&3]
    switch state&224 {
    case 32: p.color = alpha
    case 64: p.color = {15,{1,1,1},{1,1,1}}
    case 96: p.color = {15,{4,0,1},{4,0,1}}
    case 128: p.color = {15,{6,1,1},{1,1,1}}
    case: p.color = solid
    }
    if state&256 == 0 { p.color.write_mask = 7 }
    return p
}

// Resolve the FE clip flags once. The cache key excludes texture selection,
// cutoff and filtering, which can change without changing the pipeline.
triangle :: proc(d: ^Draw, textures: [2]u32, offscreen: bool) -> Triangle_Batch {
    flags := d.flags
    filters := [4]u16{0x53,0x50,3,0}
    volume := d.slice.kind == 3
    alpha_write := offscreen || flags&16384 != 0
    return {
        view=d.view, textures=textures, slice=d.slice,
        first=d.first, end=d.first+d.count,
        state=(flags&255) | (u32(alpha_write)<<8) | (u32(volume)<<9),
        samplers={filters[(flags>>8)&3],0x53},
        level=(flags>>10)&15, cutoff=(flags>>16)&255, volume=volume,
    }
}

// A resize can put a previously legal draw outside the current attachment.
// Keep viewport projection intact and intersect only the scissor.
fit_view :: proc(v: ^View, size: [2]u32) -> bool {
    full := [4]u32{0,0,size.x,size.y}
    if !v.active { v.viewport,v.scissor,v.depth = full,full,{0,1} }
    if v.viewport[2] == 0 { v.viewport = full }
    if v.scissor[2] == 0 { v.scissor = full }
    for n,i in size {
        if v.viewport[i] >= n || v.viewport[i+2] > n-v.viewport[i] || v.scissor[i] >= n { return false }
        v.scissor[i+2] = min(v.scissor[i+2],n-v.scissor[i])
    }
    return true
}
