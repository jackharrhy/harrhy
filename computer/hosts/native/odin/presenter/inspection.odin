// Integration tests only inspect committed driver state, never guest RAM.
// All borrows are synchronous. No driver handle crosses the ABI.
package presenter

import "base:runtime"
import d "../device"
import g "../graphics"
import w "vendor:wgpu"

@(export)
fb_gpu_counts :: proc "c"(h: ^Host, i: u32, stats: ^[6]u64) {
    context=runtime.default_context()
    t:=&h.desktop
    index:=len(t.panes)-1 if i==ROOT else int(i)
    if index<0 || index>=len(t.panes) { return }
    pane:=&t.panes[index]
    stats^={u64(len(pane.bank.buffers)),0,u64(len(pane.textures.images)),u64(t.children[index]!=nil),
            u64(pane.target.view!=nil),0}
    for f in pane.bank.library.fragments { if f!=nil { stats[5]+=1 } }
    for _,b in pane.bank.buffers { stats[1]+=w.BufferGetSize(b) }
}

// Synthetic camera and material controls use a private copy of the submission
// header. The lease and all its referenced arrays remain immutable.
@(export)
fb_gpu_fixture :: proc "c"(h: ^Host, f: ^Frame, camera: ^[9]f32, work, projection: ^[80]byte,
                           input, image: u32, op: ^g.Composite, message: []byte) -> bool {
    context=runtime.default_context()
    slot:=&f.slots[len(f.slots)-1]
    s:=slot.recording^
    defer slot.recording=nil
    slot.recording=&s
    s.has_camera,s.has_work,s.has_projection=camera!=nil,work!=nil,projection!=nil
    if camera!=nil { s.camera=camera^ }
    if work!=nil { s.work=work^ }
    if projection!=nil { s.projection=projection^ }
    s.input=input
    row:=g.Rgba_Write{image,slot.raster,slot.rgba}
    if image!=0 {
        s.rgba_uploads={row}
        slot.rgba=nil
    }
    local:g.Composite
    if op!=nil {
        local=op^
        local.epoch=1
        s={}
        if image!=0 { s.rgba_uploads={row} }
        s.scene={dirty=true,ops={{.Surface,0}},composites={local}}

    }
    s.world=true
    return fb_gpu_present(h,f,message)
}

@(export)
fb_gpu_eye :: proc "c"(h: ^Host, root: ^[80]byte, value: f64, twice: bool, dst: []byte) -> bool {
    context=runtime.default_context()
    gpu:=&h.screen.gpu
    if len(h.desktop.panes)==0 { size_tree(&h.desktop,0) }
    pane:=&h.desktop.panes[len(h.desktop.keys)]
    e:=&pane.geometry.eye
    size:=[2]u32{64,64}
    if !ensure(gpu,&e.scene,size,.RGBA16Float) || !ensure(gpu,&h.output,size,.BGRA8Unorm) ||
       !ensure(gpu,&pane.target,{1,1},.BGRA8Unorm) { return false }
    enc:=w.DeviceCreateCommandEncoder(gpu.handle)
    if enc==nil { return false }
    defer w.CommandEncoderRelease(enc)
    color:=w.RenderPassColorAttachment{view=e.scene.view,depthSlice=w.DEPTH_SLICE_UNDEFINED,
        loadOp=.Clear,storeOp=.Store,clearValue={value,value,value,1}}
    pass:=w.CommandEncoderBeginRenderPass(enc,&w.RenderPassDescriptor{colorAttachmentCount=1,colorAttachments=&color})
    if pass==nil { return false }
    w.RenderPassEncoderEnd(pass)
    w.RenderPassEncoderRelease(pass)
    for _ in 0..<(2 if twice else 1) {
        plan:=g.optics(size,root,&e.previous)
        if !d.resolve_eye(e,&pane.bank,gpu,&h.programs,enc,plan,root,h.output.view,pane.target.view,nil) { return false }
    }
    if !d.inspect_buffer(&pane.bank,gpu,enc,e.state) || !d.submit(gpu,enc) { return false }
    t:=d.start_download(gpu,&pane.bank)
    defer d.release_download(gpu,t)
    return d.download_ready(gpu,t,true) && d.download_bytes(t,dst)
}

@(export)
fb_gpu_probe :: proc "c"(h: ^Host, slot: ^Input, dpr: u32, message: []byte) -> bool {
    context=runtime.default_context()
    gpu:=&h.screen.gpu
    if len(h.desktop.panes)==0 { size_tree(&h.desktop,0) }
    pane:=&h.desktop.panes[0]
    if slot.present {
        enc:=w.DeviceCreateCommandEncoder(gpu.handle)
        if enc==nil { return false }
        defer w.CommandEncoderRelease(enc)
        if !update(h,pane,enc,slot,dpr,0xff000000,{}) {
            copy(message,h.error[:h.used])
            return false
        }
        if !d.submit(gpu,enc) { return false }
        slot.download=enqueue(h,d.start_download(gpu,&pane.bank))
    }
    slot.actual=pane.target.size
    return pane.target.view!=nil
}

@(export)
fb_gpu_probe_pixels :: proc "c"(h: ^Host, dst: []byte) -> bool {
    context=runtime.default_context()
    return d.read_pixels(&h.screen.gpu,h.desktop.panes[0].target,dst)
}
