package device

import "core:c/libc"

import g "../graphics"
import cache "../residency"
import w "vendor:wgpu"

when ODIN_OS == .Windows {
    // Embedded Odin objects do not run the CRT stream initializers.
    foreign import ucrt "system:ucrt.lib"
    foreign ucrt {
        __acrt_iob_func :: proc "c"(index: u32) -> ^libc.FILE ---
    }
}

// All atlas rows, lease surfaces and rendered textures share one namespace.
// Only textures with complete CPU backing participate in eviction.
Textures :: struct {
    warned_edge: bool,
    images: map[u32]Image,
    palettes: map[u32]Palette,
    pages: cache.Cache,
}

close_textures :: proc(t: ^Textures) {
    for _,&img in t.images { release(&img) }
    for _,&pal in t.palettes { retire(&pal) }
    delete(t.palettes)
    delete(t.images)
    cache.destroy(&t.pages)
    t^ = {}
}

@(private)
remove :: proc(t: ^Textures, id: u32) {
    if img := &t.images[id]; img != nil {
        release(img)
        delete_key(&t.images,id)
    }
}

@(private)
replace :: proc(t: ^Textures, d: ^Device, id: u32, size: [2]u32, format: w.TextureFormat, levels: u32 = 1, layers: u32 = 0) -> bool {
    if format==.Undefined { return false }
    usage := w.TextureUsageFlags{.TextureBinding,.CopyDst,.CopySrc}
    if format < .BC1RGBAUnorm { usage += {.RenderAttachment} }
    if format==.RGBA8Unorm || format==.RGBA16Float || format==.RGBA32Float { usage += {.StorageBinding} }
    slice: g.Slice
    if layers != 0 { slice = {kind=1, layers=layers} }
    img := image(d,size,format,usage,levels=levels,slice=slice)
    if img.view == nil { return false }
    remove(t,id)
    t.images[id] = img
    return true
}

upload :: proc(d: ^Device, img: Image, origin, size: [2]u32, rgba: []byte) -> bool {
    if img.texture == nil || img.format != .RGBA8Unorm || min(size.x,size.y)==0 { return false }
    for n,i in size {
        if origin[i] >= img.size[i] || n > img.size[i]-origin[i] { return false }
    }
    if size.x > max(u32)/4 || u64(size.x)*u64(size.y)*4 != u64(len(rgba)) { return false }
    w.QueueWriteTexture(d.queue,
        &w.TexelCopyTextureInfo{texture=img.texture,origin={origin.x,origin.y,0},aspect=.All},
        raw_data(rgba),uint(len(rgba)),&w.TexelCopyBufferLayout{bytesPerRow=size.x*4,rowsPerImage=size.y},
        &w.Extent3D{size.x,size.y,1})
    return true
}

apply_surfaces :: proc(t: ^Textures, d: ^Device, s: ^g.Submission) -> bool {
    for c in s.surface_creates {
        if !t.warned_edge && max(c.size.x,c.size.y) > 8192 {
            t.warned_edge = true
            stream := libc.stderr
            when ODIN_OS == .Windows { stream = __acrt_iob_func(2) }
            if stream != nil {
                libc.fprintf(stream, "Computer: surface %ux%u exceeds WebGPU's guaranteed 8192-pixel edge. This device supports %u.\n", c.size.x,c.size.y,d.limits.maxTextureDimension2D)
            }
        }
        if !replace(t,d,c.handle,c.size,.RGBA8Unorm) { return false }
    }
    for &u in s.surface_uploads {
        if !upload(d,t.images[u.handle],u.origin,u.size,u.rgba) { return false }
    }
    return true
}

retire_surfaces :: proc(t: ^Textures, s: ^g.Submission) {
    for id in s.surface_destroys { remove(t,id) }
}

