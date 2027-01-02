package device

import "core:mem"
import g "../graphics"
import w "vendor:wgpu"

Mesh :: struct {
    vertices, indices: w.Buffer,
    vertex_count, index_count: u32,
}

@(private)
Batch :: struct {
    stream, indirect: w.Buffer,
    command_offset: u32,
    params, instances, bytes: u64,
    shadow: Bindings,
    program: int,
    upload: w.Buffer,
    cached: Bindings,
}

Geometry :: struct {
    meshes: map[u32]Mesh,
    batches: [dynamic]Batch,
    cursor: int,
    filters: [2*g.MESH_VARIANTS][4]w.BindGroup,
    projected: Projected,
    eye: Eye,
    depth, dark, samples: Image,
    camera: [9]f32,
    has_camera: bool,
}

@(private)
drop_mesh :: proc(mesh: ^Mesh) {
    if mesh.vertices != nil { w.BufferRelease(mesh.vertices) }
    if mesh.indices != nil { w.BufferRelease(mesh.indices) }
    mesh^ = {}
}

@(private)
drop_batch :: proc(b: ^Batch, repaint := false, reuse := false) {
    upload, cached := b.upload, b.cached
    shadow := b.shadow
    if !reuse {
        release_group(&shadow)
        if upload != nil { w.BufferRelease(upload) }
        release_group(&cached)
        upload = nil
    }
    // A resize replays the last indirect arguments without running compute again.
    offset := b.command_offset if repaint else u32(0)
    saved := b.indirect if repaint else nil
    if !repaint && b.indirect != nil { w.BufferRelease(b.indirect) }
    if b.stream != nil { w.BufferRelease(b.stream) }
    b^ = {indirect=saved,command_offset=offset, upload=upload, cached=cached, shadow=shadow}
}

close_geometry :: proc(geo: ^Geometry) {
    for &b in geo.batches { drop_batch(&b) }
    for _,&m in geo.meshes { drop_mesh(&m) }
    delete(geo.meshes)
    delete(geo.batches)
    for row in geo.filters { for f in row { if f != nil { w.BindGroupRelease(f) } } }
    close_projection(&geo.projected)
    close_eye(&geo.eye)
    release(&geo.depth)
    release(&geo.samples)
    release(&geo.dark)
    geo^ = {}
}

// An edit can rewrite a range without changing identity or touching the
// index buffer. Full writes resize the resident storage only when necessary.
write_mesh :: proc(geo: ^Geometry, d: ^Device, u: ^g.Mesh_Write) -> bool {
    m := &geo.meshes[u.id]
    if u.vertex_count == 0 && u.index_count == 0 && u.range == 0 && len(u.vertices)+len(u.indices) == 0 {
        if m != nil { drop_mesh(m); delete_key(&geo.meshes,u.id) }
        return true
    }
    same := m != nil && m.vertex_count==u.vertex_count && m.index_count==u.index_count
    n := u64(len(u.vertices))
    if u.range != 0 {
        if !same || u.range > u.vertex_count || len(u.indices)>0 || n==0 || n%36!=0 { return false }
        offset := u64(u.range-1)*36
        if offset+n > u64(u.vertex_count)*36 { return false }
        w.QueueWriteBuffer(d.queue,m.vertices,offset,raw_data(u.vertices),uint(n))
        return true
    }
    if n==0 || n!=u64(u.vertex_count)*36 || u64(len(u.indices))!=u64(u.index_count)*4 { return false }
    if !same {
        next := Mesh{vertex_count=u.vertex_count,index_count=u.index_count}
        next.vertices = buffer(d,n,{.Storage,.CopyDst})
        next.indices = buffer(d,max(u64(4),u64(len(u.indices))),{.Index,.CopyDst})
        if next.vertices==nil || next.indices==nil { drop_mesh(&next); return false }
        if m != nil { drop_mesh(m) }
        geo.meshes[u.id] = next
        m = &geo.meshes[u.id]
    }
    w.QueueWriteBuffer(d.queue,m.vertices,0,raw_data(u.vertices),uint(n))
    if len(u.indices)>0 { w.QueueWriteBuffer(d.queue,m.indices,0,raw_data(u.indices),uint(len(u.indices))) }
    return true
}

@(private)
parameter_binding :: proc(b: ^Batch) -> w.BindGroupEntry {
    return {buffer=b.stream,offset=b.params,size=size_of(Params)}
}

@(private)
instance_binding :: proc(b: ^Batch) -> w.BindGroupEntry {
    return {binding=3,buffer=b.stream,offset=b.instances,size=b.bytes}
}

@(private)
Params :: [24]u32

