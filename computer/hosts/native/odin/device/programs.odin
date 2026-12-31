package device

import "core:fmt"
import w "vendor:wgpu"
import g "../graphics"

Programs :: struct {
    libraries: ^Shared_Library,
    modules: Modules,
    layout: w.PipelineLayout,
    meshes: [2*g.MESH_VARIANTS]w.RenderPipeline,
    nearest_depth, resolve_color: w.RenderPipeline,
    tiles, tile_slug, tile_blit, slug, blit, indexed, project, resolve, reduce_depth, resolve_depth: w.RenderPipeline,
    meter, adapt, copy_rows, reduce: w.ComputePipeline,
}

destroy :: proc(p: ^Programs) {
    for pipe in p.meshes { if pipe != nil { w.RenderPipelineRelease(pipe) } }
    if p.nearest_depth != nil { w.RenderPipelineRelease(p.nearest_depth) }
    if p.resolve_color != nil { w.RenderPipelineRelease(p.resolve_color) }
    for pipe in ([]w.RenderPipeline{p.tiles,p.tile_slug,p.tile_blit,p.slug,p.blit,p.indexed,p.project,p.resolve,p.reduce_depth,p.resolve_depth}) {
        if pipe != nil { w.RenderPipelineRelease(pipe) }
    }
    for pipe in ([]w.ComputePipeline{p.meter,p.adapt,p.copy_rows,p.reduce}) {
        if pipe != nil { w.ComputePipelineRelease(pipe) }
    }
    if p.layout != nil { w.PipelineLayoutRelease(p.layout) }
    for module in p.modules { if module != nil { w.ShaderModuleRelease(module) } }
    p^ = {}
}

// Builtins belong to a single device. All creation runs on its submit thread.
Builtin :: enum { Tiles, Tile_Slug, Tile_Blit, Mesh, Slug, Blit, Indexed, Project, Nearest, Resolve_Color, Resolve, Depth, Reduce_Depth, Meter, Adapt, Rows, Mip, Clip }

require :: proc(d: ^Device, p: ^Programs, kind: Builtin, index := 0) -> bool {
    render: ^w.RenderPipeline
    kernel: ^w.ComputePipeline
    switch kind {
    case .Mesh: render=&p.meshes[index]
    case .Tiles: render=&p.tiles
    case .Tile_Slug: render=&p.tile_slug
    case .Tile_Blit: render=&p.tile_blit
    case .Slug: render=&p.slug
    case .Blit: render=&p.blit
    case .Indexed: render=&p.indexed
    case .Project: render=&p.project
    case .Nearest: render=&p.nearest_depth
    case .Resolve_Color: render=&p.resolve_color
    case .Resolve: render=&p.resolve
    case .Depth: render=&p.resolve_depth
    case .Reduce_Depth: render=&p.reduce_depth
    case .Meter: kernel=&p.meter
    case .Adapt: kernel=&p.adapt
    case .Rows: kernel=&p.copy_rows
    case .Mip: kernel=&p.reduce
    case .Clip: if p.modules[.Clip]!=nil { return true }
    }
    if render!=nil && render^!=nil || kernel!=nil && kernel^!=nil { return true }
    if #config(COMPUTER_FRAME_PROFILE,false) { fmt.println("create builtin",kind,index) }
    b := g.builtins()
    validation_begin(d)
    ok := build_builtin(d,p,kind,index,render,kernel,&b)
    diagnostic: [1024]byte
    if valid,reason := validation_end(d,diagnostic[:]); !valid {
        record_fault(d.fault,reason)
        if render!=nil && render^!=nil { w.RenderPipelineRelease(render^); render^=nil }
        if kernel!=nil && kernel^!=nil { w.ComputePipelineRelease(kernel^); kernel^=nil }
        return false
    }
    return ok
}

