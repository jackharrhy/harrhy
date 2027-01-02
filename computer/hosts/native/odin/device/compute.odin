package device

import g "../graphics"
import cache "../residency"
import w "vendor:wgpu"

Resources :: struct {
    queries: Queries,
    dispatches: [dynamic]Dispatch_Slot,
    used: int,
    library, specialised: Library,
    specialised_index: u32,
    pending: ^Download,
    buffers: map[u32]w.Buffer,
    samplers: map[u16]w.Sampler,
    empty, zero, zero_draw: w.Buffer,
    depth, dummy_3d, dummy_2d_array: Image,
    scene_group: Bindings,
    prepare: w.ComputePipeline,
}

close_resources :: proc(r: ^Resources) {
    r.used = 0
    trim_dispatches(r)
    delete(r.dispatches)
    clear_queries(&r.queries)
    release_download(nil,r.pending)
    unload(&r.specialised)
    unload(&r.library)
    for _,b in r.buffers { w.BufferRelease(b) }
    delete(r.buffers)
    for _,s in r.samplers { w.SamplerRelease(s) }
    delete(r.samplers)
    for b in ([]w.Buffer{r.empty,r.zero,r.zero_draw}) { if b!=nil { w.BufferRelease(b) } }
    release_group(&r.scene_group)
    release(&r.depth)
    release(&r.dummy_3d)
    release(&r.dummy_2d_array)
    if r.prepare!=nil { w.ComputePipelineRelease(r.prepare) }
    r^ = {}
}

@(private)
defaults :: proc(r: ^Resources, d: ^Device) -> bool {
    if r.zero==nil { r.zero = buffer(d,4,{.Storage}) }
    if r.empty==nil { r.empty = buffer(d,48,{.Storage}) }
    if r.zero_draw==nil { r.zero_draw = buffer(d,16,{.Uniform}) }
    if r.depth.view==nil { r.depth = image(d,{1,1},.Depth32Float,{.TextureBinding}) }
    if r.dummy_3d.view==nil { r.dummy_3d = image(d,{1,1},.RGBA8Unorm,{.TextureBinding},slice={layers=1,kind=3}) }
    if r.dummy_2d_array.view==nil { r.dummy_2d_array = image(d,{1,1},.RGBA8Unorm,{.TextureBinding},slice={layers=1,kind=1}) }
    return r.zero!=nil && r.empty!=nil && r.zero_draw!=nil && r.depth.view!=nil && r.dummy_3d.view!=nil && r.dummy_2d_array.view!=nil
}

@(private)
stage_buffers :: proc(r: ^Resources, d: ^Device, writes: []g.Buffer_Write) -> bool {
    for &u in writes {
        b := r.buffers[u.id]
        if u.capacity==0 {
            if b!=nil { w.BufferRelease(b); delete_key(&r.buffers,u.id) }
            continue
        }
        if u.capacity%4!=0 || u.offset%4!=0 || len(u.data)%4!=0 || u.offset>u.capacity ||
           len(u.data)>int(u.capacity-u.offset) || u64(u.capacity)>d.limits.maxStorageBufferBindingSize { return false }
        if b==nil {
            b = buffer(d,u64(u.capacity),{.Storage,.CopyDst,.CopySrc,.Index})
            if b==nil { return false }
            r.buffers[u.id] = b
        }
        if w.BufferGetSize(b)!=u64(u.capacity) { return false }
        if len(u.data)>0 { w.QueueWriteBuffer(d.queue,b,u64(u.offset),raw_data(u.data),uint(len(u.data))) }
    }
    return true
}

@(private)
words :: proc(r: ^Resources, id: u32) -> w.BindGroupEntry {
    b := r.buffers[id] or_else r.zero
    return {buffer=b,size=w.BufferGetSize(b)}
}

@(private)
arguments :: proc(r: ^Resources, run: ^g.Run) -> (w.BindGroupEntry,bool) {
    if !run.has_arguments { return words(r,0),true }
    a := run.arguments
    b := r.buffers[a.x]
    if b==nil || a.z==0 || u64(a.y)+u64(a.z)>w.BufferGetSize(b) { return {},false }
    return {buffer=b,offset=u64(a.y),size=u64(a.z)},true
}

@(private)
input :: proc(t: ^Textures, id: u32) -> w.TextureView {
    if img,ok := t.images[id]; ok { return img.view }
    return t.images[0].view
}

@(private)
compute_pass :: proc(d: ^Device, enc: w.CommandEncoder, pipe: w.ComputePipeline,
                     bindings: []w.BindGroupEntry, groups: [3]u32, indirect: w.Buffer = nil, base: u32 = 0, queries: ^Queries = nil, slot: ^Bindings) -> bool {
    if pipe==nil { return false }
    for &b,i in bindings { b.binding = base+u32(i) }
    group := cached_group(slot,d,pipe,bindings)
    if group == nil { return false }
    return encode_dispatch(enc,pipe,group,groups,indirect,queries)
}

