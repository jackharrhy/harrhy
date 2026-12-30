package device

import g "../graphics"
import w "vendor:wgpu"

@(private)
Clip_Key :: struct { state: u32, color, depth: w.TextureFormat, samples: u32 }

Triangles :: struct {
    streams: w.Buffer,
    groups: [dynamic]Bindings,
    used: int,
    capacity: u64,
    depth: Image,
    pipelines: map[Clip_Key]w.RenderPipeline,
}

close_triangles :: proc(r: ^Triangles) {
    if r.streams != nil { w.BufferRelease(r.streams) }
    for &slot in r.groups { release_group(&slot) }
    delete(r.groups)
    release(&r.depth)
    for _,p in r.pipelines { w.RenderPipelineRelease(p) }
    delete(r.pipelines)
    r^ = {}
}

@(private)
sample :: proc(r: ^Resources, d: ^Device, code: u16) -> w.Sampler {
    if s,ok := r.samplers[code]; ok { return s }
    s := sampler(d,code)
    if s != nil { r.samplers[code] = s }
    return s
}

@(private)
apply_view :: proc(pass: w.RenderPassEncoder, view: ^g.View, size: [2]u32, changed: ^bool) -> bool {
    if !view.active && !changed^ { return true }
    v := view^
    if !g.fit_view(&v,size) { return false }
    a,s := v.viewport,v.scissor
    w.RenderPassEncoderSetViewport(pass,f32(a.x),f32(a.y),f32(a.z),f32(a.w),v.depth.x,v.depth.y)
    w.RenderPassEncoderSetScissorRect(pass,s.x,s.y,s.z,s.w)
    changed^ = v.active
    return true
}

// Compare actual views each time. A page reload may replace a texture
// without changing its handle or its size.
@(private)
clip_group :: proc(geo: ^Geometry, r: ^Triangles, resources: ^Resources, d: ^Device, p: ^Programs, enc: w.CommandEncoder,
                   images: ^Textures, group: ^g.Group, dst: Image, bytes: u64, inputs: []w.TextureView) -> bool {
    meshes: []g.Mesh_Batch
    if len(group.colors)>0 { meshes = group.colors[len(group.colors)-1].meshes }
    q: Pass
    defer for view in q.views { if view!=nil { w.TextureViewRelease(view) } }
    if !configure(&q,d,images,&r.depth,group,dst,meshes) { return false }
    if len(meshes)>0 && !prepare_meshes(geo,resources,d,p,enc,meshes,q.size,false,false,false) { d.failure="clip: mesh preparation"; return false }
    measure(&resources.queries,&q.desc)
    pass := w.CommandEncoderBeginRenderPass(enc,&q.desc)
    if pass == nil { d.failure="clip: render pass"; return false }
    defer w.RenderPassEncoderRelease(pass)
    defer save_visibility(&resources.queries,enc)
    defer w.RenderPassEncoderEnd(pass)
    if len(meshes)>0 { return encode_meshes(geo,resources,d,p,pass,images,q.size,meshes,q.formats,inputs) }
    if len(group.draws) == 0 { return true }
    if bytes == 0 { d.failure="clip: missing vertices"; return false }
    w.RenderPassEncoderSetVertexBuffer(pass,0,r.streams,0,bytes)
    changed := false
    last: w.RenderPipeline
    for &b in group.draws {
        if b.first >= b.end || u64(b.end)*36 > bytes { d.failure="clip: vertex span"; return false }
        if !begin_draw(&resources.queries,pass) { d.failure="clip: draw query"; return false }
        defer end_draw(&resources.queries,pass)
        if !apply_view(pass,&b.view,q.size,&changed) { continue }
        key := Clip_Key{b.state,q.formats.colors[0],q.formats.depth,q.samples}
        pipe := r.pipelines[key]
        if pipe == nil {
            if !require(d,p,.Clip) { return false }
            pipe = raster(d,&p.modules,g.clip_pipeline(b.state),format=key.color,depth=key.depth,samples=key.samples)
            if pipe == nil { d.failure="clip: raster pipeline"; return false }
            r.pipelines[key] = pipe
        }
        if pipe != last { w.RenderPassEncoderSetPipeline(pass,pipe); last = pipe }
        base,light := images.images[b.textures.x],images.images[b.textures.y]
        if base.view == nil || light.view == nil { continue }
        if b.level!=0 {
            if b.level>w.TextureGetMipLevelCount(base.texture) { d.failure="clip: texture mip"; return false }
            base.view = plane_view(base,b.level-1,b.slice.plane,false)
            if base.view==nil { d.failure="clip: missing texture"; return false }
        }
        defer if b.level!=0 { w.TextureViewRelease(base.view) }
        first := sample(resources,d,b.samplers.x)
        second := sample(resources,d,b.samplers.y)
        if first == nil || second == nil { d.failure="clip: sampler"; return false }
        entries := [?]w.BindGroupEntry{
            {binding=0,textureView=base.view},{binding=2,sampler=first},
            {binding=1,textureView=light.view},{binding=3,sampler=second},
        }
        if r.used == len(r.groups) && append(&r.groups,Bindings{}) != 1 { d.failure="clip: binding storage"; return false }
        bindings := cached_group(&r.groups[r.used],d,pipe,entries[:2 if b.volume else 4])
        r.used += 1
        if bindings == nil { d.failure="clip: bind group"; return false }
        w.RenderPassEncoderSetBindGroup(pass,0,bindings)
        w.RenderPassEncoderDraw(pass,b.end-b.first,1,b.first,b.cutoff)
    }
    return true
}

// Stream the packed vertices once, regardless of how many passes use them.
draw_triangles :: proc(geo: ^Geometry, r: ^Triangles, resources: ^Resources, d: ^Device, p: ^Programs, enc: w.CommandEncoder,
                       t: ^Textures, dst: Image, s: ^g.Submission, inputs: []w.TextureView) -> bool {
    r.used = 0
    defer for len(r.groups) > r.used {
        slot := pop(&r.groups)
        release_group(&slot)
    }
    bytes := u64(len(s.vertices))
    if bytes > d.limits.maxBufferSize { d.failure="clip: vertex capacity"; return false }
    if r.capacity < bytes {
        capacity := u64(1)
        for capacity < bytes { capacity *= 2 }
        capacity = min(capacity,d.limits.maxBufferSize)
        next := buffer(d,capacity,{.Vertex,.CopyDst})
        if next == nil { d.failure="clip: vertex allocation"; return false }
        if r.streams != nil { w.BufferRelease(r.streams) }
        r.streams,r.capacity = next,capacity
    }
    if bytes != 0 { w.QueueWriteBuffer(d.queue,r.streams,0,raw_data(s.vertices),uint(bytes)) }
    for &group in s.groups {
        if len(group.colors)==1 && group.colors[0].transfer.active {
            if !transfer(resources,d,p,enc,t,&group.colors[0],s.readback.tag) { d.failure="clip: transfer"; return false }
            continue
        }
        for &a in group.colors { if !allocate_target(t,d,&a) { d.failure="clip: target allocation"; return false } }
        if len(group.colors)==1 && group.colors[0].run.active {
            if !dispatch(resources,d,enc,t,&group.colors[0]) { d.failure="clip: dispatch"; return false }
            continue
        }
        if !clip_group(geo,r,resources,d,p,enc,t,&group,dst,bytes,inputs) { return false }
    }
    return true
}
