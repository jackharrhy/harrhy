// Compile the shared host and the device into one object for desktop builds.
package presenter
import "core:time"
import "core:fmt"
FRAME_TRACE :: #config(COMPUTER_FRAME_PROFILE,false)

import _ ".."
import "base:runtime"
import "core:strings"
import "core:os"
import sc "../screen"
import d "../device"
import g "../graphics"
import "../platform"
import session "../../../../shared/session"
import w "vendor:wgpu"

Host :: struct {
    field_templates: [2]string,
    screen: sc.Screen,
    programs: d.Programs,
    acquired: sc.Frame,
    returns: Returns,
    redraw: session.Redraw,
    desktop: Tree,
    output: d.Image,
    error: [4096]byte,
    used: int,
    queue: d.Queue,
    capture_next: bool,
    last_trim: time.Tick,
    trimmed: bool,
}
Adapter :: struct {
    name, driver, backend, kind: string,
    vendor, id, features, texture_edge, storage_bytes: u32,
    device_profile: [16]u32,
}

open :: proc(h: ^Host, window: ^platform.Window, backend: w.BackendType) -> bool {
    if window!=nil { return sc.open(&h.screen,window,backend) }
    return d.open(&h.screen.gpu,backend=backend)
}

@(export)
fb_gpu_open :: proc "c"(window: ^platform.Window, out: ^Adapter, message: []byte, layout: ^[8]int) -> ^Host {
    context = runtime.default_context()
    if layout^!=([8]int{size_of(Adapter),align_of(Adapter),size_of(Input),align_of(Input),
                       size_of(Frame),align_of(Frame),size_of(d.Source_Code),align_of(d.Source_Code)}) {
        copy(message,"native presenter layout mismatch")
        return nil
    }
    h := create(window,message)
    if h!=nil { describe(h,out) }
    return h
}

// A player may hand its drained GPU to the next cart in this process.
create :: proc(window: ^platform.Window, message: []byte, idle: ^^Host = nil, shared: ^Host = nil) -> ^Host {
    if shared!=nil {
        if d.failed(&shared.screen.gpu,message) { return nil }
        h:=new(Host)
        h.screen.gpu=shared.screen.gpu
        h.screen.gpu.borrowed=true
        h.screen.gpu.quality={}
        h.screen.gpu.profile=nil
        if !sc.reattach(&h.screen,window) { sc.close(&h.screen); free(h); return nil }
        when FRAME_TRACE { fmt.println("gpu shared") }
        return h
    }
    if idle!=nil && idle^!=nil {
        previous:=idle^
        idle^=nil
        if !d.failed(&previous.screen.gpu) && sc.reattach(&previous.screen,window) {
            when FRAME_TRACE { fmt.println("gpu reused") }
            return previous
        }
        destroy(previous)
    }
    h := new(Host)
    backend := d.DEFAULT_BACKEND
    if ODIN_OS==.Windows {
        name := os.get_env("WGPU_BACKEND",context.allocator)
        defer delete(name)
        if strings.contains(name,"dx12") && !strings.contains(name,"vulkan") { backend=.D3D12 }
    }
    when FRAME_TRACE { start := time.tick_now() }
    ok := open(h,window,backend)
    when ODIN_OS==.Windows {
        if !ok && backend==.Vulkan { ok=open(h,window,.D3D12) }
    }
    if !ok { copy(message,"no compatible hardware GPU"); free(h); return nil }
    when FRAME_TRACE { fmt.println("phase adapter",time.tick_since(start)); start=time.tick_now() }
    return h
}

