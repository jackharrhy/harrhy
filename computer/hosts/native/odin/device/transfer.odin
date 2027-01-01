package device

import "base:runtime"
import "base:intrinsics"
import w "vendor:wgpu"
import g "../graphics"

// The pending ticket belongs to the encoder. After submission it can move
// to a completion queue independently of the pane or resource namespace.
Download :: struct {
    query: Query_Read,
    staging: w.Buffer,
    tag, row, pitch, rows: u32,
    reply: Reply,
    armed, poster, bgra: bool,
    mapped: []byte,
}

@(private)
fence_done :: proc "c"(status: w.QueueWorkDoneStatus, message: string, user,unused: rawptr) {
    context = runtime.default_context()
    complete((^Reply)(user),nil,.NoError if status==.Success else .Internal,message)
}

start_download :: proc(d: ^Device, r: ^Resources) -> ^Download {
    submitted_queries(d,r)
    t := r.pending
    if t==nil { return nil }
    r.pending = nil
    if !t.armed { arm(d,t) }
    return t
}

@(private)
arm :: proc(d: ^Device, t: ^Download) {
    t.armed = true
    if t.staging==nil {
        _ = w.QueueOnSubmittedWorkDone(d.queue,{mode=.AllowSpontaneos,callback=fence_done,userdata1=&t.reply})
    } else {
        _ = w.BufferMapAsync(t.staging,{.Read},0,uint(t.pitch)*uint(t.rows),
                             {mode=.AllowSpontaneos,callback=mapped,userdata1=&t.reply})
    }
}

poll :: proc(d: ^Device, block: bool) {
    when !STANDARD_WEBGPU {
        _ = w.DevicePoll(d.handle,b32(block))
    } else {
        if !block { w.InstanceProcessEvents(d.instance); return }
        reply: Reply
        _ = w.QueueOnSubmittedWorkDone(d.queue,{mode=.AllowProcessEvents,callback=fence_done,userdata1=&reply})
        wait(d,&reply)
        if reply.error!=.NoError { record_fault(d.fault,string(reply.text[:reply.count])) }
    }
}

download_ready :: proc(d: ^Device, t: ^Download, block := false) -> bool {
    if t==nil || !t.armed { return false }
    if !block { poll(d,false) }
    return completed(d,t,block)
}

// A presenter polls the device once for all pending requests.
completed :: proc(d: ^Device, t: ^Download, block: bool) -> bool {
    if block { wait(d,&t.reply) }
    return intrinsics.atomic_load(&t.reply.ready)
}

download_bytes :: proc(t: ^Download, data: []byte) -> bool {
    if t==nil || !intrinsics.atomic_load(&t.reply.ready) || t.reply.error!=.NoError ||
       u64(len(data))!=u64(t.row)*u64(t.rows) { return false }
    if t.staging==nil { return true }
    if t.mapped==nil { t.mapped=w.BufferGetConstMappedRange(t.staging,0,uint(t.pitch)*uint(t.rows)) }
    src := t.mapped
    if raw_data(src)==nil { return false }
    if t.query.active { return query_bytes(t.query,src,data) }
    for y in 0..<int(t.rows) {
        copy(data[y*int(t.row):][:t.row],src[y*int(t.pitch):][:t.row])
    }
    if t.bgra {
        for i:=0; i<len(data); i+=4 { data[i],data[i+2]=data[i+2],data[i] }
    }
    return true
}

release_download :: proc(d: ^Device, t: ^Download) {
    if t==nil { return }
    if t.query.late!=nil { w.CommandBufferRelease(t.query.late) }
    if t.armed { wait(d,&t.reply) }
    if t.staging!=nil {
        if t.armed && t.reply.error==.NoError { w.BufferUnmap(t.staging) }
        w.BufferRelease(t.staging)
    }
    free(t)
}

// Tools can inspect a buffer at the same queue boundary as a guest request.
inspect_buffer :: proc(r: ^Resources, d: ^Device, enc: w.CommandEncoder, src: w.Buffer) -> bool {
    if src==nil || r.pending!=nil { return false }
    n := w.BufferGetSize(src)
    if n>u64(max(u32)) { return false }
    t,err := new(Download)
    if err!=nil { return false }
    t.staging = buffer(d,n,{.CopyDst,.MapRead})
    if t.staging==nil { free(t); return false }
    t.row,t.pitch,t.rows = u32(n),u32(n),1
    w.CommandEncoderCopyBufferToBuffer(enc,src,0,t.staging,0,n)
    r.pending = t
    return true
}