build_builtin :: proc(d: ^Device,p: ^Programs,kind: Builtin,index: int,render: ^w.RenderPipeline,kernel: ^w.ComputePipeline,b: ^g.Builtins) -> bool {
    sources := [g.Module]string{.Surfaces=g.SURFACES,.Optics=g.OPTICS,.Clip=g.CLIP}
    spec: g.Raster
    samples: u32=1
    layout: w.PipelineLayout
    entry: string
    mod: g.Module=.Optics
    switch kind {
    case .Mesh:
        spec=b.meshes[index%g.MESH_VARIANTS]
        if index>=g.MESH_VARIANTS { samples=4 }
    case .Tiles:
        module:=shader(d,#load("../../../../core/shaders/gen/tiles.wgsl",string))
        if module==nil { return false }
        defer w.ShaderModuleRelease(module)
        modules:Modules; modules[.Surfaces]=module
        spec={vertex="tileVS",fragment="tileFS",color={write_mask=15},strip=true,
              compare=u8(w.CompareFunction.Always),write_depth=true}
        render^=raster(d,&modules,spec)
        return render^!=nil
    case .Tile_Slug:
        spec=b.slug
        spec.compare=u8(w.CompareFunction.Equal)
    case .Tile_Blit:
        if p.layout==nil { p.layout=surface_layout(d) }
        if p.layout==nil { return false }
        spec,layout=b.blit,p.layout
        spec.compare=u8(w.CompareFunction.Equal)
    case .Slug: spec=b.slug
    case .Blit:
        if p.layout==nil { p.layout=surface_layout(d) }
        if p.layout==nil { return false }
        spec,layout=b.blit,p.layout
    case .Indexed: spec=b.indexed
    case .Project: spec=b.project
    case .Nearest:
        spec=b.resolve
        spec.fragment,spec.compare,spec.write_depth="nearestDepth",u8(w.CompareFunction.Always),true
    case .Resolve_Color:
        spec=b.resolve
        spec.fragment,spec.linear="resolveColor",true
    case .Resolve: spec=b.resolve
    case .Depth: spec=b.resolve_depth
    case .Reduce_Depth: spec=b.reduce_depth
    case .Meter: entry=b.meter
    case .Adapt: entry=b.adapt
    case .Rows: entry,mod=b.copy_rows,.Clip
    case .Clip: mod=.Clip
    case .Mip:
        mip:=shader(d,#load("../../../../core/shaders/gen/mipmap.wgsl",string))
        if mip==nil { return false }
        defer w.ShaderModuleRelease(mip)
        kernel^=compute(d,mip,"reduce")
        return kernel^!=nil
    }
    if render!=nil {
        for m in ([2]g.Module{spec.vertex_module,spec.fragment_module}) {
            if p.modules[m]==nil { p.modules[m]=shader(d,sources[m]) }
            if p.modules[m]==nil { return false }
        }
        if kind==.Nearest { render^=raster(d,&p.modules,spec,format=.Undefined) }
        else { render^=raster(d,&p.modules,spec,layout,samples=samples) }
        return render^!=nil
    }
    if p.modules[mod]==nil { p.modules[mod]=shader(d,sources[mod]) }
    if p.modules[mod]==nil { return false }
    if kind==.Clip { return true }
    kernel^=compute(d,p.modules[mod],entry)
    return kernel^!=nil
}

fragment :: proc(d: ^Device, p: ^Programs, source: string, message: []byte) -> (pipeline: w.RenderPipeline, err: string) {
    if !require(d,p,.Blit) { return nil,"surface layout unavailable" }
    validation_begin(d)
    module := shader(d,source)
    defer if module != nil { w.ShaderModuleRelease(module) }
    if valid,reason := validation_end(d,message); !valid { return nil,reason }
    if module == nil { return nil,"fragment unavailable" }
    spec := g.fragment_pipeline()
    validation_begin(d)
    pipe := raster(d,&p.modules,spec,p.layout,custom=module)
    if valid,reason := validation_end(d,message); !valid {
        if pipe != nil { w.RenderPipelineRelease(pipe) }
        return nil,reason
    }
    return pipe,""
}