@(private)
prepare_batch :: proc(b: ^Batch, d: ^Device, p: ^Programs, r: ^Resources, enc: w.CommandEncoder, m: ^Mesh, draw: ^g.Mesh_Batch,
                      size: [2]u32, vp: ^[16]f32, linear, projected, repaint: bool, data: []byte) -> bool {
    custom := draw.run.active
    if !custom && (draw.indexed || draw.view.has_state) { return false }
    n := u64(len(draw.instances))
    // A programmed draw can broadcast one row over a larger invocation range.
    if n!=0 && !(custom && n==48) && n!=u64(draw.instance_count)*48 { return false }
    params := (^Params)(&data[b.params])
    args := &draw.run.args if custom else nil
    i := g.mesh_parameters(vp,{size.x,size.y,m.vertex_count,draw.instance_count},draw.flags,linear,projected,args,params)
    if i<0 || i>=g.MESH_VARIANTS { return false }
    if !custom && draw.flags&64!=0 { i += g.MESH_VARIANTS }
    b.program = i
    copy(data[b.instances:b.instances+n], draw.instances)
    if !custom {
        if !require(d,p,.Mesh,int(i)) { return false }
        group := cached_group(&b.cached,d,p.meshes[i],{
            parameter_binding(b),
            {binding=2,buffer=m.vertices,size=w.BufferGetSize(m.vertices)},
            instance_binding(b),
        })
        if group==nil { return false }
    }
    if !repaint && custom && draw.run.indirect && b.indirect == nil {
        limit := m.vertex_count if m.vertex_count!=0 else max(u32)
        b.indirect = prepare_indirect(r,d,enc,&draw.run,draw.instance_count,m.index_count,limit)
        if b.indirect==nil { return false }
    }
    return true
}

draw_meshes :: proc(geo: ^Geometry, r: ^Resources, d: ^Device, p: ^Programs, enc: w.CommandEncoder,
                    t: ^Textures, dst: Image, s: ^g.Submission, inputs: []w.TextureView = nil, background := u32(0xff000000), repaint := false, timing: w.QuerySet=nil) -> bool {
    spall_scope("draw_meshes")
    if !prepare_meshes(geo,r,d,p,enc,s.mesh_draws,dst.size,s.has_work,s.has_projection,repaint) { return false }
    if !project_layers(geo,r,d,p,enc,s) { return false }
    if !s.has_work {
        close_eye(&geo.eye)
        return render_scene(geo,r,d,p,enc,t,dst,s,inputs,false,background)
    }
    e := &geo.eye
    plan := g.optics(dst.size,&s.work,&e.previous)
    if !ensure(d,&e.scene,dst.size,.RGBA16Float) ||
       !render_scene(geo,r,d,p,enc,t,e.scene,s,inputs,plan.depth,background,timing) { return false }
    if geo.samples.view != nil {
        if !resolve_color(e,d,p,enc,geo.samples.view,e.scene.view,&r.queries) { return false }
    }
    depth := geo.depth.view
    if plan.depth && geo.samples.view != nil {
        if !resolve_samples(e,d,p,enc,depth,dst.size,&r.queries) { return false }
        depth = e.nearest.view
    } else { release(&e.nearest) }
    return resolve_eye(e,r,d,p,enc,plan,&s.work,dst.view,t.images[s.input].view,depth,timing)
}

