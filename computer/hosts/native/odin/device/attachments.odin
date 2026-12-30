package device

import g "../graphics"
import cache "../residency"
import w "vendor:wgpu"

// The table follows FE_FORMAT_* on the wire.
texture_format :: proc(layout: u32) -> w.TextureFormat {
    formats := [?]w.TextureFormat{
        .RGBA8Unorm,.RGBA16Float,.R8Unorm,.RG8Unorm,.R16Float,.RG16Float,.RGBA8UnormSrgb,.RGB10A2Unorm,.RGBA32Float,
        .BC1RGBAUnorm,.BC2RGBAUnorm,.BC3RGBAUnorm,.BC4RUnorm,.BC5RGUnorm,.BC6HRGBFloat,.BC6HRGBUfloat,.BC7RGBAUnorm,
        .BC1RGBAUnormSrgb,.BC2RGBAUnormSrgb,.BC3RGBAUnormSrgb,.BC7RGBAUnormSrgb,
        .ASTC4x4Unorm,.ASTC5x4Unorm,.ASTC5x5Unorm,.ASTC6x5Unorm,.ASTC6x6Unorm,.ASTC8x5Unorm,.ASTC8x6Unorm,
        .ASTC8x8Unorm,.ASTC10x5Unorm,.ASTC10x6Unorm,.ASTC10x8Unorm,.ASTC10x10Unorm,.ASTC12x10Unorm,.ASTC12x12Unorm,
    }
    id := layout&255
    return formats[id] if id<len(formats) else .Undefined
}

@(private)
depth_format :: proc(a: ^g.Attachment) -> w.TextureFormat {
    if a.plan.depth==1 { return .Depth32Float }
    if a.plan.depth==2 { return .Depth16Unorm }
    return .Undefined
}

@(private)
allocate_target :: proc(t: ^Textures, d: ^Device, a: ^g.Attachment) -> bool {
    if a.id==0 || a.plan.storage { return true }
    cache.forget(&t.pages,a.id)
    fmt := texture_format(a.layout)
    if a.store.active && a.store.id!=0 && a.store.id not_in t.images {
        if !replace(t,d,a.store.id,a.size,fmt) { return false }
    }
    if img,ok := t.images[a.id]; ok { return img.size==a.size && (a.run.active || img.format==(depth_format(a) if a.plan.depth_only else fmt)) }
    if !a.clears && !a.run.active { return false }
    depth := depth_format(a)
    if a.plan.depth_only { fmt = depth }
    if fmt==.Undefined { return false }
    usage := w.TextureUsageFlags{.TextureBinding,.RenderAttachment,.CopyDst,.CopySrc}
    samples := a.plan.samples
    if fmt==.RGBA8Unorm || fmt==.RGBA16Float || fmt==.RGBA32Float { usage += {.StorageBinding} }
    if a.store.active { usage = {.RenderAttachment} }
    img := image(d,a.size,fmt,usage,samples if a.store.active else 1,a.plan.levels,a.slice)
    if img.view==nil { return false }
    if a.plan.depth_only {
        img.depth = img.view
        img.view = t.images[0].view
        w.TextureViewAddRef(img.view)
    } else if depth!=.Undefined {
        z := image(d,a.size,depth,{.TextureBinding,.RenderAttachment})
        if z.view==nil { release(&img); return false }
        img.depth = z.view
        w.TextureRelease(z.texture)
    }
    if !a.store.active && samples>1 {
        ms := image(d,a.size,fmt,{.RenderAttachment},samples)
        if ms.view==nil { release(&img); return false }
        img.samples = ms.view
        w.TextureRelease(ms.texture)
    }
    t.images[a.id] = img
    return true
}

// One temporary view per attachment. Volume depth slices belong to the
// render pass, array layers and mip levels belong to the texture view.
@(private)
plane_view :: proc(img: Image, level, plane: u32, render: bool) -> w.TextureView {
    if img.texture==nil || level>=w.TextureGetMipLevelCount(img.texture) { return nil }
    volume := w.TextureGetDimension(img.texture)==._3D
    return w.TextureCreateView(img.texture,&w.TextureViewDescriptor{
        format=img.format,dimension=._3D if volume else ._2D,baseMipLevel=level,mipLevelCount=1,
        baseArrayLayer=0 if volume else plane,arrayLayerCount=1,aspect=.All,
        usage={.RenderAttachment} if render else {.TextureBinding},
    })
}

