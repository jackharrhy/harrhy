package device

import w "vendor:wgpu"

Palette :: struct {
    indices: Image,
    colors, params: w.Buffer,
    initialized: bool,
    uniforms, source: Bindings,
}

retire :: proc(p: ^Palette) {
    release_group(&p.uniforms)
    release_group(&p.source)
    release(&p.indices)
    if p.colors != nil { w.BufferRelease(p.colors) }
    if p.params != nil { w.BufferRelease(p.params) }
    p^ = {}
}

// A palette remains attached to the producer across image resizes. Reject a
// malformed update before changing any device state or submitting any work.
expand :: proc(p: ^Palette, d: ^Device, programs: ^Programs, enc: w.CommandEncoder, dst: w.TextureView,
               size: [2]u32, indices: []byte, rgb: []byte = nil) -> bool {
    if u64(size.x)*u64(size.y) != u64(len(indices)) || min(size.x,size.y)==0 { return false }
    if len(rgb) != 768 && !(p.initialized && len(rgb)==0) { return false }
    if size != p.indices.size {
        next := image(d,size,.R8Uint,{.TextureBinding,.CopyDst})
        if next.view == nil { return false }
        release(&p.indices)
        p.indices = next
    }
    if p.params == nil { p.params = buffer(d,80,{.Uniform,.CopyDst}) }
    if p.colors == nil { p.colors = buffer(d,1024,{.Storage,.CopyDst}) }
    if p.params == nil || p.colors == nil { return false }
    if len(rgb)>0 {
        rgba: [256][4]u8
        for &entry,i in rgba { entry = {rgb[i*3],rgb[i*3+1],rgb[i*3+2],255} }
        w.QueueWriteBuffer(d.queue,p.colors,0,&rgba,1024)
        p.initialized = true
    }
    w.QueueWriteTexture(d.queue,&w.TexelCopyTextureInfo{texture=p.indices.texture,aspect=.All},
        raw_data(indices),uint(len(indices)),&w.TexelCopyBufferLayout{bytesPerRow=size.x,rowsPerImage=size.y},
        &w.Extent3D{size.x,size.y,1})
    v := size
    w.QueueWriteBuffer(d.queue,p.params,64,&v,8)
    if !require(d,programs,.Indexed) { return false }
    params := cached_group(&p.uniforms,d,programs.indexed,{{binding=0,buffer=p.params,size=80},{binding=4,buffer=p.colors,size=1024}})
    if params == nil { return false }
    source := cached_group(&p.source,d,programs.indexed,{{binding=0,textureView=p.indices.view}},1)
    if source == nil { return false }
    target := w.RenderPassColorAttachment{
        view=dst,depthSlice=w.DEPTH_SLICE_UNDEFINED,loadOp=.Clear,storeOp=.Store,clearValue={0,0,0,1},
    }
    pass := w.CommandEncoderBeginRenderPass(enc,&w.RenderPassDescriptor{colorAttachmentCount=1,colorAttachments=&target})
    if pass == nil { return false }
    defer w.RenderPassEncoderRelease(pass)
    w.RenderPassEncoderSetPipeline(pass,programs.indexed)
    w.RenderPassEncoderSetBindGroup(pass,0,params)
    w.RenderPassEncoderSetBindGroup(pass,1,source)
    w.RenderPassEncoderDraw(pass,3,1,0,0)
    w.RenderPassEncoderEnd(pass)
    return true
}
