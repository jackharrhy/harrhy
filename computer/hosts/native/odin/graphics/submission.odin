package graphics

// A submission owns the data used after the validator resumes. The public
// slices are immutable. Publish them only after the last append can move them.
Image_Request :: struct { id: u32, size: [2]u32, format, levels, layers: u32 }
Buffer_Write :: struct { id, capacity, offset: u32, data: []byte }
Row_Write :: struct { id: u32, size: [2]u32, first: u32, data: []byte }
Surface_Create :: struct { handle: u32, size: [2]u32 }
Surface_Write :: struct { handle: u32, origin, size: [2]u32, rgba: []byte }
Rgba_Write :: struct { id: u32, size: [2]u32, rgba: []byte }
Indexed_Write :: struct { id: u32, size: [2]u32, indices, palette: []byte }
Mesh_Write :: struct {
    id, vertex_count, index_count: u32,
    // Zero replaces the entire mesh, otherwise the first vertex plus one.
    range: u32,
    vertices, indices: []byte,
}
Mesh_Batch :: struct {
    view: View,
    run: Run,
    indices: [3]u32,
    scene_lighting: [4]u32,
    mesh_id, tex_id, flags, layer_mask, instance_count: u32,
    instances: []byte,
    indexed: bool,
}
Triangle_Batch :: struct {
    view: View,
    textures: [2]u32,
    slice: Slice,
    first, end, state: u32,
    samplers: [2]u16,
    level, cutoff: u32,
    volume: bool,
}
Attachment :: struct {
    using pass: Pass,
    plan: Plan,
    meshes: []Mesh_Batch,
}
Group :: struct { colors: []Attachment, draws: []Triangle_Batch, depth: bool }

@(private)
group :: proc(colors: []Attachment, draws: []Triangle_Batch) -> Group {
    for &b in draws {
        if b.state&7 != 0 { return {colors,draws,true} }
    }
    return {colors,draws,false}
}
Query :: struct { passes, draws, buffer, offset: u32, active: bool }

// Events are consumed synchronously. Use staging-relative spans so no
// pointer into the validator's address space survives the call.
Effect_Kind :: enum u32 { Event, Audio, Clipboard, Route, Preset }
Effect :: struct {
    kind: Effect_Kind,
    id, resource: u32,
    size: [2]u32,
    data, extra: Span,
}
Submission :: struct {
    scene: Scene,
    tx_length: u32,
    images: []Image_Request,
    buffers: []Buffer_Write,
    uploads: []Row_Write,
    surface_creates: []Surface_Create,
    surface_uploads: []Surface_Write,
    surface_destroys: []u32,
    mesh_uploads: []Mesh_Write,
    rgba_uploads: []Rgba_Write,
    indexed_uploads: []Indexed_Write,
    passes: []Attachment,
    groups: []Group,
    draws: []Triangle_Batch,
    mesh_draws: []Mesh_Batch,
    vertices: []byte,
    needed, mipmaps: []u32,
    effects: []Effect,
    target_meshes: int,
    readback: Readback,
    query: Query,
    camera: [9]f32,
    work, projection: [80]byte,
    input, pressure_count, pressure_bytes: u32,
    fraction: f32,
    image_work, world: bool,
    idle, has_camera, has_work, has_projection, close, has_text, typing, has_relative, relative, focus, query_report: bool,
}

Recording :: struct {
    scene: Scene,
    images: [dynamic]Image_Request,
    buffers: [dynamic]Buffer_Write,
    uploads: [dynamic]Row_Write,
    surface_creates: [dynamic]Surface_Create,
    surface_uploads: [dynamic]Surface_Write,
    surface_destroys: [dynamic]u32,
    mesh_uploads: [dynamic]Mesh_Write,
    rgba_uploads: [dynamic]Rgba_Write,
    indexed_uploads: [dynamic]Indexed_Write,
    passes: [dynamic]Attachment,
    groups: [dynamic]Group,
    draws: [dynamic]Triangle_Batch,
    meshes, targets: [dynamic]Mesh_Batch,
    vertices: [dynamic]byte,
    needed, mipmaps: [dynamic]u32,
    effects: [dynamic]Effect,
    payloads: []byte,
}

release :: proc(r: ^Recording) {
    free_scene(&r.scene)
    delete(r.payloads)
    delete(r.surface_creates)
    delete(r.surface_uploads)
    delete(r.surface_destroys)
    delete(r.mesh_uploads)
    delete(r.rgba_uploads)
    delete(r.indexed_uploads)
    delete(r.images)
    delete(r.buffers)
    delete(r.uploads)
    delete(r.passes)
    delete(r.groups)
    delete(r.draws)
    delete(r.meshes)
    delete(r.targets)
    delete(r.vertices)
    delete(r.needed)
    delete(r.mipmaps)
    delete(r.effects)
    r^ = {}
}

@(private)
payload :: proc(src, tx: []byte) -> Span {
    if len(src) == 0 { return {} }
    return {u32(uintptr(raw_data(src))-uintptr(raw_data(tx))),u32(len(src))}
}