stage_textures :: proc(t: ^Textures, d: ^Device, p: ^Programs, enc: w.CommandEncoder, s: ^g.Submission) -> bool {
    
    if 0 not_in t.images {
        if !replace(t,d,0,{1,1},.RGBA8Unorm) || !upload(d,t.images[0],{},{1,1},{255,255,255,255}) { return false }
    }
    for &u in s.rgba_uploads {
        cache.forget(&t.pages,u.id)
        img := t.images[u.id]
        levels := u32(1)
        for id in s.mipmaps {
            if id!=u.id { continue }
            for n:=max(u.size.x,u.size.y); n>1; n>>=1 { levels+=1 }
            break
        }
        if img.size!=u.size || img.format!=.RGBA8Unorm || w.TextureGetMipLevelCount(img.texture)!=levels {
            if !replace(t,d,u.id,u.size,.RGBA8Unorm,levels) { return false }
        }
        if !upload(d,t.images[u.id],{},u.size,u.rgba) { return false }
        if levels>1 && !require(d,p,.Mip) { return false }
        if levels>1 && !generate_mips(d,enc,p.reduce,&t.images[u.id],levels) { return false }
    }
    for &u in s.indexed_uploads {
        cache.forget(&t.pages,u.id)
        img := t.images[u.id]
        if img.size != u.size || img.format != .BGRA8Unorm {
            if !replace(t,d,u.id,u.size,.BGRA8Unorm) { return false }
        }
        if u.id not_in t.palettes { t.palettes[u.id] = {} }
        if !expand(&t.palettes[u.id],d,p,enc,t.images[u.id].view,u.size,u.indices,u.palette) { return false }
    }
    for &u in s.uploads {
        img := t.images[u.id]
        same := img.size == u.size && img.format == .RGBA8Unorm
        switch cache.stage(&t.pages,u.id,u.size.x,u.size.y,u.first,d.limits.maxTextureDimension2D,u.data,same) {
        case .Invalid,.No_Memory: return false
        case .Keep:
        case .Remove: remove(t,u.id)
        case .Patch:
            if len(u.data) == 0 { continue }
            height := u32(len(u.data)/(4*int(u.size.x)))
            if !upload(d,img,{0,u.first},{u.size.x,height},u.data) { return false }
        }
    }
    for &req in s.images {
        cache.forget(&t.pages,req.id)
        if !replace(t,d,req.id,req.size,texture_format(req.format),req.levels,req.layers) { return false }
    }
    plan := cache.plan(&t.pages,s.needed)
    completed := 0
    defer cache.finish(&t.pages,completed)
    for id in plan.evict { remove(t,id) }
    for &u in plan.load {
        size := [2]u32{u.width,u.height}
        if !replace(t,d,u.id,size,.RGBA8Unorm) || !upload(d,t.images[u.id],{},size,u.pixels) { return false }
        completed += 1
    }
    return true
}

@(private)
level_view :: proc(img: Image, level: u32) -> w.TextureView {
    return w.TextureCreateView(img.texture,&w.TextureViewDescriptor{
        format=img.format,dimension=._2D,baseMipLevel=level,mipLevelCount=1,arrayLayerCount=1,aspect=.All,
    })
}

@(private)
generate_mips :: proc(d: ^Device, enc: w.CommandEncoder, pipe: w.ComputePipeline, img: ^Image, levels: u32) -> bool {
    if img.mip_groups == nil { img.mip_groups = make([]Bindings,levels-1) }
    // Each group retains the views for its two adjacent levels.
    if img.mip_groups[levels-2].kernel == pipe {
        for &slot,i in img.mip_groups {
            extent := [3]u32{(max(1,img.size.x>>u32(i+1))+7)/8,(max(1,img.size.y>>u32(i+1))+7)/8,1}
            if !encode_dispatch(enc,pipe,slot.group,extent) { return false }
        }
        return true
    }
    filter := sampler(d,7)
    if filter==nil { return false }
    defer w.SamplerRelease(filter)
    src := level_view(img^,0)
    if src==nil { return false }
    defer w.TextureViewRelease(src)
    for level in 1..<levels {
        dst := level_view(img^,level)
        if dst==nil { return false }
        extent := [3]u32{(max(1,img.size.x>>level)+7)/8,(max(1,img.size.y>>level)+7)/8,1}
        ok := compute_pass(d,enc,pipe,{{textureView=src},{sampler=filter},{textureView=dst}},extent,slot=&img.mip_groups[level-1])
        w.TextureViewRelease(src)
        src = dst
        if !ok { return false }
    }
    return true
}
