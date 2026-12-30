package device

import g "../graphics"
import "core:mem"
import "core:strings"
import w "vendor:wgpu"

timestamp_period :: proc(d: ^Device) -> f32 {
    when !STANDARD_WEBGPU {
        return w.QueueGetTimestampPeriod(d.queue)
    } else {
        // Standard WebGPU query results are in nanoseconds.
        return 1
    }
}

// Nothing is allocated in the ordinary path. Visibility feedback stays on the
// device unless the frame also requests a tagged result or host profiling.
Counter :: struct {
    samples, missing: u64,
    total, peak: f64,
}

Profile :: struct {
    passes, draws: map[string]Counter,
    failures: u64,
}

close_profile :: proc(p: ^Profile) {
    for k in p.passes { delete(k) }
    for k in p.draws { delete(k) }
    delete(p.passes)
    delete(p.draws)
    p^ = {}
}

@(private)
record :: proc(table: ^map[string]Counter, label: string, sample: f64) {
    if label not_in table^ { table^[strings.clone(label)] = {} }
    v := &table^[label]
    v.samples+=1
    if sample==0 { v.missing+=1 }
    v.total+=sample
    v.peak=max(v.peak,sample)
}

@(private)
PAGE :: 4096

@(private)
Queries :: struct {
    timers: [dynamic]w.QuerySet,
    visibility: w.QuerySet,
    scratch, resolved: w.Buffer,
    first: u32,
    next_pass,next_draw,passes,draws: u32,
    pair: w.PassTimestampWrites,
    report: ^Download,
    profile: ^Profile,
    pass_names, draw_names: [dynamic]string,
}

@(private)
clear_queries :: proc(q: ^Queries) {
    if q.scratch!=nil { w.BufferRelease(q.scratch) }
    if q.resolved!=nil { w.BufferRelease(q.resolved) }
    if q.visibility!=nil { w.QuerySetRelease(q.visibility) }
    for set in q.timers { w.QuerySetRelease(set) }
    delete(q.timers)
    delete(q.pass_names)
    delete(q.draw_names)
    release_download(nil,q.report)
    q^ = {}
}

@(private)
add_meshes :: proc(q: ^Queries, r: ^Resources, draws: []g.Mesh_Batch, single, multi: string) {
    if len(draws)==0 { return }
    append(&q.pass_names,multi if draws[0].flags&64!=0 else single)
    for &b in draws {
        name := "mesh_fixed"
        if b.run.active && b.run.program>0 && int(b.run.program)<=len(r.library.programs) {
            name=r.library.programs[b.run.program-1].source.label
        }
        for _ in 0..<g.draw_count(&b.run) { append(&q.draw_names,name) }
    }
}