@(private)
NO_MEMORY :: "GPU submission allocation failed"

@(private)
record :: proc(r: ^Recording, s: ^Submission, o: ^Output, tx: []byte) -> string {
    for id in o.reads {
        if id != 0 && append(&r.needed,id) != 1 { return NO_MEMORY }
    }
    if o.mips && append(&r.mipmaps,o.id) != 1 { return NO_MEMORY }
    if o.readback.active {
        if s.readback.active { return "multiple downloads in one transaction" }
        s.readback = o.readback
        s.query_report = o.kind == .Query
    }
    id, res := o.id, o.resource
    switch o.kind {
    case .None:
    case .Pressure:
        s.pressure_count += 1
        s.pressure_bytes = res
    case .Close: s.close = true
    case .Text_Input: s.has_text,s.typing = true,res != 0
    case .Relative: s.has_relative,s.relative = true,res != 0
    case .Focus: s.focus,s.fraction = true,o.fraction
    case .Camera: s.has_camera,s.camera = true,o.camera
    case .Work:
        s.has_work,s.input,s.work = true,res,o.work
        s.has_projection,s.projection = o.has_projection,o.projection
    case .Query:
        s.query = {o.size.x,o.size.y,o.origin.x,o.origin.y,true}
    case .Image:
        if append(&r.images,Image_Request{id,o.size,res,o.origin.x,o.origin.y}) != 1 { return NO_MEMORY }
    case .Create:
        if append(&r.surface_creates,Surface_Create{id,o.size}) != 1 { return NO_MEMORY }
    case .Surface:
        if append(&r.surface_uploads,Surface_Write{id,o.origin,o.size,o.data}) != 1 { return NO_MEMORY }
    case .Destroy:
        if append(&r.surface_destroys,id) != 1 { return NO_MEMORY }
    case .Mesh:
        mesh := Mesh_Write{id,o.size.x,o.size.y,res+1 if o.patch else 0,o.data,o.extra}
        if append(&r.mesh_uploads,mesh) != 1 { return NO_MEMORY }
    case .Rgba:
        // Full images are staged before streamed rows. A release earlier
        // in this same transaction must not evict the replacement image.
        for i:=len(r.uploads)-1; i>=0; i-=1 {
            if r.uploads[i].id==id { ordered_remove(&r.uploads,i) }
        }
        if append(&r.rgba_uploads,Rgba_Write{id,o.size,o.data}) != 1 { return NO_MEMORY }
    case .Indexed:
        if append(&r.indexed_uploads,Indexed_Write{id,o.size,o.data,o.extra}) != 1 { return NO_MEMORY }
    case .Buffer:
        if append(&r.buffers,Buffer_Write{id,o.size.x,o.size.y,o.data}) != 1 { return NO_MEMORY }
    case .Rows:
        if append(&r.uploads,Row_Write{id,o.size,res,o.data}) != 1 { return NO_MEMORY }
    case .Pass:
        if append(&r.passes,Attachment{o.pass,o.plan,nil}) != 1 { return NO_MEMORY }
    case .Triangles:
        d := &o.draw
        if append(&r.vertices,..o.data) != len(o.data) { return NO_MEMORY }
        offscreen := len(r.passes) != 0 && r.passes[len(r.passes)-1].id != 0
        if append(&r.draws,triangle(d,{id,res},offscreen)) != 1 { return NO_MEMORY }
    case .Instances:
        d := &o.draw
        dest := &r.meshes
        if d.target {
            if len(r.passes) == 0 { return "missing target" }
            dest = &r.targets
        }
        batch := Mesh_Batch{d.view,d.run,d.indices,d.scene_lighting,id,res,d.flags,d.layers,d.count,o.data,d.indexed}
        if append(dest,batch) != 1 { return NO_MEMORY }
    case .Event,.Audio,.Clipboard,.Route,.Preset:
        kind: Effect_Kind
        #partial switch o.kind {
        case .Event: kind = .Event
        case .Audio: kind = .Audio
        case .Clipboard: kind = .Clipboard
        case .Route: kind = .Route
        case .Preset: kind = .Preset
        }
        effect := Effect{kind,id,res,o.size,payload(o.data,tx),payload(o.extra,tx)}
        if append(&r.effects,effect) != 1 { return NO_MEMORY }
    }
    return ""
}

// Resolve borrowed spans only after the complete transaction has passed.
// The sizing and copy passes enumerate the same fields. No pointers into
// validator memory, even empty slices, survive publication.
@(private)
pack :: proc(r: ^Recording) -> bool {
    for phase in 0..<2 {
        cursor := 0
        for &v in r.surface_uploads { capture(&v.rgba,r.payloads,&cursor) }
        for &v in r.mesh_uploads {
            capture(&v.vertices,r.payloads,&cursor)
            capture(&v.indices,r.payloads,&cursor)
        }
        for &v in r.rgba_uploads { capture(&v.rgba,r.payloads,&cursor) }
        for &v in r.indexed_uploads {
            capture(&v.indices,r.payloads,&cursor)
            capture(&v.palette,r.payloads,&cursor)
        }
        for &v in r.buffers { capture(&v.data,r.payloads,&cursor) }
        for &v in r.uploads { capture(&v.data,r.payloads,&cursor) }
        for &v in r.meshes { capture(&v.instances,r.payloads,&cursor) }
        for &v in r.targets { capture(&v.instances,r.payloads,&cursor) }
        if phase == 0 {
            if cursor == 0 { return true }
            if cursor > int(max(u32)) { return false }
            b, err := make([]byte,cursor)
            if err != nil { return false }
            r.payloads = b
        }
    }
    return true
}

