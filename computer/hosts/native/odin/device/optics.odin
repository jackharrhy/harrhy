package device

import g "../graphics"
import w "vendor:wgpu"

// Keep the exposure history independent of the scene's pixel dimensions.
// The projected texture follows the light's revision, not the view clock.
Eye :: struct {
    reduced_group, resolved_group, nearest_group, color_resolve_group: Bindings,
    meter_group, adapt_group: Bindings,
    previous: [16]byte,
    state, params: w.Buffer,
    scene, reduced, nearest: Image,
}

Projected :: struct {
    key: [80]byte,
    depth: Image,
    params: w.Buffer,
    groups: [2]w.BindGroup,
    valid: bool,
}

@(private)
close_eye :: proc(e: ^Eye) {
    release_group(&e.reduced_group)
    release_group(&e.resolved_group)
    release_group(&e.nearest_group)
    release_group(&e.color_resolve_group)
    release_group(&e.meter_group)
    release_group(&e.adapt_group)
    release(&e.scene)
    release(&e.reduced)
    release(&e.nearest)
    if e.params!=nil { w.BufferRelease(e.params) }
    if e.state!=nil { w.BufferRelease(e.state) }
    e^ = {}
}

@(private)
close_projection :: proc(v: ^Projected) {
    for group in v.groups { if group!=nil { w.BindGroupRelease(group) } }
    if v.params!=nil { w.BufferRelease(v.params) }
    release(&v.depth)
    v^ = {}
}

@(private)
project_layers :: proc(geo: ^Geometry, r: ^Resources, d: ^Device, p: ^Programs,
                       enc: w.CommandEncoder, s: ^g.Submission) -> bool {
    v := &geo.projected
    if !s.has_projection { close_projection(v); return true }
    plan := g.projection(&s.projection,&v.key if v.valid else nil)
    if !plan.redraw { return true }
    if !require(d,p,.Project) { return false }
    if plan.resize {
        close_projection(v)
        v.depth = image(d,{plan.side,plan.side},.Depth32Float,{.RenderAttachment,.TextureBinding})
        v.params = buffer(d,80,{.Uniform,.CopyDst})
        if v.depth.view==nil || v.params==nil { return false }
    }
    w.QueueWriteBuffer(d.queue,v.params,0,&s.projection[16],64)
    depth := w.RenderPassDepthStencilAttachment{
        view=v.depth.view,depthLoadOp=.Clear,depthStoreOp=.Store,depthClearValue=1,
    }
    pass := w.CommandEncoderBeginRenderPass(enc,&w.RenderPassDescriptor{depthStencilAttachment=&depth})
    if pass==nil { return false }
    defer w.RenderPassEncoderRelease(pass)
    defer w.RenderPassEncoderEnd(pass)
    w.RenderPassEncoderSetPipeline(pass,p.project)
    for &draw,i in s.mesh_draws {
        if draw.layer_mask&plan.mask==0 { continue }
        mesh,ok := geo.meshes[draw.mesh_id]
        if !ok { return false }
        b := &geo.batches[geo.cursor-len(s.mesh_draws)+i]
        group := cached_group(&b.shadow,d,p.project,{
            {binding=0,buffer=v.params,size=80},
            {binding=2,buffer=mesh.vertices,size=w.BufferGetSize(mesh.vertices)},
            instance_binding(b),
        })
        if group==nil { return false }
        w.RenderPassEncoderSetBindGroup(pass,0,group)
        w.RenderPassEncoderSetIndexBuffer(pass,mesh.indices,.Uint32,0,w.BufferGetSize(mesh.indices))
        w.RenderPassEncoderDrawIndexed(pass,mesh.index_count,draw.instance_count,0,0,0)
    }
    v.key,v.valid = s.projection,true
    return true
}

@(private)
fullscreen :: proc(slot: ^Bindings, d: ^Device, q: ^Queries, enc: w.CommandEncoder, pipe: w.RenderPipeline,
                   dst: w.TextureView, bindings: []w.BindGroupEntry, timing: w.QuerySet=nil) -> bool {
    group := cached_group(slot,d,pipe,bindings)
    if group==nil { return false }
    color := w.RenderPassColorAttachment{
        view=dst,depthSlice=w.DEPTH_SLICE_UNDEFINED,loadOp=.Clear,storeOp=.Store,clearValue={0,0,0,1},
    }
    writes:=timestamp(q)
    last_pass:=w.PassTimestampWrites{querySet=timing,beginningOfPassWriteIndex=2,endOfPassWriteIndex=3}
    if timing!=nil { writes=&last_pass }
    pass := w.CommandEncoderBeginRenderPass(enc,&w.RenderPassDescriptor{colorAttachmentCount=1,colorAttachments=&color,timestampWrites=writes})
    if pass==nil { return false }
    defer w.RenderPassEncoderRelease(pass)
    defer w.RenderPassEncoderEnd(pass)
    w.RenderPassEncoderSetPipeline(pass,pipe)
    w.RenderPassEncoderSetBindGroup(pass,0,group)
    w.RenderPassEncoderDraw(pass,3,1,0,0)
    return true
}

