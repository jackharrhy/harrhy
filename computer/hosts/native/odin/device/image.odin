package device

import "base:runtime"
import g "../graphics"
import w "vendor:wgpu"

Image :: struct {
    texture: w.Texture,
    view, srgb, depth, samples, storage_view: w.TextureView,
    size: [2]u32,
    format: w.TextureFormat,
    // The texture view owns one mesh binding. Uploads preserve it, eviction drops it.
    mip_groups: []Bindings,
    albedo: w.BindGroup,
    albedo_pipeline: w.RenderPipeline,
}

image :: proc(d: ^Device, size: [2]u32, format: w.TextureFormat, usage: w.TextureUsageFlags, samples: u32 = 1, levels: u32 = 1, slice: g.Slice = {}) -> Image {
    volume := slice.kind==3
    edge := d.limits.maxTextureDimension3D if volume else d.limits.maxTextureDimension2D
    layers := max(1,slice.layers)
    if min(size.x,size.y)==0 || max(size.x,size.y)>edge || layers>(edge if volume else d.limits.maxTextureArrayLayers) { return {} }
    desc := w.TextureDescriptor{
        usage=usage, dimension=._3D if volume else ._2D, format=format,
        size={size.x,size.y,layers}, mipLevelCount=levels, sampleCount=samples,
    }
    // Linear filtering needs a sampling-only view that decodes texels
    // before interpolation. Retain the ordinary view for all other uses.
    srgb := w.TextureFormat.Undefined
    if slice.layers==0 && .TextureBinding in usage {
        if format == .RGBA8Unorm { srgb = .RGBA8UnormSrgb }
        if format == .BGRA8Unorm { srgb = .BGRA8UnormSrgb }
    }
    if srgb != .Undefined { desc.viewFormatCount,desc.viewFormats = 1,&srgb }
    texture := w.DeviceCreateTexture(d.handle,&desc)
    if texture == nil { return {} }
    view: w.TextureView
    if slice.layers!=0 {
        kind := w.TextureViewDimension._2DArray
        if slice.kind==2 { kind = .CubeArray if layers>6 else .Cube }
        if volume { kind = ._3D }
        view = w.TextureCreateView(texture,&w.TextureViewDescriptor{
            format=format,dimension=kind,mipLevelCount=levels,arrayLayerCount=1 if volume else layers,
            aspect=.All,usage={.TextureBinding},
        })
    } else { view = w.TextureCreateView(texture) }
    if view == nil {
        w.TextureRelease(texture)
        return {}
    }
    linear: w.TextureView
    if srgb != .Undefined {
        linear = w.TextureCreateView(texture,&w.TextureViewDescriptor{
            format=srgb,dimension=._2D,mipLevelCount=levels,arrayLayerCount=1,aspect=.All,usage={.TextureBinding},
        })
        if linear == nil {
            w.TextureViewRelease(view)
            w.TextureRelease(texture)
            return {}
        }
    }
    return {texture=texture,view=view,srgb=linear,size=size,format=format}
}

release :: proc(img: ^Image) {
    for &slot in img.mip_groups { release_group(&slot) }
    delete(img.mip_groups)
    if img.albedo != nil { w.BindGroupRelease(img.albedo) }
    if img.storage_view != nil { w.TextureViewRelease(img.storage_view) }
    if img.depth != nil { w.TextureViewRelease(img.depth) }
    if img.samples != nil { w.TextureViewRelease(img.samples) }
    if img.srgb != nil { w.TextureViewRelease(img.srgb) }
    if img.view != nil { w.TextureViewRelease(img.view) }
    if img.texture != nil { w.TextureRelease(img.texture) }
    img^ = {}
}

buffer :: proc(d: ^Device, size: u64, usage: w.BufferUsageFlags) -> w.Buffer {
    if size == 0 || size > d.limits.maxBufferSize { return nil }
    return w.DeviceCreateBuffer(d.handle,&w.BufferDescriptor{size=size,usage=usage})
}

bind :: proc(d: ^Device, pipe: $P, index: u32, entries: []w.BindGroupEntry) -> w.BindGroup {
    group: w.BindGroupLayout
    when P == w.ComputePipeline { group = w.ComputePipelineGetBindGroupLayout(pipe,index) }
    else { group = w.RenderPipelineGetBindGroupLayout(pipe,index) }
    if group == nil { return nil }
    defer w.BindGroupLayoutRelease(group)
    return w.DeviceCreateBindGroup(d.handle,&w.BindGroupDescriptor{
        layout=group, entryCount=uint(len(entries)), entries=raw_data(entries),
    })
}

submit :: proc(d: ^Device, enc: w.CommandEncoder) -> bool {
    commands := w.CommandEncoderFinish(enc)
    if commands == nil { return false }
    defer w.CommandBufferRelease(commands)
    w.QueueSubmit(d.queue,[]w.CommandBuffer{commands})
    return true
}

@(private)
mapped :: proc "c"(status: w.MapAsyncStatus, message: string, user,unused: rawptr) {
    context = runtime.default_context()
    complete((^Reply)(user),nil,.NoError if status == .Success else .Internal,message)
}

// Synchronous readback for verification. Respect row alignment even for a
// one-pixel display. The destination is always tightly packed.
read_pixels :: proc(d: ^Device, img: Image, dst: []byte) -> bool {
    if img.texture == nil || (img.format != .BGRA8Unorm && img.format != .RGBA8Unorm) { return false }
    row := u64(img.size.x)*4
    pitch := (row+255)&~u64(255)
    if pitch > u64(max(u32)) || row*u64(img.size.y) != u64(len(dst)) { return false }
    size := pitch*u64(img.size.y)
    output := buffer(d,size,{.CopyDst,.MapRead})
    if output == nil { return false }
    defer w.BufferRelease(output)
    enc := w.DeviceCreateCommandEncoder(d.handle)
    if enc == nil { return false }
    defer w.CommandEncoderRelease(enc)
    w.CommandEncoderCopyTextureToBuffer(enc,
        &w.TexelCopyTextureInfo{texture=img.texture,aspect=.All},
        &w.TexelCopyBufferInfo{buffer=output,layout={bytesPerRow=u32(pitch),rowsPerImage=img.size.y}},
        &w.Extent3D{img.size.x,img.size.y,1})
    if !submit(d,enc) { return false }
    reply: Reply
    _ = w.BufferMapAsync(output,{.Read},0,uint(size),{mode=.AllowSpontaneos,callback=mapped,userdata1=&reply})
    wait(d,&reply)
    if reply.error != .NoError { return false }
    defer w.BufferUnmap(output)
    pixels := w.BufferGetConstMappedRange(output,0,uint(size))
    if raw_data(pixels) == nil { return false }
    for y in 0..<u64(img.size.y) {
        copy(dst[y*row:][:row],pixels[y*pitch:][:row])
    }
    return true
}