@(private)
capture :: proc(src: ^[]byte, dst: []byte, cursor: ^int) {
    n := len(src^)
    if n == 0 { src^ = nil; return }
    if dst != nil {
        data := dst[cursor^:][:n]
        copy(data,src^)
        src^ = data
    }
    cursor^ += n
}

// The first triangles can precede every target command. They belong to
// the pane itself. Multiple colour targets share one draw list.
@(private)
group_passes :: proc(r: ^Recording, implicit: bool) -> string {
    if implicit {
        end := int(r.passes[0].first) if len(r.passes) > 0 else len(r.draws)
        if append(&r.groups,group(nil,r.draws[:end])) != 1 { return NO_MEMORY }
    }
    start := 0
    for &p,i in r.passes {
        if p.plan.attachments == 0 { continue }
        if i+1-start != int(p.plan.attachments) { return "invalid attachment group" }
        first := int(r.passes[start].first)
        end := int(r.passes[i+1].first) if i+1 < len(r.passes) else len(r.draws)
        if first > end || end > len(r.draws) { return "invalid triangle range" }
        if append(&r.groups,group(r.passes[start:i+1],r.draws[first:end])) != 1 { return NO_MEMORY }
        start = i+1
    }
    return ""
}

// A failed recording publishes nothing, including partially decoded effects.
// The caller owns the successful recording until its last consumer retires.
compile :: proc(r: ^Recording, index, tx: []byte, caps, prepared, count: u32, parent: bool, result: ^Submission, trace: ^Trace = nil, tick: u32 = 0) -> (error: string) {
    result^ = {}
    defer if error != "" { release(r) }
    if len(tx) > int(max(u32)) || len(index)%ROW_BYTES != 0 || len(index)/ROW_BYTES > int(count) { return "invalid transaction size" }
    f: Frame
    s: Submission
    for cursor := 0; cursor < len(index); cursor += ROW_BYTES {
        cmd := command(index[cursor:][:ROW_BYTES])
        if cmd.op == 0 { return "empty command in committed index" }
        if trace != nil { observe(trace,tick,&cmd) }
        op: Output
        if err := consume(&f,&cmd,tx,caps,&op); err != "" { return err }
        if err := record(r,&s,&op,tx); err != "" { return err }
    }
    if err := finish(&f,u32(len(tx)),prepared,count,parent); err != "" { return err }
    first := 0
    for &p in r.passes {
        n := int(p.target_count)
        if n > len(r.targets)-first { return "missing target draws" }
        if n != 0 { p.meshes = r.targets[first:first+n] }
        first += n
    }
    if first != len(r.targets) { return "unclaimed target draws" }
    if err := group_passes(r,f.implicit); err != "" { return err }
    if !pack(r) { return NO_MEMORY }
    s.surface_creates = r.surface_creates[:]
    s.surface_uploads,s.surface_destroys = r.surface_uploads[:],r.surface_destroys[:]
    s.mesh_uploads,s.rgba_uploads,s.indexed_uploads = r.mesh_uploads[:],r.rgba_uploads[:],r.indexed_uploads[:]
    s.images,s.buffers,s.uploads = r.images[:],r.buffers[:],r.uploads[:]
    s.passes,s.groups,s.draws = r.passes[:],r.groups[:],r.draws[:]
    s.mesh_draws,s.target_meshes = r.meshes[:],len(r.targets)
    s.vertices,s.needed,s.mipmaps = r.vertices[:],r.needed[:],r.mipmaps[:]
    s.image_work = len(s.images)+len(s.buffers)+len(s.passes)+len(s.draws)+len(s.uploads) != 0
    s.world = s.image_work || len(s.mesh_uploads)+len(s.mesh_draws) != 0 || s.has_camera
    s.effects,s.idle = r.effects[:],!f.active
    result^ = s
    return ""
}

// Resource writes and explicit render targets do not replace scanout.
transfer_only :: proc(s:^Submission) -> bool {
    if s==nil || s.has_camera || s.has_work || len(s.mesh_draws)>0 ||
       len(s.scene.ops)+len(s.scene.composites)>0 || s.scene.dirty { return false }
    for group in s.groups {
        if len(group.colors)==0 { return false }
        for a in group.colors {
            if a.id==0 && !a.transfer.active && !a.run.active { return false }
        }
    }
    return len(s.mesh_uploads)+len(s.passes)>0
}