@(private)
render_scene :: proc(geo: ^Geometry, r: ^Resources, d: ^Device, p: ^Programs, enc: w.CommandEncoder,
                     t: ^Textures, dst: Image, s: ^g.Submission, inputs: []w.TextureView, sample_depth: bool, background: u32, timing: w.QuerySet=nil) -> bool {
    spall_scope("render_scene")
    count := u32(1)
    state: ^g.State
    if len(s.mesh_draws)>0 {
        first := &s.mesh_draws[0]
        if first.flags&64!=0 { count = 4 }
        if first.view.has_state { state = &first.view.state }
    }
    clear := background if state==nil else state.clear_rgba8
    fmt := w.TextureFormat.Depth32Float
    if state!=nil {
        if state.pipeline.format==1 { fmt = .Depth16Unorm }
        if state.pipeline.format==2 { fmt = .Depth24PlusStencil8 }
    }
    if sample_depth && fmt!=.Depth32Float { return false }
    if !attachment(d,&geo.depth,dst.size,fmt,count) { return false }
    color := w.RenderPassColorAttachment{view=dst.view,depthSlice=w.DEPTH_SLICE_UNDEFINED,loadOp=.Clear,storeOp=.Store}
    for &c,i in color.clearValue { c = f64(f32((clear>>(8*u32(i)))&255)/255) }
    if count>1 {
        if !attachment(d,&geo.samples,dst.size,dst.format,count) { return false }
        if dst.format == .RGBA16Float {
            color.view,color.resolveTarget,color.storeOp = geo.samples.view,nil,.Store
        } else {
            color.view,color.resolveTarget,color.storeOp = geo.samples.view,dst.view,.Discard
        }
    } else { release(&geo.samples) }
    depth := w.RenderPassDepthStencilAttachment{
        view=geo.depth.view,depthLoadOp=.Clear,depthStoreOp=.Store if sample_depth else .Discard,depthClearValue=1,
    }
    if state!=nil {
        depth.depthClearValue = state.clear_depth
        if fmt==.Depth24PlusStencil8 {
            depth.stencilLoadOp,depth.stencilStoreOp,depth.stencilClearValue = .Clear,.Discard,u32(state.clear_stencil)
        }
    }
    key := Variant{depth=fmt,optics=dst.format==.RGBA16Float}
    key.colors[0] = dst.format
    desc := w.RenderPassDescriptor{
        colorAttachmentCount=1,colorAttachments=&color,depthStencilAttachment=&depth,
    }
    if len(s.mesh_draws)>0 { measure(&r.queries,&desc) }
    first_pass:=w.PassTimestampWrites{querySet=timing,beginningOfPassWriteIndex=0,endOfPassWriteIndex=1}
    if timing!=nil { desc.timestampWrites=&first_pass }
    pass := w.CommandEncoderBeginRenderPass(enc,&desc)
    if pass == nil { return false }
    defer w.RenderPassEncoderRelease(pass)
    defer save_visibility(&r.queries,enc)
    defer w.RenderPassEncoderEnd(pass)
    return encode_meshes(geo,r,d,p,pass,t,dst.size,s.mesh_draws,key,inputs)
}

// One mapped allocation per pass, split only at the device limit. Bind
// each draw's exact range so shaders cannot read a neighbour's instances.
@(private)
plan_upload :: proc(geo: ^Geometry, draws: []g.Mesh_Batch, limits: ^w.Limits, repaint: bool) -> u64 {
    first := geo.cursor
    total := 0
    for &draw in draws {
        params := mem.align_formula(total, int(limits.minUniformBufferOffsetAlignment))
        instances := mem.align_formula(params + size_of(Params), int(limits.minStorageBufferOffsetAlignment))
        // Vertex-generated draws still bind one zero-initialized row.
        bytes := max(48, len(draw.instances))
        if u64(instances) + u64(bytes) > limits.maxBufferSize { break }

        if geo.cursor == len(geo.batches) && append(&geo.batches, Batch{}) != 1 { return 0 }
        b := &geo.batches[geo.cursor]
        drop_batch(b, repaint, true)
        if geo.cursor != first && b.upload != nil { w.BufferRelease(b.upload); b.upload = nil }
        b.params, b.instances, b.bytes = u64(params), u64(instances), u64(bytes)
        geo.cursor += 1
        total = instances + bytes
    }
    return u64(total)
}

@(private)
prepare_meshes :: proc(geo: ^Geometry, r: ^Resources, d: ^Device, p: ^Programs, enc: w.CommandEncoder,
                       draws: []g.Mesh_Batch, size: [2]u32, linear, projected, repaint: bool) -> bool {
    spall_scope("prepare_meshes")
    vp := g.view_projection(size, &geo.camera if geo.has_camera else nil)
    for start := 0; start < len(draws); {
        first := geo.cursor
        total := plan_upload(geo, draws[start:], &d.limits, repaint)
        if total == 0 { return false }
        // Keep the destination stable. Encode the copy in pass order so a
        // later submission cannot overwrite an earlier draw's instance data.
        head := &geo.batches[first]
        if head.upload == nil || w.BufferGetSize(head.upload) < total {
            if head.upload != nil { w.BufferRelease(head.upload) }
            head.upload = w.DeviceCreateBuffer(d.handle, &w.BufferDescriptor{
                size=total, usage={.Storage,.Uniform,.CopyDst},
            })
        }
        stream := head.upload
        if stream == nil { return false }
        stage := w.DeviceCreateBuffer(d.handle, &w.BufferDescriptor{
            size=total, usage={.CopySrc}, mappedAtCreation=true,
        })
        if stage == nil { return false }
        defer w.BufferRelease(stage)
        data := w.BufferGetMappedRange(stage, 0, uint(total))
        if raw_data(data) == nil { return false }
        defer {
            w.BufferUnmap(stage)
            w.CommandEncoderCopyBufferToBuffer(enc,stage,0,stream,0,total)
        }
        if !repaint && !validate_counts(geo,r,d,enc,geo.batches[first:geo.cursor],draws[start:][:geo.cursor-first]) { return false }
        for &b in geo.batches[first:geo.cursor] {
            w.BufferAddRef(stream)
            b.stream = stream
            draw := &draws[start]
            mesh, ok := streams(geo, r, draw)
            if !ok || !prepare_batch(&b, d, p, r, enc, &mesh, draw, size, &vp, linear, projected, repaint, data) {
                return false
            }
            start += 1
        }
    }
    return true
}

