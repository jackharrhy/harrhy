package device

import "core:slice"
import g "../graphics"
import w "vendor:wgpu"

@(private)
Uniform :: struct {
    buffer: w.Buffer,
    group, tiled: w.BindGroup,
    source: Bindings,
    last: w.TextureView,
    size: [2]u32,
    sent: bool,
    words: [20]u32,
}

@(private)
write_uniform :: proc(d: ^Device, u: ^Uniform, data: []u32) {
    if d.canvas_mode!=.Full && u.sent && slice.equal(u.words[:len(data)],data) { return }
    w.QueueWriteBuffer(d.queue,u.buffer,0,raw_data(data),uint(len(data)*4))
    if d.canvas_mode!=.Full { copy(u.words[:],data); u.sent=true }
    d.canvas_stats.uniforms+=1
}

Canvas :: struct {
    layers: g.Layers,
    retained: Retained,
    storage: [5]w.Buffer,
    fixed: [3]^Immutable,
    glyphs: [dynamic]Uniform,
    surfaces: [dynamic]Uniform,
    filters: [2]w.BindGroup,
}

@(private)
drop_uniform :: proc(u: ^Uniform) {
    release_group(&u.source)
    if u.tiled!=nil { w.BindGroupRelease(u.tiled) }
    if u.group != nil { w.BindGroupRelease(u.group) }
    if u.buffer != nil { w.BufferRelease(u.buffer) }
    u^ = {}
}

close_canvas :: proc(c: ^Canvas) {
    for &u in c.glyphs { drop_uniform(&u) }
    for &u in c.surfaces { drop_uniform(&u) }
    for b in c.storage { if b != nil { w.BufferRelease(b) } }
    for it in c.fixed {release_immutable(it)}
    for f in c.filters { if f != nil { w.BindGroupRelease(f) } }
    delete(c.glyphs)
    delete(c.surfaces)
    close_retained(&c.retained)
    g.release_layers(&c.layers)
    c^ = {}
}

// Retain bindings across resizes, including the five shared Slug buffers.
// The producer may release the recording as soon as the writes are queued.
update_canvas :: proc(c: ^Canvas, d: ^Device, p: ^Programs, s: ^g.Scene, world: bool = false) -> bool {
    l := &c.layers
    r:=&c.retained
    if r.valid && (world || s.dirty && (!slice.equal(l.order[:l.draws],s.ops) ||
        !slice.equal(l.surfaces[:l.images],s.composites))) { r.valid=false }
    if r.valid && s.slug.draw_dirty!=0 {
        if len(s.slug.batches)!=int(l.batches) { r.valid=false }
        for &b,i in s.slug.batches {
            if !r.valid { break }
            prev:=&l.glyphs[i]
            if prev.first!=b.first_instance || prev.count!=b.instance_count || prev.clear!=b.clear_to_paper ||
               prev.width!=b.width || prev.height!=b.height || prev.uniforms[9]!=b.paper_rgba8 ||
               prev.uniforms[4]!=s.slug.curve_count || prev.uniforms[5]!=s.slug.band_words ||
               prev.uniforms[6]!=s.slug.shape_count || prev.uniforms[7]!=s.slug.clip_count ||
               !slice.equal(prev.uniforms[12:],b.pens[:]) { r.valid=false }
        }
    }
    if !g.retain(l,s,world) { return false }
    if int(l.batches)>len(c.glyphs) && resize(&c.glyphs,int(l.batches))!=nil {return false}
    if s.slug.geom_dirty != 0 || s.slug.draw_dirty != 0 {
        if !require(d,p,.Slug) { return false }
        if c.fixed[0]==nil || s.slug.geom_dirty==2 {
            for &it,i in c.fixed {
                data:=s.slug.fixed[i]
                d.canvas_stats.offered+=u64(len(data))
                next:=acquire(d,data)
                if next==nil {return false}
                release_immutable(it)
                it=next
            }
            for &u in c.glyphs {
                if u.tiled!=nil { w.BindGroupRelease(u.tiled); u.tiled=nil }
                if u.group!=nil { w.BindGroupRelease(u.group); u.group=nil }
            }
            r.valid=false
        }
        for &b,i in c.storage {
            need := u64(l.storage[i])
            if i<3 { need=max(64,u64(s.slug.private_sizes[i])) }
            if b != nil && w.BufferGetSize(b) >= need { continue }
            limit := min(d.limits.maxBufferSize,d.limits.maxStorageBufferBindingSize) & ~u64(3)
            if need > limit { return false }
            capacity := need
            if b != nil { capacity = min(limit,max(need,2*w.BufferGetSize(b))) }
            next := buffer(d,capacity,{.Storage,.CopyDst,.CopySrc})
            if next == nil { return false }
            if b != nil {
                enc := w.DeviceCreateCommandEncoder(d.handle)
                w.CommandEncoderCopyBufferToBuffer(enc,b,0,next,0,w.BufferGetSize(b))
                cmd := w.CommandEncoderFinish(enc)
                w.QueueSubmit(d.queue,{cmd})
                w.CommandBufferRelease(cmd)
                w.CommandEncoderRelease(enc)
                for &u in c.glyphs {
                    if u.tiled!=nil { w.BindGroupRelease(u.tiled); u.tiled=nil }
                    if u.group != nil { w.BindGroupRelease(u.group); u.group = nil }
                }
                w.BufferRelease(b)
            }
            b = next
        }
        for &u in c.glyphs[:l.batches] {
            if u.group != nil { continue }
            if u.buffer == nil { u.buffer = buffer(d,80,{.Uniform,.CopyDst}) }
            if u.buffer == nil { return false }
            entries: [9]w.BindGroupEntry
            for it,i in c.fixed {entries[6+i]={binding=u32(6+i),buffer=it.gpu,size=w.BufferGetSize(it.gpu)}}
            entries[0] = {binding=0,buffer=u.buffer,size=80}
            for b,i in c.storage { entries[i+1] = {binding=u32(i+1),buffer=b,size=w.BufferGetSize(b)} }
            u.group = bind(d,p.slug,0,entries[:])
            if u.group == nil { return false }
        }
        for b,i in s.slug.data {
            if len(b) == 0 { continue }
            offset := s.slug.offsets[i] if i < 4 else 0
            d.canvas_stats.offered+=u64(len(b))
            data:=b
            if d.canvas_mode!=.Full { offset,data=g.difference(&r.writes,i,offset,b) }
            if len(data)==0 { continue }
            r.valid=false
            w.QueueWriteBuffer(d.queue,c.storage[l.slots[i]],u64(offset),raw_data(data),uint(len(data)))
            d.canvas_stats.uploaded+=u64(len(data))
            d.canvas_stats.writes+=1
        }
    }
    if l.images != 0 {
        if !require(d,p,.Blit) { return false }
        for &f,i in c.filters {
            if f != nil { continue }
            sample := sampler(d,g.builtins().materials[i])
            if sample == nil { return false }
            defer w.SamplerRelease(sample)
            f = bind(d,p.blit,2,{{binding=0,sampler=sample}})
            if f == nil { return false }
        }
        if int(l.images)>len(c.surfaces) && resize(&c.surfaces,int(l.images)) != nil { return false }
        for &u in c.surfaces[:l.images] {
            if u.group != nil { continue }
            if u.buffer == nil { u.buffer = buffer(d,64,{.Uniform,.CopyDst}) }
            if u.buffer == nil { return false }
            u.group = bind(d,p.blit,0,{{binding=1,buffer=u.buffer,size=64}})
            if u.group == nil { return false }
        }
    }
    for &u in c.surfaces[l.images:] { if u.buffer != nil { drop_uniform(&u) } }
    return true
}