@(private)
begin_queries :: proc(r: ^Resources, d: ^Device, s: ^g.Submission, repaint: bool) -> bool {
    q := &r.queries
    if q.report!=nil { return false }
    if d.profile==nil && (!s.query.active || repaint) { return true }
    if !repaint { q.passes,q.draws=s.query.passes,s.query.draws }
    if d.profile!=nil {
        q.profile=d.profile
        if !repaint {
            for &group in s.groups {
                if len(group.colors)>0 {
                    a := &group.colors[len(group.colors)-1]
                    if a.transfer.active { continue }
                    if len(a.meshes)>0 { add_meshes(q,r,a.meshes,"target_1x","target_4x"); continue }
                    if a.run.active {
                        if a.run.program==0 || int(a.run.program)>len(r.library.programs) { return false }
                        append(&q.pass_names,r.library.programs[a.run.program-1].source.label)
                        continue
                    }
                }
                append(&q.pass_names,"clip")
                for _ in group.draws { append(&q.draw_names,"clip") }
            }
        }
        add_meshes(q,r,s.mesh_draws,"scene_1x","scene_4x")
        if q.passes!=0 && int(q.passes)!=len(q.pass_names) || q.draws!=0 && int(q.draws)!=len(q.draw_names) { return false }
        // Keep guest query counts and offsets intact. The host can time
        // the final passes when the cart hasn't requested a query layout.
        if s.has_work && !s.query.active {
            if len(s.mesh_draws)>0 && s.mesh_draws[0].flags&64!=0 { append(&q.pass_names,"resolve_color") }
            if s.work[3] == g.RESOLVE_DEPTH {
                if len(s.mesh_draws)>0 && s.mesh_draws[0].flags&64!=0 { append(&q.pass_names,"resolve_samples") }
                append(&q.pass_names,"reduce_depth")
            }
            append(&q.pass_names,"resolve")
        }
        q.passes,q.draws=u32(len(q.pass_names)),u32(len(q.draw_names))
    }
    if q.passes>65536 { return false }
    if q.draws>PAGE {
        if d.profile==nil || s.query.active { return false }
        clear(&q.draw_names)
        q.draws = 0
    }
    if q.draws>0 {
        q.visibility=w.DeviceCreateQuerySet(d.handle,&w.QuerySetDescriptor{type=.Occlusion,count=q.draws})
        if q.visibility==nil { return false }
        q.scratch=buffer(d,u64(q.draws)*8,{.QueryResolve,.CopySrc})
        q.resolved=buffer(d,u64(q.draws)*8,{.CopyDst,.CopySrc})
        if q.scratch==nil || q.resolved==nil { return false }
    }
    if q.passes>0 && w.DeviceHasFeature(d.handle,.TimestampQuery) {
        for base:=u32(0); base<q.passes*2; base+=PAGE {
            set:=w.DeviceCreateQuerySet(d.handle,&w.QuerySetDescriptor{type=.Timestamp,count=min(PAGE,q.passes*2-base)})
            if set==nil { return false }
            append(&q.timers,set)
        }
    }
    return true
}

@(private)
timestamp :: proc(q: ^Queries) -> ^w.PassTimestampWrites {
    if q==nil || len(q.timers)==0 || q.next_pass>=q.passes { return nil }
    i := q.next_pass*2
    q.next_pass+=1
    q.pair={querySet=q.timers[i/PAGE],beginningOfPassWriteIndex=i%PAGE,endOfPassWriteIndex=i%PAGE+1}
    return &q.pair
}

@(private)
measure :: proc(q: ^Queries, desc: ^w.RenderPassDescriptor) {
    desc.occlusionQuerySet=q.visibility
    desc.timestampWrites=timestamp(q)
}

@(private)
begin_draw :: proc(q: ^Queries, pass: w.RenderPassEncoder) -> bool {
    if q.visibility==nil { return true }
    if q.next_draw>=q.draws { return false }
    w.RenderPassEncoderBeginOcclusionQuery(pass,q.next_draw)
    q.next_draw+=1
    return true
}

@(private)
end_draw :: proc(q: ^Queries, pass: w.RenderPassEncoder) {
    if q.visibility!=nil { w.RenderPassEncoderEndOcclusionQuery(pass) }
}

@(private)
Query_Read :: struct {
    request: g.Query,
    period: f32,
    offset: u32,
    late: w.CommandBuffer,
    active: bool,
}

@(private)
resolve_queries :: proc(r: ^Resources, d: ^Device, enc: w.CommandEncoder, s: ^g.Submission, repaint: bool) -> bool {
    q := &r.queries
    if q.passes==0 && q.draws==0 { return true }
    if q.next_draw!=q.draws || len(q.timers)!=0 && q.next_pass!=q.passes { return false }
    at := (q.passes*16+255)&~u32(255)
    size := at+q.draws*8
    b := buffer(d,u64(size),{.QueryResolve,.CopySrc,.CopyDst})
    if b==nil { return false }
    defer w.BufferRelease(b)
    request := g.Query{} if repaint else s.query
    if q.visibility!=nil {
        w.CommandEncoderCopyBufferToBuffer(enc,q.resolved,0,b,u64(at),8*u64(q.draws))
        if request.buffer!=0 {
            dst := r.buffers[request.buffer]
            if dst==nil || u64(request.offset)+8*u64(request.draws)>w.BufferGetSize(dst) { return false }
            w.CommandEncoderCopyBufferToBuffer(enc,b,u64(at),dst,u64(request.offset),8*u64(request.draws))
        }
    }
    guest := s.query_report && !repaint
    if !guest && q.profile==nil { return true }
    t := new(Download)
    q.report=t
    t.tag,t.pitch,t.rows = s.readback.tag,size,1
    t.row = s.readback.bytes if guest else 0
    t.query={request=request,offset=at,active=true}
    t.staging=buffer(d,u64(size),{.MapRead,.CopyDst})
    if t.staging==nil { return false }
    // On Metal, a blit in the same submission can precede the last
    // end-of-fragment counter write. Only defer the timestamp resolve.
    read := enc
    if len(q.timers)>0 && d.info.backendType==.Metal {
        read=w.DeviceCreateCommandEncoder(d.handle)
        if read==nil { return false }
    }
    defer if read!=enc { w.CommandEncoderRelease(read) }
    for set,i in q.timers {
        base := u32(i)*PAGE
        w.CommandEncoderResolveQuerySet(read,set,0,min(PAGE,2*q.passes-base),b,8*u64(base))
        t.query.period=timestamp_period(d)
    }
    w.CommandEncoderCopyBufferToBuffer(read,b,0,t.staging,0,u64(size))
    if read!=enc {
        t.query.late=w.CommandEncoderFinish(read)
        if t.query.late==nil { return false }
    }
    return true
}