@(private)
mesh_texture :: proc(geo: ^Geometry, t: ^Textures, d: ^Device, id, flags: u32,
                     inputs: []w.TextureView, borrowed: ^Image) -> ^Image {
    if flags & g.DRAW_INPUT == 0 {
        if img := &t.images[id]; img != nil { return img }
        return &t.images[0]
    }
    if id>0 && id<=u32(len(inputs)) && inputs[id-1]!=nil {
        borrowed.view = inputs[id-1]
        return borrowed
    }
    if geo.dark.view == nil {
        geo.dark = image(d, {1,1}, .RGBA8Unorm, {.TextureBinding,.CopyDst})
        if !upload(d, geo.dark, {}, {1,1}, {15,15,15,255}) {
            release(&geo.dark)
            return nil
        }
    }
    return &geo.dark
}

@(private)
mesh_albedo :: proc(img: ^Image, d: ^Device, pipe: w.RenderPipeline) -> w.BindGroup {
    if img.albedo_pipeline != pipe {
        next := bind(d, pipe, 1, {{binding=1, textureView=img.view}})
        if next == nil { return nil }
        if img.albedo != nil { w.BindGroupRelease(img.albedo) }
        img.albedo, img.albedo_pipeline = next, pipe
    }
    return img.albedo
}

@(private)
encode_meshes :: proc(geo: ^Geometry, r: ^Resources, d: ^Device, p: ^Programs, pass: w.RenderPassEncoder,
                       t: ^Textures, size: [2]u32, draws: []g.Mesh_Batch, key: Variant, inputs: []w.TextureView) -> bool {
    spall_scope("encode_meshes")
    first := geo.cursor-len(draws)
    changed := false
    last := -1
    for &draw,i in draws {
        if !apply_view(pass,&draw.view,size,&changed) {
            for _ in 0..<g.draw_count(&draw.run) {
                if !begin_draw(&r.queries,pass) { return false }
                end_draw(&r.queries,pass)
            }
            continue
        }
        m,ok := streams(geo,r,&draw)
        if !ok { return false }
        // A neighbouring pane can supply a different view on every draw.
        borrowed: Image
        defer if borrowed.albedo != nil { w.BindGroupRelease(borrowed.albedo) }
        img := mesh_texture(geo, t, d, draw.tex_id, draw.flags, inputs, &borrowed)
        if img == nil || img.view == nil { return false }
        if draw.run.active {
            last = -1
            if !draw_program(d,pass,r,t,&geo.batches[first+i],&m,&draw,img.view,key,inputs) { return false }
            continue
        }
        program := geo.batches[first+i].program
        pipe := p.meshes[program]
        if program!=last {
            w.RenderPassEncoderSetPipeline(pass,pipe)
            if program%g.MESH_VARIANTS==3 {
                v := &geo.projected
                slot := &v.groups[program/g.MESH_VARIANTS]
                if slot^ == nil {
                    compare := sample(r,d,768 | 8 | 3)
                    if compare==nil || v.depth.view==nil || v.params==nil { return false }
                    slot^ = bind(d,pipe,3,{
                        {binding=0,buffer=v.params,size=80},
                        {binding=1,textureView=v.depth.view},
                        {binding=2,sampler=compare},
                    })
                    if slot^==nil { return false }
                }
                w.RenderPassEncoderSetBindGroup(pass,3,slot^)
            }
            last = program
        }
        albedo := mesh_albedo(img, d, pipe)
        if albedo == nil { return false }
        index := draw.flags&3
        if geo.filters[program][index] == nil {
            sample := sampler(d,g.builtins().materials[index])
            if sample == nil { return false }
            defer w.SamplerRelease(sample)
            geo.filters[program][index] = bind(d,pipe,2,{{binding=0,sampler=sample}})
            if geo.filters[program][index] == nil { return false }
        }
        w.RenderPassEncoderSetBindGroup(pass,0,geo.batches[first+i].cached.group)
        w.RenderPassEncoderSetBindGroup(pass,1,albedo)
        w.RenderPassEncoderSetBindGroup(pass,2,geo.filters[program][index])
        w.RenderPassEncoderSetIndexBuffer(pass,m.indices,.Uint32,0,w.BufferGetSize(m.indices))
        if !begin_draw(&r.queries,pass) { return false }
        defer end_draw(&r.queries,pass)
        w.RenderPassEncoderDrawIndexed(pass,m.index_count,draw.instance_count,0,0,0)
    }
    return true
}