Source :: struct {
    key: [2]u32,
    view, linear_view: w.TextureView,
    changed: bool,
    size: [2]u32,
}

@(private)
blit :: proc(c: ^Canvas, d: ^Device, p: ^Programs, pass: w.RenderPassEncoder, i: u32, src: ^Source,
             logical, pixels: [2]u32, fragments: []w.RenderPipeline, lib: ^Library, tiled: bool) -> (ok, visible: bool) {
    op := &c.layers.surfaces[i]
    plan := g.composite(op,logical,pixels,src.size)
    if !plan.visible { return true,false }
    pipe := p.tile_blit if tiled else p.blit
    if plan.program != 0 {
        if int(plan.program) > len(fragments) { return false,false }
        if lib!=nil { pipe=surface_pipeline(d,p,lib,int(plan.program-1)) }
        else { pipe=fragments[plan.program-1] }
        if pipe == nil { return false,false }
    }
    view := src.linear_view if plan.linear && src.linear_view != nil else src.view
    group := cached_group(&c.surfaces[i].source,d,p.blit,{{binding=1,textureView=view}},1)
    if group == nil { return false,false }
    u := &c.surfaces[i]
    words:=transmute([16]u32)plan.uniforms
    write_uniform(d,u,words[:])
    w.RenderPassEncoderSetPipeline(pass,pipe)
    w.RenderPassEncoderSetBindGroup(pass,0,u.group)
    w.RenderPassEncoderSetBindGroup(pass,1,group)
    w.RenderPassEncoderSetBindGroup(pass,2,c.filters[int(plan.linear)])
    x,y,width,height := plan.scissor[0],plan.scissor[1],plan.scissor[2],plan.scissor[3]
    w.RenderPassEncoderSetScissorRect(pass,x,y,width,height)
    w.RenderPassEncoderDraw(pass,4,1,0,0)
    return true,true
}

