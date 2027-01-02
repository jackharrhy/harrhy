package device

import g "../graphics"
import w "vendor:wgpu"

@(private)
streams :: proc(geo: ^Geometry, r: ^Resources, draw: ^g.Mesh_Batch) -> (Mesh,bool) {
    if len(draw.instances)!=0 {
        m,ok := geo.meshes[draw.mesh_id]
        return m,ok
    }
    if !draw.run.active || r.empty==nil { return {},false }
    m := Mesh{vertices=r.empty,indices=r.empty}
    if draw.indexed {
        idx := draw.indices
        b := r.buffers[draw.mesh_id]
        if b==nil || idx.y==0 || (idx.z!=2 && idx.z!=4) || u64(idx.x)+u64(idx.y)>w.BufferGetSize(b) { return {},false }
        m.indices,m.index_count = b,idx.y/idx.z
    }
    return m,true
}

@(private)
draw_program :: proc(d: ^Device, pass: w.RenderPassEncoder, r: ^Resources, t: ^Textures, b: ^Batch,
                     m: ^Mesh, item: ^g.Mesh_Batch, view: w.TextureView, key: Variant, feeds: []w.TextureView) -> bool {
    run := &item.run
    if run.program==0 || int(run.program)>len(r.library.programs) { return false }
    pr := &r.library.programs[run.program-1]
    if run.program==r.specialised_index && len(r.specialised.programs)==1 { pr=&r.specialised.programs[0] }
    if pr.stage!=.Mesh { return false }
    state := &item.view.state
    desc := &state.pipeline if item.view.has_state else nil
    v := key
    v.state = g.mesh_state(item.flags,run.primitive,item.indexed && item.indices.z==2,desc)
    if !use_program(d,pr) { return false }
    pipe := variant(d,pr,v)
    if pipe==nil { return false }
    geometry := run.geometry if run.has_geometry else [4]u32{0,m.index_count,0,0}
    direct: w.Buffer
    info := r.zero_draw
    if b.indirect!=nil {
        info = b.indirect
    } else if geometry.w!=0 {
        data := [4]u32{geometry.w,0,0,0}
        direct = parameters(d,&data)
        if direct==nil { return false }
        info = direct
    }
    defer if direct!=nil { w.BufferRelease(direct) }
    x,y := run.inputs.x,run.inputs.y
    for id in run.inputs { if id not_in r.buffers && id not_in t.images { return false } }
    // Buffer and sampled-image bindings are independent. A local image wins.
    views := [2]w.TextureView{input(t,x),input(t,y)}
    for id,i in run.inputs {
        if i<len(feeds) && feeds[i]!=nil && (id==0 || id not_in t.images) { views[i] = feeds[i] }
    }
    args,ok := arguments(r,run)
    if !ok { return false }
    materials := g.builtins().materials
    bindings := [?]w.BindGroupEntry{
        parameter_binding(b),{buffer=info,size=16},
        {buffer=m.vertices,size=w.BufferGetSize(m.vertices)},
        instance_binding(b),
        {textureView=view},{textureView=views.x},{textureView=views.y},
        {sampler=sample(r,d,materials[item.flags&3])},
        words(r,x),words(r,y),args,
        {textureView=depth_input(t,r,x)},{textureView=depth_input(t,r,y)},
        {sampler=sample(r,d,materials[item.flags&2])},
        {sampler=sample(r,d,run.samplers.x)},{sampler=sample(r,d,run.samplers.y)},
    }
    for &entry,i in bindings { entry.binding = u32(i) }
    group := cached_group(&b.cached,d,pipe,bindings[:])
    if group == nil { return false }
    scene_group: w.BindGroup
    if pr.uses_scene {
        sl := item.scene_lighting
        vol := r.dummy_3d.view
        if sl[2] != 0 {
            if img, found := t.images[sl[2]]; found && img.view != nil { vol = img.view }
        }
        refl := r.dummy_2d_array.view
        if sl[3] != 0 {
            if img, found := t.images[sl[3]]; found && img.view != nil { refl = img.view }
        }
        scene_entries := [6]w.BindGroupEntry{
            words(r, sl[0]),
            {textureView=depth_input(t, r, sl[1])},
            {sampler=sample(r, d, 768 | 8 | 6)},
            {textureView=vol},
            {textureView=refl},
            {sampler=sample(r, d, 7)},
        }
        for &entry,i in scene_entries { entry.binding = u32(i) }
        layout := device_scene_layout(d)
        if layout == nil { return false }
        scene_group = cached_layout_group(&r.scene_group, d, layout, scene_entries[:], index=1)
        if scene_group == nil { return false }
    }
    w.RenderPassEncoderSetPipeline(pass,pipe)
    if scene_group != nil { w.RenderPassEncoderSetBindGroup(pass,1,scene_group) }
    if desc!=nil {
        if desc.format==2 { w.RenderPassEncoderSetStencilReference(pass,u32(state.reference)) }
        if desc.blend_constant {
            c := state.constant
            w.RenderPassEncoderSetBlendConstant(pass,&w.Color{f64(c.x),f64(c.y),f64(c.z),f64(c.w)})
        }
    }
    plain := run.primitive&8!=0
    if !plain {
        if item.indexed {
            idx := item.indices
            format := w.IndexFormat.Uint16 if idx.z==2 else w.IndexFormat.Uint32
            w.RenderPassEncoderSetIndexBuffer(pass,m.indices,format,u64(idx.x),u64(idx.y))
        } else {
            w.RenderPassEncoderSetIndexBuffer(pass,m.indices,.Uint32,0,w.BufferGetSize(m.indices))
        }
    }
    for ordinal in 0..<g.draw_count(run) {
        if !begin_draw(&r.queries,pass) { return false }
        defer end_draw(&r.queries,pass)
        slot := b.command_offset+ordinal*256
        w.RenderPassEncoderSetBindGroup(pass,0,group,{slot})
        if b.indirect!=nil {
            if plain { w.RenderPassEncoderDrawIndirect(pass,b.indirect,u64(slot)+16) }
            else { w.RenderPassEncoderDrawIndexedIndirect(pass,b.indirect,u64(slot)+16) }
        } else if plain {
            w.RenderPassEncoderDraw(pass,geometry.y,item.instance_count,geometry.x,0)
        } else {
            w.RenderPassEncoderDrawIndexed(pass,geometry.y,item.instance_count,geometry.x,i32(geometry.z),0)
        }
    }
    return true
}

@(private)
attachment :: proc(d: ^Device, img: ^Image, size: [2]u32, format: w.TextureFormat, samples: u32) -> bool {
    if img.size==size && img.format==format && w.TextureGetSampleCount(img.texture)==samples { return true }
    usage := w.TextureUsageFlags{.RenderAttachment}
    if format==.Depth32Float || (format==.RGBA16Float && samples>1) { usage += {.TextureBinding} }
    next := image(d,size,format,usage,samples)
    if next.view==nil { return false }
    release(img)
    img^ = next
    return true
}