@(private)
transfer :: proc(r: ^Resources, d: ^Device, p: ^Programs, enc: w.CommandEncoder, t: ^Textures,
                 a: ^g.Attachment, tag: u32) -> bool {
    c := &a.transfer
    src,dst := r.buffers[c.src],r.buffers[a.id]
    plan,ok := g.copy_plan(c,src!=nil,dst!=nil,a.id==0)
    if !ok { return false }
    extent := w.Extent3D{a.size.x,a.size.y,c.depth}
    from := w.TexelCopyTextureInfo{
        texture=t.images[c.src].texture,aspect=.All,mipLevel=c.levels.x,
        origin={c.from&65535,c.from>>16,c.z.x},
    }
    to := w.TexelCopyTextureInfo{
        texture=t.images[a.id].texture,aspect=.All,mipLevel=c.levels.y,
        origin={c.to&65535,c.to>>16,c.z.y},
    }
    if src==nil && c.src!=0 && from.texture==nil { return false }
    if dst==nil && a.id!=0 && to.texture==nil { return false }
    if a.id==0 {
        if r.pending!=nil { return false }
        ticket,err := new(Download)
        if err!=nil { return false }
        ticket.tag = tag
        if c.src!=0 {
            ticket.staging = buffer(d,plan.bytes,{.CopyDst,.MapRead})
            if ticket.staging==nil { free(ticket); return false }
            ticket.row,ticket.pitch,ticket.rows = c.row_bytes,plan.pitch,plan.rows
            if src!=nil {
                w.CommandEncoderCopyBufferToBuffer(enc,src,u64(c.from),ticket.staging,0,u64(c.row_bytes))
            } else {
                out := w.TexelCopyBufferInfo{buffer=ticket.staging,layout={bytesPerRow=c.pitch,rowsPerImage=c.rows}}
                w.CommandEncoderCopyTextureToBuffer(enc,&from,&out,&extent)
            }
        }
        r.pending = ticket
        return true
    }
    if plan.stage {
        slot := dispatch_slot(r,d,&plan.params)
        if slot == nil { return false }
        packed := scratch_buffer(slot,d,plan.bytes,{.Storage,.CopyDst,.CopySrc})
        if packed==nil { return false }
        at := w.TexelCopyBufferInfo{buffer=packed,layout={bytesPerRow=plan.pitch,rowsPerImage=c.block_rows}}
        args := slot.params
        if dst!=nil { w.CommandEncoderCopyTextureToBuffer(enc,&from,&at,&extent) }
        input_bytes := src if src!=nil else packed
        output_bytes := dst if dst!=nil else packed
        if !require(d,p,.Rows) { return false }
        if !compute_pass(d,enc,p.copy_rows,{
            {buffer=args,size=size_of(plan.params)},
            {buffer=input_bytes,size=w.BufferGetSize(input_bytes)},
            {buffer=output_bytes,size=w.BufferGetSize(output_bytes)},
        },plan.groups,base=4,slot=&slot.bindings) { return false }
        if src!=nil { w.CommandEncoderCopyBufferToTexture(enc,&at,&to,&extent) }
        return true
    }
    linear := w.TexelCopyBufferInfo{layout={bytesPerRow=c.pitch,rowsPerImage=c.rows}}
    switch {
    case src!=nil && dst!=nil:
        w.CommandEncoderCopyBufferToBuffer(enc,src,u64(c.from),dst,u64(c.to),u64(a.size.x)*4)
    case src!=nil:
        linear.buffer,linear.layout.offset = src,u64(c.from)
        w.CommandEncoderCopyBufferToTexture(enc,&linear,&to,&extent)
    case dst!=nil:
        linear.buffer,linear.layout.offset = dst,u64(c.to)
        w.CommandEncoderCopyTextureToBuffer(enc,&from,&linear,&extent)
    case:
        extent.depthOrArrayLayers = 1
        for z in 0..<c.depth {
            from.origin.z,to.origin.z = c.z.x+z,c.z.y+z
            w.CommandEncoderCopyTextureToTexture(enc,&from,&to,&extent)
        }
    }
    return true
}

snapshot :: proc(d: ^Device, enc: w.CommandEncoder, img: Image) -> ^Download {
    if (img.format!=.BGRA8Unorm && img.format!=.RGBA8Unorm) || img.texture==nil { return nil }
    row := img.size.x*4
    pitch := (row+255)&~u32(255)
    staging := buffer(d,u64(pitch)*u64(img.size.y),{.MapRead,.CopyDst})
    if staging==nil { return nil }
    w.CommandEncoderCopyTextureToBuffer(enc,&w.TexelCopyTextureInfo{texture=img.texture,aspect=.All},
        &w.TexelCopyBufferInfo{buffer=staging,layout={bytesPerRow=pitch,rowsPerImage=img.size.y}},
        &w.Extent3D{img.size.x,img.size.y,1})
    t := new(Download)
    t^ = {poster=true,bgra=img.format==.BGRA8Unorm,row=row,pitch=pitch,rows=img.size.y,staging=staging}
    return t
}