// Resolve live imports on every repaint. The caller owns texture views and
// must discard the encoder on failure. No imported view survives the pass.
paint_canvas :: proc(c: ^Canvas, d: ^Device, p: ^Programs, enc: w.CommandEncoder, dst: Image,
                     logical: [2]u32, dpr: u32, local: ^Textures = nil, imports: []Source = nil,
                     fragments: []w.RenderPipeline = nil, clear := true, rgba := u32(0xff000000), lib: ^Library=nil,
                     persistent := false) -> (visible: u32, ok: bool) {
    if min(logical.x,logical.y,dpr) == 0 || dst.view == nil || dst.format != .BGRA8Unorm { return 0,false }
    keys := make([][2]u32,len(imports))
    defer delete(keys)
    seen := make([]bool,len(imports))
    defer delete(seen)
    for src,i in imports { keys[i] = src.key }
    l := &c.layers
    g.paint(l,dst.size,dpr,keys[:len(imports)])
    paper := l.paper if l.clear else rgba
    r:=&c.retained
    eligible:=persistent && d.canvas_mode==.Tiled && clear && dst.texture!=nil && l.draws!=0
    partial:=eligible && plan_tiles(c,dst,logical,dpr,paper,imports)
    if !eligible { r.valid=false }
    n:=u64((dst.size.x+31)/32)*u64((dst.size.y+31)/32)
    d.canvas_stats.tiles+=n
    if partial && len(r.grid.words)==4 {
        for op in l.order[:l.draws] {
            if op.kind!=.Surface { continue }
            port:=l.ports[op.index]
            if port<0 || seen[port] || imports[port].view==nil { continue }
            if g.composite(&l.surfaces[op.index],logical,dst.size,imports[port].size).visible {
                seen[port]=true
                visible+=1
            }
        }
        d.canvas_stats.skipped+=1
        return visible,true
    }
    defer if !ok { r.valid=false }
    target := w.RenderPassColorAttachment{
        view=dst.view,depthSlice=w.DEPTH_SLICE_UNDEFINED,
        loadOp=.Clear if clear || l.clear else .Load,storeOp=.Store,
    }
    for &n,i in target.clearValue { n = f64(f32((paper>>(8*u32(i)))&255)/255) }
    desc:=w.RenderPassDescriptor{colorAttachmentCount=1,colorAttachments=&target}
    depth:w.RenderPassDepthStencilAttachment
    // Insufficient scratch space only disables partial repaint.
    partial=partial && prepare_tiles(r,d,p)
    if partial {
        target.loadOp=.Load
        depth={view=r.depth.view,depthLoadOp=.Clear,depthStoreOp=.Discard,depthClearValue=1}
        desc.depthStencilAttachment=&depth
        d.canvas_stats.partial+=1
        d.canvas_stats.painted+=u64(len(r.grid.words)-4)
    } else {
        d.canvas_stats.full+=1
        d.canvas_stats.painted+=n
    }
    pass := w.CommandEncoderBeginRenderPass(enc,&desc)
    if pass == nil { return 0,false }
    defer w.RenderPassEncoderRelease(pass)
    defer w.RenderPassEncoderEnd(pass)
    if partial {
        w.RenderPassEncoderSetPipeline(pass,p.tiles)
        w.RenderPassEncoderSetBindGroup(pass,0,r.group)
        w.RenderPassEncoderDraw(pass,4,u32(len(r.grid.words)-4),0,0)
    }
    for op in l.order[:l.draws] {
        i := op.index
        switch op.kind {
        case .Invalid: return 0,false
        case .Slug:
            glyph := &l.glyphs[i]
            if glyph.count == 0 { continue }
            u := &c.glyphs[i]
            write_uniform(d,u,glyph.uniforms[:])
            pipe,group:=p.slug,u.group
            if partial {
                pipe=p.tile_slug
                if u.tiled==nil {
                    entries: [9]w.BindGroupEntry
                    for it,j in c.fixed {entries[6+j]={binding=u32(6+j),buffer=it.gpu,size=w.BufferGetSize(it.gpu)}}
                    entries[0] = {binding=0,buffer=u.buffer,size=80}
                    for b,j in c.storage { entries[j+1] = {binding=u32(j+1),buffer=b,size=w.BufferGetSize(b)} }
                    u.tiled=bind(d,pipe,0,entries[:])
                    if u.tiled==nil { return 0,false }
                }
                group=u.tiled
            }
            w.RenderPassEncoderSetPipeline(pass,pipe)
            w.RenderPassEncoderSetBindGroup(pass,0,group)
            w.RenderPassEncoderSetScissorRect(pass,0,0,dst.size.x,dst.size.y)
            w.RenderPassEncoderDraw(pass,4,glyph.count,0,glyph.first)
        case .Surface:
            port := l.ports[i]
            item: Source
            src: ^Source
            if port >= 0 {
                src = &imports[port]
            } else if local != nil && l.surfaces[i].filter&g.IMPORT == 0 {
                op := &l.surfaces[i]
                if img,found := local.images[op.handle]; found && op.epoch==1 {
                    item = {key={op.handle,op.epoch},view=img.view,linear_view=img.srgb,size=img.size}
                    src = &item
                }
            }
            if src == nil || src.view == nil { continue }
            drawn,shown := blit(c,d,p,pass,i,src,logical,dst.size,fragments,lib,partial)
            if !drawn { return 0,false }
            if shown && port >= 0 && !seen[port] { seen[port]=true; visible+=1 }
        }
    }
    return visible,true
}