@(private)
encode_dispatch :: proc(enc: w.CommandEncoder, pipe: w.ComputePipeline, group: w.BindGroup,
                       groups: [3]u32, indirect: w.Buffer = nil, queries: ^Queries = nil) -> bool {
    pass := w.CommandEncoderBeginComputePass(enc,&w.ComputePassDescriptor{timestampWrites=timestamp(queries)})
    if pass==nil { return false }
    defer w.ComputePassEncoderRelease(pass)
    defer w.ComputePassEncoderEnd(pass)
    w.ComputePassEncoderSetPipeline(pass,pipe)
    w.ComputePassEncoderSetBindGroup(pass,0,group)
    if indirect!=nil {
        w.ComputePassEncoderDispatchWorkgroupsIndirect(pass,indirect,0)
    } else {
        w.ComputePassEncoderDispatchWorkgroups(pass,groups.x,groups.y,groups.z)
    }
    return true
}

@(private)
parameters :: proc(d: ^Device, data: ^$T) -> w.Buffer {
    b := buffer(d,size_of(T),{.Uniform,.CopyDst})
    if b!=nil { w.QueueWriteBuffer(d.queue,b,0,data,size_of(T)) }
    return b
}

@(private)
prepare_indirect :: proc(r: ^Resources, d: ^Device, enc: w.CommandEncoder, run: ^g.Run,
                         count, indices, vertices: u32) -> w.Buffer {
    if !require_prepare(r,d) { return nil }
    args,ok := arguments(r,run)
    if !ok || !run.has_arguments { return nil }
    prep := g.indirect(run,count,indices,vertices)
    slot := dispatch_slot(r,d,&prep.limits)
    if slot == nil { return nil }
    params := slot.params
    cmd := scratch_buffer(slot,d,prep.bytes,{.Storage,.Indirect,.Uniform})
    if cmd==nil { return nil }
    if !compute_pass(d,enc,r.prepare,{
        {buffer=params,size=size_of(prep.limits)},args,{buffer=cmd,size=prep.bytes},
    },{prep.groups,1,1},slot=&slot.bindings) { return nil }
    w.BufferAddRef(cmd)
    return cmd
}

@(private)
dispatch :: proc(r: ^Resources, d: ^Device, enc: w.CommandEncoder, t: ^Textures,
                 a: ^g.Attachment) -> bool {
    run := &a.run
    if run.program==0 || int(run.program)>len(r.library.programs) { return false }
    program := &r.library.programs[run.program-1]
    output: w.BindGroupEntry

    mode := g.Output_Format.RGBA8
    if a.plan.storage {
        if program.stage!=.Storage && program.stage!=.Grid || a.id not_in r.buffers { return false }
        output = words(r,a.id)
    } else {
        if program.stage!=.Image { return false }
        if a.id not_in t.images && !replace(t,d,a.id,a.size,.RGBA8Unorm) { return false }
        img := &t.images[a.id]
        if img.size!=a.size { return false }
        #partial switch img.format {
        case .RGBA8Unorm:
        case .RGBA16Float: mode = .RGBA16F
        case .RGBA32Float: mode = .RGBA32F
        case: return false
        }
        if img.storage_view == nil { img.storage_view = level_view(img^,0) }
        output.textureView = img.storage_view
        if output.textureView==nil { return false }
        cache.forget(&t.pages,a.id)
    }
    if !use_program(d,program,mode) { return false }
    args,ok := arguments(r,run)
    if !ok { return false }
    spec := g.dispatch(run,a.size)
    cmd: w.Buffer
    if run.indirect {
        cmd = prepare_indirect(r,d,enc,run,a.size.x,0,0)
        if cmd==nil { return false }
    }
    defer if cmd!=nil { w.BufferRelease(cmd) }
    slot := dispatch_slot(r,d,&spec.uniform)
    if slot == nil { return false }
    params := slot.params
    x,y := run.inputs.x,run.inputs.y
    for id in run.inputs { if id not_in r.buffers && id not_in t.images { return false } }
    return compute_pass(d,enc,program.kernels[mode],{
        {buffer=params,size=size_of(spec.uniform)},
        {textureView=input(t,x)},{textureView=input(t,y)},output,
        words(r,x),words(r,y),args,
        {textureView=depth_input(t,r,x)},{textureView=depth_input(t,r,y)},
        {sampler=sample(r,d,run.samplers.x)},{sampler=sample(r,d,run.samplers.y)},{sampler=sample(r,d,0)},
    },spec.groups,cmd,queries=&r.queries,slot=&slot.bindings)
}