describe :: proc(h: ^Host, out: ^Adapter) {
    gpu := &h.screen.gpu
    out^ = {}
    info := gpu.info
    out.name,out.driver = info.device,info.description
    out.vendor,out.id = info.vendorID,info.deviceID
    out.backend = "Metal" if info.backendType==.Metal else "Vulkan" if info.backendType==.Vulkan else "Dx12"
    out.kind = "IntegratedGpu" if info.adapterType==.IntegratedGPU else "DiscreteGpu" if info.adapterType==.DiscreteGPU else "Other"
    out.device_profile = {
        gpu.limits.maxBindGroups,
        gpu.limits.maxStorageBuffersPerShaderStage,
        gpu.limits.maxSampledTexturesPerShaderStage,
        gpu.limits.maxSamplersPerShaderStage,
        gpu.limits.maxTextureDimension3D,
        gpu.limits.maxTextureArrayLayers,
        gpu.limits.minStorageBufferOffsetAlignment,
        gpu.limits.minUniformBufferOffsetAlignment,
        gpu.limits.maxComputeWorkgroupStorageSize,
        gpu.limits.maxComputeInvocationsPerWorkgroup,
        gpu.limits.maxComputeWorkgroupsPerDimension,
        gpu.limits.maxComputeWorkgroupSizeX,
        gpu.limits.maxComputeWorkgroupSizeY,
        gpu.limits.maxComputeWorkgroupSizeZ,
        gpu.limits.maxStorageTexturesPerShaderStage,
        gpu.limits.maxUniformBuffersPerShaderStage,
    }
    out.texture_edge = gpu.limits.maxTextureDimension2D
    out.storage_bytes = u32(min(gpu.limits.maxBufferSize, gpu.limits.maxStorageBufferBindingSize, 0xfffffffc)) & ~u32(3)
    if w.DeviceHasFeature(gpu.handle,.Float32Filterable) && w.DeviceHasFeature(gpu.handle,.Float32Blendable) { out.features|=1 }
    if w.DeviceHasFeature(gpu.handle,.TextureCompressionBC) { out.features|=2 }
    if w.DeviceHasFeature(gpu.handle,.TextureCompressionASTC) { out.features|=4 }
}

@(export)
fb_gpu_close :: proc "c"(h: ^Host) {
    context = runtime.default_context()
    destroy(h)
}

destroy :: proc(h: ^Host, idle: ^^Host = nil) {
    sc.discard(&h.screen,&h.acquired)
    d.drain(&h.screen.gpu,&h.queue)
    close_returns(h)
    close_tree(&h.desktop)
    for source in h.field_templates { delete(source) }
    d.release(&h.output)
    if idle!=nil && idle^==nil && h.programs.libraries==nil && !d.failed(&h.screen.gpu) && h.screen.gpu.profile==nil {
        sc.detach(&h.screen)
        h^ = Host{screen=h.screen,programs=h.programs}
        idle^=h
        return
    }
    d.destroy(&h.programs)
    sc.close(&h.screen)
    free(h)
}

@(export)
fb_gpu_poll :: proc "c"(h: ^Host, mode: u32) {
    context = runtime.default_context()
    poll(h,mode)
}

trim_tree :: proc(tree:^Tree, now:time.Tick) {
    d.trim_canvas(&tree.splash,now)
    for &pane in tree.panes { d.trim_bindings(&pane,now) }
    for child in tree.children { if child!=nil {trim_tree(child,now)} }
}

trim_idle :: proc(h: ^Host, now: time.Tick) {
    if h.trimmed && time.tick_diff(h.last_trim,now)<time.Second { return }
    h.trimmed,h.last_trim=true,now
    trim_tree(&h.desktop,now)
    d.trim_programs(&h.programs,now)
}

poll :: proc(h: ^Host, mode: u32) {
    d.spall_scope("poll")
    trim_idle(h,time.tick_now())
    gpu := &h.screen.gpu
    switch mode {
    case 0: d.poll(gpu,false)
    case 1: d.previous_frame(gpu,&h.queue)
    case 2: d.drain(gpu,&h.queue)
    }
    collect(h,mode==2)
}

@(export)
fb_gpu_present :: proc "c"(h: ^Host, f: ^Frame, message: []byte) -> (ok: bool) {
    context = runtime.default_context()
    return present(h,f,message)
}