resolve_samples :: proc(e: ^Eye, d: ^Device, p: ^Programs, enc: w.CommandEncoder,
                        src: w.TextureView, size: [2]u32, queries: ^Queries) -> bool {
    if !attachment(d,&e.nearest,size,.Depth32Float,1) { return false }
    if !require(d,p,.Nearest) { return false }
    group := cached_group(&e.nearest_group,d,p.nearest_depth,{{binding=8,textureView=src}})
    if group==nil { return false }
    depth := w.RenderPassDepthStencilAttachment{
        view=e.nearest.view,depthLoadOp=.Clear,depthStoreOp=.Store,depthClearValue=1,
    }
    pass := w.CommandEncoderBeginRenderPass(enc,&w.RenderPassDescriptor{
        depthStencilAttachment=&depth,timestampWrites=timestamp(queries),
    })
    if pass==nil { return false }
    defer w.RenderPassEncoderRelease(pass)
    defer w.RenderPassEncoderEnd(pass)
    w.RenderPassEncoderSetPipeline(pass,p.nearest_depth)
    w.RenderPassEncoderSetBindGroup(pass,0,group)
    w.RenderPassEncoderDraw(pass,3,1,0,0)
    return true
}

resolve_color :: proc(e: ^Eye, d: ^Device, p: ^Programs, enc: w.CommandEncoder,
                      src, dst: w.TextureView, queries: ^Queries) -> bool {
    if !require(d,p,.Resolve_Color) { return false }
    return fullscreen(&e.color_resolve_group,d,queries,enc,p.resolve_color,dst,{{binding=9,textureView=src}})
}

resolve_eye :: proc(e: ^Eye, r: ^Resources, d: ^Device, p: ^Programs, enc: w.CommandEncoder,
                    plan: g.Optics, root: ^[80]byte, dst, input_view, depth: w.TextureView, timing: w.QuerySet=nil) -> bool {
    if input_view==nil { return false }
    if e.params==nil { e.params = buffer(d,80,{.Uniform,.CopyDst}) }
    if e.state==nil { e.state = buffer(d,144,{.Storage,.CopyDst,.CopySrc}) }
    if e.params==nil || e.state==nil { return false }
    w.QueueWriteBuffer(d.queue,e.params,0,root,80)
    scene := w.BindGroupEntry{binding=0,textureView=e.scene.view}
    state := w.BindGroupEntry{binding=1,buffer=e.state,size=144}
    params := w.BindGroupEntry{binding=2,buffer=e.params,size=80}
    if plan.meter {
        w.CommandEncoderClearBuffer(enc,e.state,0,64)
        if !require(d,p,.Meter) { return false }
        if !compute_pass(d,enc,p.meter,{scene,state,params},{plan.groups.x,plan.groups.y,1},slot=&e.meter_group) { return false }
    }
    if plan.adapt && !require(d,p,.Adapt) { return false }
    if plan.adapt && !compute_pass(d,enc,p.adapt,{state,params},{1,1,1},base=1,slot=&e.adapt_group) { return false }
    state.binding = 3
    filter := sample(r,d,7)
    if filter==nil { return false }
    bindings := [?]w.BindGroupEntry{
        scene,params,state,{binding=4,textureView=input_view},{binding=5,sampler=filter},
        {binding=6,textureView=depth},{binding=7},
    }
    if plan.depth {
        if !ensure(d,&e.reduced,plan.half,.RGBA16Float) { return false }
        if !require(d,p,.Reduce_Depth) { return false }
        if !fullscreen(&e.reduced_group,d,&r.queries,enc,p.reduce_depth,e.reduced.view,{scene,params,bindings[5]}) { return false }
        bindings[6].textureView = e.reduced.view
    } else { release(&e.reduced) }
    n := 7 if plan.depth else 5
    if !require(d,p,.Depth if plan.depth else .Resolve) { return false }
    if !fullscreen(&e.resolved_group,d,&r.queries,enc,p.resolve_depth if plan.depth else p.resolve,dst,bindings[:n],timing) { return false }
    copy(e.previous[:],root[:16])
    return true
}