@(private)
depth_input :: proc(t: ^Textures, r: ^Resources, id: u32) -> w.TextureView {
    v := t.images[id].depth
    return v if v!=nil else r.depth.view
}

// Each dispatch owns its uniform range until submission. Queue writes to
// one shared buffer would let the last dispatch replace earlier values.
@(private)
Dispatch_Slot :: struct {
    params, scratch: w.Buffer,
    usage: w.BufferUsageFlags,
    bindings: Bindings,
}

@(private)
dispatch_slot :: proc(r: ^Resources, d: ^Device, value: ^$T) -> ^Dispatch_Slot {
    if r.used == len(r.dispatches) && append(&r.dispatches,Dispatch_Slot{}) != 1 { return nil }
    s := &r.dispatches[r.used]
    r.used += 1
    if s.params != nil && w.BufferGetSize(s.params) != size_of(T) {
        w.BufferRelease(s.params)
        s.params = nil
    }
    if s.params == nil { s.params = buffer(d,size_of(T),{.Uniform,.CopyDst}) }
    if s.params == nil { return nil }
    w.QueueWriteBuffer(d.queue,s.params,0,value,size_of(T))
    return s
}

@(private)
trim_dispatches :: proc(r: ^Resources) {
    for len(r.dispatches) > r.used {
        s := pop(&r.dispatches)
        release_group(&s.bindings)
        if s.scratch != nil { w.BufferRelease(s.scratch) }
        if s.params != nil { w.BufferRelease(s.params) }
    }
}

@(private)
scratch_buffer :: proc(s: ^Dispatch_Slot,d: ^Device,n: u64,usage: w.BufferUsageFlags) -> w.Buffer {
    if s.scratch != nil && (s.usage != usage || w.BufferGetSize(s.scratch) != n) {
        w.BufferRelease(s.scratch)
        s.scratch = nil
    }
    if s.scratch == nil {
        s.scratch = buffer(d,n,usage)
        s.usage = usage
    }
    return s.scratch
}

@(private)
require_prepare :: proc(r:^Resources,d:^Device) -> bool {
    if r.prepare!=nil { return true }
    module := shader(d,g.INDIRECT)
    if module==nil { return false }
    defer w.ShaderModuleRelease(module)
    r.prepare = compute(d,module,"prepare")
    return r.prepare!=nil
}

// The same GPU cull list usually feeds a whole run of opaque pages. Pack
// one workgroup at a time, leaving arbitrary draw lists to the full checker.
@(private)
validate_counts :: proc(geo:^Geometry,r:^Resources,d:^Device,enc:w.CommandEncoder,
                        batches:[]Batch,draws:[]g.Mesh_Batch) -> bool {
    records: [64][64]u32
    for first:=0;first<len(draws); {
        n:=0
        args:w.Buffer
        for i:=first;i<len(draws) && n<len(records);i+=1 {
            item:=&draws[i]
            run:=&item.run
            if !run.active || !run.indirect || run.has_geometry || run.has_groups || run.primitive!=0 || item.indexed { break }
            src,ok:=arguments(r,run)
            if !ok || !run.has_arguments || src.size<4 || src.offset%4!=0 ||
               (n>0 && args!=src.buffer) || w.BufferGetSize(src.buffer)>d.limits.maxStorageBufferBindingSize { break }
            mesh,valid:=streams(geo,r,item)
            if !valid || mesh.index_count==0 { break }
            args=src.buffer
            records[n][0]=u32(src.offset/4)
            records[n][1]=item.instance_count
            records[n][2]=mesh.index_count
            n+=1
        }
        if n<2 { first+=1;continue }
        if !require_prepare(r,d) { return false }
        limits:=[8]u32{0,0,0,max(u32),0,u32(n),0,0}
        slot:=dispatch_slot(r,d,&limits)
        if slot==nil { return false }
        bytes:=u64(n)*256
        out:=scratch_buffer(slot,d,bytes,{.Storage,.Indirect,.Uniform,.CopyDst})
        if out==nil { return false }
        w.QueueWriteBuffer(d.queue,out,0,&records,uint(bytes))
        if !compute_pass(d,enc,r.prepare,{
            {buffer=slot.params,size=size_of(limits)},
            {buffer=args,size=w.BufferGetSize(args)},
            {buffer=out,size=bytes},
        },{1,1,1},slot=&slot.bindings) { return false }
        for &b,j in batches[first:first+n] {
            w.BufferAddRef(out)
            b.indirect=out
            b.command_offset=u32(j)*256
        }
        first+=n
    }
    return true
}