present :: proc(h: ^Host, f: ^Frame, message: []byte) -> (ok: bool) {
    d.spall_scope("present")
    h.used=0
    gpu := &h.screen.gpu
    gpu.failure = ""
    window := h.screen.window!=nil
    defer if !ok {
        if window { sc.discard(&h.screen,&h.acquired) }
        if h.used>0 { copy(message,h.error[:h.used]) }
    }
    if d.failed(gpu,message) { return false }
    dst := &h.output
    surface: d.Image
    if window {
        if h.acquired.view==nil { return false }
        // A resize can acquire a new drawable before the next Stitch tick.
        // Always clip the root pass to the attachment that we actually got.
        f.pixels={w.TextureGetWidth(h.acquired.texture),w.TextureGetHeight(h.acquired.texture)}
        surface = {view=h.acquired.view,size=f.pixels,format=.BGRA8Unorm}
        dst=&surface
    } else if !ensure(gpu,dst,f.pixels,.BGRA8Unorm) { return false }
    capturing := window && h.capture_next
    if capturing {
        if !ensure(gpu,&h.output,f.pixels,.BGRA8Unorm) { return false }
        dst=&h.output
    }
    enc := w.DeviceCreateCommandEncoder(gpu.handle)
    if enc==nil { return false }
    defer w.CommandEncoderRelease(enc)
    when FRAME_TRACE { start := time.tick_now() }
    if !compose(h,&h.desktop,f,enc,dst) {
        if !d.failed(gpu,message) { copy(message,gpu.failure) }
        return false
    }
    if !d.quality_overlay(gpu,&h.programs,enc,dst,f.dpr) { return false }
    if capturing && !fit(h,&h.desktop.splash,enc,&surface,&h.output,f.dpr,false) { return false }
    h.capture_next = false
    when FRAME_TRACE { encoded := time.tick_now() }
    d.spall_scope("submit_frame")
    cmd := w.CommandEncoderFinish(enc)
    if cmd==nil { _=d.failed(gpu,message); return false }
    defer w.CommandBufferRelease(cmd)
    d.submit_frame(gpu,&h.queue,cmd)
    d.quality_submitted(gpu)
    when FRAME_TRACE { queued := time.tick_now() }
    if d.failed(gpu,message) { return false }
    // A newly acquired swapchain image has no previous pixels to preserve.
    if window {
        root:=&f.slots[len(f.slots)-1]
        if !root.post && g.transfer_only(root.recording) {
            // No swapchain image was presented. Keep launch and visibility pending.
            f.visible = 0
            sc.discard(&h.screen,&h.acquired)
        } else if !sc.present(&h.screen,&h.acquired) { return false }
    }
    when FRAME_TRACE {
        if time.tick_since(start)>30*time.Millisecond {
            fmt.println("slow frame encode",time.tick_diff(start,encoded),"queue",time.tick_diff(encoded,queued),"present",time.tick_since(queued))
        }
    }
    submitted(h,&h.desktop,f)
    observe(f)
    return true
}

@(export)
fb_gpu_capture_next :: proc "c"(h: ^Host) {
    h.capture_next = true
}

@(export)
fb_gpu_capture_pending :: proc "c"(h: ^Host) -> bool {
    return h.capture_next
}

@(export)
fb_gpu_pixels :: proc "c"(h: ^Host, data: []byte) -> bool {
    context = runtime.default_context()
    return d.read_pixels(&h.screen.gpu,h.output,data)
}

@(export)
fb_gpu_measure :: proc "c"(h: ^Host) -> f32 {
    context = runtime.default_context()
    return begin_profile(h)
}

begin_profile :: proc(h: ^Host) -> f32 {
    gpu := &h.screen.gpu
    if gpu.profile==nil { gpu.profile=new(d.Profile) }
    return d.timestamp_period(gpu) if w.DeviceHasFeature(gpu.handle,.TimestampQuery) else 0
}

Metric :: #type proc "c"(user: rawptr, draw: bool, name: string, v: ^d.Counter)

@(export)
fb_gpu_report :: proc "c"(h: ^Host, user: rawptr, write: Metric) -> u64 {
    context = runtime.default_context()
    p:=h.screen.gpu.profile
    if p==nil { return 0 }
    for name,&v in p.passes { write(user,false,name,&v) }
    for name,&v in p.draws { write(user,true,name,&v) }
    return p.failures
}

@(export)
fb_gpu_storage :: proc "c"(h: ^Host, id: u32, data: []byte) -> bool {
    context = runtime.default_context()
    gpu := &h.screen.gpu
    if len(h.desktop.panes)==0 { size_tree(&h.desktop,0) }
    bank := &h.desktop.panes[len(h.desktop.keys)].bank
    enc := w.DeviceCreateCommandEncoder(gpu.handle)
    if enc==nil { return false }
    defer w.CommandEncoderRelease(enc)
    if !d.inspect_buffer(bank,gpu,enc,bank.buffers[id]) || !d.submit(gpu,enc) { return false }
    t := d.start_download(gpu,bank)
    defer d.release_download(gpu,t)
    return d.download_ready(gpu,t,true) && d.download_bytes(t,data)
}
