package device

import "core:mem"
import w "vendor:wgpu"
import q "../../../../shared/quality"
import g "../graphics"

Scene_Quality :: struct {
    enabled: bool,
    menu: q.Menu,
    panel: Image,
    overlay: ^Canvas,
    generation: u32,
    control: q.Resolution,
    image: Image,
    canvas: ^Canvas,
    frames, samples: u64,
    last_ms: f64,
    set: w.QuerySet,
    scratch: w.Buffer,
    read: ^Download,
    recorded, copying, unavailable: bool,
    sampled_size: [2]u32,
}

close_quality :: proc(d: ^Device) {
    v:=&d.quality
    release_download(d,v.read)
    if v.overlay!=nil { close_canvas(v.overlay); free(v.overlay) }
    release(&v.panel)
    if v.scratch!=nil { w.BufferRelease(v.scratch) }
    if v.set!=nil { w.QuerySetRelease(v.set) }
    if v.canvas!=nil { close_canvas(v.canvas); free(v.canvas) }
    release(&v.image)
    v^={}
}

quality_submitted :: proc(d: ^Device) {
    v:=&d.quality
    if v.copying { arm(d,v.read); v.copying=false }
}

// One asynchronous sample in flight. Resolve in a later command buffer so
// Metal has completed encoding both timestamp pairs. Never wait to render.
@(private)
sample_scene :: proc(d: ^Device, enc: w.CommandEncoder, size: [2]u32) -> w.QuerySet {
    v:=&d.quality
    if v.unavailable || v.copying { return nil }
    if v.read==nil {
        v.unavailable=true
        if !w.DeviceHasFeature(d.handle,.TimestampQuery) { return nil }
        v.set=w.DeviceCreateQuerySet(d.handle,&w.QuerySetDescriptor{type=.Timestamp,count=4})
        v.scratch=buffer(d,32,{.QueryResolve,.CopySrc})
        v.read=new(Download)
        v.read^={row=32,pitch=32,rows=1,staging=buffer(d,32,{.MapRead,.CopyDst})}
        if v.set==nil || v.scratch==nil || v.read.staging==nil { return nil }
        v.unavailable=false
    }
    t:=v.read
    if v.recorded {
        w.CommandEncoderResolveQuerySet(enc,v.set,0,4,v.scratch,0)
        w.CommandEncoderCopyBufferToBuffer(enc,v.scratch,0,t.staging,0,32)
        v.recorded,v.copying=false,true
        return nil
    }
    if t.armed {
        if !completed(d,t,false) { return nil }
        ticks:[4]u64
        if download_bytes(t,mem.slice_to_bytes(ticks[:])) && size==v.sampled_size && v.menu.mode==.Auto {
            period:=timestamp_period(d)
            ms:=f64(elapsed(ticks[0],ticks[3],period))*f64(period)/1e6
            if ms>0 {
                v.last_ms=ms
                v.samples+=1
                q.observe_scene(&v.control,ms)
            }
        }
        if t.reply.error==.NoError { w.BufferUnmap(t.staging) }
        t.reply={}
        t.armed=false
        t.mapped=nil
    }
    if v.menu.mode!=.Auto || v.frames%4!=1 { return nil }
    v.recorded=true
    v.sampled_size=size
    return v.set
}

scene_target :: proc(d: ^Device, enc: w.CommandEncoder, output: ^Image) -> (^Image,w.QuerySet) {
    v:=&d.quality
    v.frames+=1
    timing:w.QuerySet
    if d.profile==nil && (v.menu.mode==.Auto || v.recorded || v.read!=nil && v.read.armed) { timing=sample_scene(d,enc,output.size) }
    size:=q.scene_extent(&v.control,v.menu.mode,output.size)
    if size==output.size { release(&v.image); return output,timing }
    if !ensure(d,&v.image,size,.BGRA8Unorm) { return nil,nil }
    return &v.image,timing
}

// Use the existing linear compositor before the native-resolution HUD.
upscale_scene :: proc(d: ^Device, p: ^Programs, enc: w.CommandEncoder, dst: ^Image) -> bool {
    v:=&d.quality
    if v.canvas==nil { v.canvas=new(Canvas) }
    return fit_image(d,p,v.canvas,enc,dst,&v.image,100,true)
}

quality_overlay :: proc(d: ^Device, p: ^Programs, enc: w.CommandEncoder, dst: ^Image, dpr: u32) -> bool {
    v:=&d.quality
    if !v.enabled || !v.menu.visible { return true }
    if v.overlay==nil { v.overlay=new(Canvas) }
    if v.generation!=v.menu.revision {
        pixels:=new(q.Panel)
        defer free(pixels)
        q.paint(&v.menu,pixels)
        if !ensure(d,&v.panel,{q.WIDTH,q.HEIGHT},.RGBA8Unorm) ||
           !upload(d,v.panel,{},v.panel.size,mem.slice_to_bytes(pixels[:])) {return false}
        v.generation=v.menu.revision
    }
    logical:=(dst.size*100+dpr/2)/max(1,dpr)
    b:=q.bounds(logical)
    h:=q.height(&v.menu)
    op:=g.Composite{
        handle=1,epoch=1,src_w=q.WIDTH,src_h=h,dst_x=i32(b.x),dst_y=i32(b.y),
        dst_w=b.z,dst_h=max(1,h*b.z/q.WIDTH),clip_w=logical.x,clip_h=logical.y,filter=g.IMPORT,
    }
    scene:=g.Scene{dirty=true,ops={{.Surface,0}},composites={op}}
    if !update_canvas(v.overlay,d,p,&scene) {return false}
    source:=Source{key={1,1},view=v.panel.view,size=v.panel.size}
    _,ok:=paint_canvas(v.overlay,d,p,enc,dst^,logical,dpr,imports={source},clear=false)
    return ok
}