@(private)
Pass :: struct {
    views: [9]w.TextureView,
    colors: [8]w.RenderPassColorAttachment,
    depth: w.RenderPassDepthStencilAttachment,
    formats: Variant,
    size: [2]u32,
    samples: u32,
    desc: w.RenderPassDescriptor,
}

@(private)
configure :: proc(q: ^Pass, d: ^Device, t: ^Textures, scratch: ^Image, group: ^g.Group, dst: Image, meshes: []g.Mesh_Batch) -> bool {
    colors := group.colors
    fallback := [1]g.Attachment{{pass={clears=true,clear={0,0,0,1}},plan={samples=1}}}
    if len(colors)==0 { colors = fallback[:] }
    if len(colors)>len(q.colors) { d.failure="too many color attachments"; return false }
    a := &colors[0]
    q.size = dst.size if a.id==0 else a.plan.extent
    q.samples = max(1,a.plan.samples)
    retained := depth_format(a)
    z := retained
    state: ^g.State
    if len(meshes)>0 && meshes[0].view.has_state { state = &meshes[0].view.state }
    if z==.Undefined && (len(meshes)>0 || group.depth) {
        z = .Depth32Float
        if state!=nil && state.pipeline.format==1 { z = .Depth16Unorm }
        if state!=nil && state.pipeline.format==2 { z = .Depth24PlusStencil8 }
    }
    q.formats.depth = z
    if z!=.Undefined {
        q.depth = {depthLoadOp=.Clear,depthStoreOp=.Discard,depthClearValue=1}
        if retained!=.Undefined {
            img := t.images[a.id]
            q.depth.view = img.depth
            if a.slice.layers!=0 {
                q.views[8] = plane_view(img,0,a.slice.plane,true)
                q.depth.view = q.views[8]
            }
            if !a.clears { q.depth.depthLoadOp = .Load }
            q.depth.depthStoreOp = .Store
        } else {
            if !attachment(d,scratch,q.size,z,q.samples) { d.failure="depth allocation failed"; return false }
            q.depth.view = scratch.view
        }
        if q.depth.view==nil { d.failure="missing depth view"; return false }
        if state!=nil {
            q.depth.depthClearValue = state.clear_depth
            if z==.Depth24PlusStencil8 {
                q.depth.stencilLoadOp,q.depth.stencilStoreOp,q.depth.stencilClearValue = .Clear,.Discard,u32(state.clear_stencil)
            }
        }
        q.desc.depthStencilAttachment = &q.depth
    }
    if a.plan.depth_only { return z!=.Undefined }
    for &c,i in colors {
        img := dst if c.id==0 else t.images[c.id]
        q.formats.colors[i] = img.format
        color := &q.colors[i]
        color^ = {view=img.view,depthSlice=w.DEPTH_SLICE_UNDEFINED,loadOp=.Clear if c.clears else .Load,storeOp=.Store}
        for &v,j in color.clearValue { v = f64(c.clear[j]) }
        if c.store.active {
            if c.store.discard { color.storeOp = .Discard }
            if c.store.id!=0 {
                q.views[i] = plane_view(t.images[c.store.id],c.store.level,c.store.plane,true)
                color.resolveTarget = q.views[i]
                if color.resolveTarget==nil { d.failure="missing resolve target"; return false }
            }
        } else if img.samples!=nil {
            color.view,color.resolveTarget = img.samples,img.view
        } else if c.slice.layers!=0 || c.plan.levels>1 || c.plan.level!=0 {
            q.views[i] = plane_view(img,c.plan.level,c.slice.plane,true)
            color.view = q.views[i]
            if c.slice.kind==3 { color.depthSlice = c.slice.plane }
        }
        if color.view==nil { d.failure="missing output view" if c.id==0 && dst.view==nil else "missing image view" if img.view==nil else "missing slice view"; return false }
    }
    q.desc.colorAttachmentCount,q.desc.colorAttachments = uint(len(colors)),&q.colors[0]
    return true
}