elapsed :: proc(start,end: u64, period: f32) -> u64 {
    return end-start if period>0 && start!=0 && end>start && end!=max(u64) else 0
}

@(private)
query_bytes :: proc(q: Query_Read, src,dst: []byte) -> bool {
    p,n := q.request.passes,q.request.draws
    if len(dst)!=16+8*int(p+n) || int(q.offset)+8*int(n)>len(src) || 16*p>q.offset { return false }
    header := [4]u32le{u32le(transmute(u32)q.period) if p!=0 else 0,u32le(p),u32le(n),0}
    head := transmute([16]byte)header
    copy(dst,head[:])
    data := mem.slice_ptr((^u64le)(raw_data(src)),len(src)/8)
    for i in 0..<p+n {
        v: u64le
        if i<p { v=u64le(elapsed(u64(data[i*2]),u64(data[i*2+1]),q.period)) }
        else { v=u64le(data[q.offset/8+i-p]!=0) }
        value := transmute([8]byte)v
        copy(dst[16+8*i:],value[:])
    }
    return true
}

@(private)
submitted_queries :: proc(d: ^Device, r: ^Resources) {
    q:=&r.queries
    t:=q.report
    if t==nil && q.passes==0 && q.draws==0 && q.profile==nil { return }
    defer clear_queries(q)
    if t==nil { return }
    if t.query.late!=nil {
        poll(d,true)
        w.QueueSubmit(d.queue,{t.query.late})
    }
    arm(d,t)
    if q.profile!=nil {
        if !download_ready(d,t,true) || t.reply.error!=.NoError {
            q.profile.failures+=1
        } else {
            t.mapped=w.BufferGetConstMappedRange(t.staging,0,uint(t.pitch))
            bytes:=t.mapped
            if bytes==nil { q.profile.failures+=1; return }
            data:=mem.slice_ptr((^u64le)(raw_data(bytes)),len(bytes)/8)
            for name,i in q.pass_names {
                ticks:=elapsed(u64(data[2*i]),u64(data[2*i+1]),t.query.period)
                record(&q.profile.passes,name,f64(ticks)*f64(t.query.period))
            }
            for name,i in q.draw_names { record(&q.profile.draws,name,1 if data[int(t.query.offset)/8+i]!=0 else 0) }
        }
    }
    q.report=nil
    if t.row!=0 { r.pending=t } else { release_download(d,t) }
}

// A Metal encoder may clear its entire visibility buffer at the next pass.
// Preserve the previous pass before reusing it, packed in command order.
@(private)
save_visibility :: proc(q: ^Queries, enc: w.CommandEncoder) {
    if q.next_draw==q.first { return }
    count:=q.next_draw-q.first
    w.CommandEncoderResolveQuerySet(enc,q.visibility,q.first,count,q.scratch,0)
    w.CommandEncoderCopyBufferToBuffer(enc,q.scratch,0,q.resolved,u64(q.first)*8,u64(count)*8)
    q.first=q.next_draw
}
