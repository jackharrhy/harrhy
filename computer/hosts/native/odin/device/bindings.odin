package device

import "core:slice"
import "core:time"
import w "vendor:wgpu"

// Own the handles used as keys to prevent address reuse after asset replacement.
@(private)
Bindings :: struct {
    pipe: w.RenderPipeline,
    kernel: w.ComputePipeline,
    index: u32,
    entries: []w.BindGroupEntry,
    group: w.BindGroup,
    touched: time.Tick,
}

@(private)
release_group :: proc(c: ^Bindings) {
    if c.group == nil { return }
    w.BindGroupRelease(c.group)
    if c.pipe != nil { w.RenderPipelineRelease(c.pipe) }
    if c.kernel != nil { w.ComputePipelineRelease(c.kernel) }
    for e in c.entries {
        if e.buffer != nil { w.BufferRelease(e.buffer) }
        if e.textureView != nil { w.TextureViewRelease(e.textureView) }
        if e.sampler != nil { w.SamplerRelease(e.sampler) }
    }
    delete(c.entries)
    c^ = {}
}

@(private)
same_entries :: proc(a,b: []w.BindGroupEntry) -> bool {
    if len(a) != len(b) { return false }
    for e,i in a { if e != b[i] { return false } }
    return true
}

@(private)
cached_group :: proc(cache: ^Bindings, d: ^Device, pipeline: $P, bindings: []w.BindGroupEntry, index: u32 = 0) -> w.BindGroup {
    pipe: w.RenderPipeline
    kernel: w.ComputePipeline
    when P == w.ComputePipeline { kernel = pipeline } else { pipe = pipeline }
    if cache.pipe != pipe || cache.kernel != kernel || cache.index != index || !same_entries(cache.entries, bindings) {
        spall_scope("cached_group_miss")
        release_group(cache)
        group := bind(d,pipeline,index,bindings)
        if group == nil { return nil }
        cache^ = {pipe=pipe,kernel=kernel,index=index,entries=slice.clone(bindings),group=group}
        when P == w.ComputePipeline { w.ComputePipelineAddRef(kernel) } else { w.RenderPipelineAddRef(pipe) }
        for e in bindings {
            if e.buffer != nil { w.BufferAddRef(e.buffer) }
            if e.textureView != nil { w.TextureViewAddRef(e.textureView) }
            if e.sampler != nil { w.SamplerAddRef(e.sampler) }
        }
    }
    cache.touched=time.tick_now()
    return cache.group
}

@(private)
cached_layout_group :: proc(cache: ^Bindings, d: ^Device, layout: w.BindGroupLayout, bindings: []w.BindGroupEntry, index: u32 = 0) -> w.BindGroup {
    if cache.group == nil || cache.index != index || !same_entries(cache.entries, bindings) {
        spall_scope("cached_group_miss")
        release_group(cache)
        group := w.DeviceCreateBindGroup(d.handle, &w.BindGroupDescriptor{
            layout=layout, entryCount=uint(len(bindings)), entries=raw_data(bindings),
        })
        if group == nil { return nil }
        cache^ = {index=index, entries=slice.clone(bindings), group=group}
        for e in bindings {
            if e.buffer != nil { w.BufferAddRef(e.buffer) }
            if e.textureView != nil { w.TextureViewAddRef(e.textureView) }
            if e.sampler != nil { w.SamplerAddRef(e.sampler) }
        }
    }
    cache.touched = time.tick_now()
    return cache.group
}

// Bind groups hold their own references to the pipeline and its resources.
// Release only the derived cache. The next draw binds the current resources.
@(private)
expire :: proc(slot: ^Bindings, now: time.Tick) {
    if slot.group!=nil && time.tick_diff(slot.touched,now)>=time.Minute { release_group(slot) }
}

trim_canvas :: proc(canvas: ^Canvas, now: time.Tick) {
    for &u in canvas.surfaces { expire(&u.source,now) }
}

trim_bindings :: proc(pane: ^Pane, now: time.Tick) {
    trim_canvas(&pane.canvas,now)
    expire(&pane.bank.scene_group,now)
    for &s in pane.bank.dispatches { expire(&s.bindings,now) }
    for &b in pane.geometry.batches {
        expire(&b.cached,now)
        expire(&b.shadow,now)
    }
    for &slot in pane.triangles.groups { expire(&slot,now) }
    e:=&pane.geometry.eye
    expire(&e.reduced_group,now)
    expire(&e.resolved_group,now)
    expire(&e.nearest_group,now)
    expire(&e.color_resolve_group,now)
    expire(&e.meter_group,now)
    expire(&e.adapt_group,now)
    expire(&pane.palette.uniforms,now)
    expire(&pane.palette.source,now)
    for _,&pal in pane.textures.palettes {
        expire(&pal.uniforms,now)
        expire(&pal.source,now)
    }
    for _,&img in pane.textures.images {
        for &slot in img.mip_groups { expire(&slot,now) }
    }
}
