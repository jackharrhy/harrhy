// WebGPU device ownership. No SDL, AppKit, guest or scene state belongs here.
package device

import "base:intrinsics"
import "base:runtime"
import "core:time"
import "core:fmt"
import w "vendor:wgpu"

STANDARD_WEBGPU :: #config(COMPUTER_DAWN,false)

// Explicit startup diagnostic. Time synchronous driver calls separately
// from time waiting for the GPU queue to retire submitted frames.
trace_boot: bool
trace_begin :: proc() -> time.Tick {
    if trace_boot { return time.tick_now() }
    return {}
}
trace_end :: proc(start: time.Tick, kind, name: string) {
    if trace_boot { fmt.println("gpu_us",kind,i64(time.tick_since(start)/time.Microsecond),name) }
}

Device :: struct {
    immutable: ^Immutable,
    quality: Scene_Quality,
    borrowed: bool,
    failure: string,
    profile: ^Profile,
    canvas_mode: Canvas_Mode,
    canvas_stats: Canvas_Stats,
    fault: ^Fault,
    instance: w.Instance,
    adapter: w.Adapter,
    handle: w.Device,
    queue: w.Queue,
    info: w.AdapterInfo,
    info_valid: bool,
    limits: w.Limits,
    features: [5]w.FeatureName,
    feature_count: uint,
    scene_layout: w.BindGroupLayout,
}

close :: proc(d: ^Device) {
    if d.profile!=nil { close_profile(d.profile); free(d.profile) }
    if d.borrowed { d^={}; return }
    close_quality(d)
    spall_close()
    if d.scene_layout != nil { w.BindGroupLayoutRelease(d.scene_layout) }
    if d.queue != nil { w.QueueRelease(d.queue) }
    if d.handle != nil { w.DeviceRelease(d.handle) }
    if d.info_valid { w.AdapterInfoFreeMembers(d.info) }
    if d.adapter != nil { w.AdapterRelease(d.adapter) }
    if d.instance != nil { w.InstanceRelease(d.instance) }
    if d.fault != nil { free(d.fault) }
    d^ = {}
}

// Errors can arrive from a driver thread. Capture the first fault without
// allocating, logging or touching the session from that thread.
@(private)
Fault :: struct {
    claimed, ready: bool,
    n: int,
    text: [2048]byte,
}

@(private)
record_fault :: proc(f: ^Fault, message: string) {
    if intrinsics.atomic_exchange(&f.claimed,true) { return }
    f.n = copy(f.text[:],message)
    if f.n == 0 { f.n = copy(f.text[:],"GPU device failure") }
    intrinsics.atomic_store(&f.ready,true)
}

@(private)
lost :: proc "c"(_: ^w.Device, reason: w.DeviceLostReason, message: string, user,unused: rawptr) {
    context = runtime.default_context()
    if reason != .Destroyed && reason != .CallbackCancelled {
        record_fault((^Fault)(user),message)
    }
}

@(private)
uncaptured :: proc "c"(_: ^w.Device, kind: w.ErrorType, message: string, user,unused: rawptr) {
    context = runtime.default_context()
    record_fault((^Fault)(user),message)
}

failed :: proc(d: ^Device, message: []byte = nil) -> bool {
    f := d.fault
    if f == nil || !intrinsics.atomic_load(&f.ready) { return false }
    copy(message,f.text[:f.n])
    return true
}

// Native callbacks can complete during the request. The acquiring thread
// waits for the result before letting any borrowed callback state expire.
@(private)
Reply :: struct {
    ready: bool,
    resource: rawptr,
    error: w.ErrorType,
    count: int,
    text: [1024]byte,
}

@(private)
complete :: proc(r: ^Reply, resource: rawptr, error: w.ErrorType, message: string) {
    r.resource,r.error = resource,error
    r.count = copy(r.text[:],message)
    intrinsics.atomic_store(&r.ready,true)
}

@(private)
wait :: proc(d: ^Device, r: ^Reply) {
    for !intrinsics.atomic_load(&r.ready) {
        when !STANDARD_WEBGPU {
            if d.handle != nil { _ = w.DevicePoll(d.handle,true) }
        }
        w.InstanceProcessEvents(d.instance)
    }
}

@(private)
adapter_ready :: proc "c"(status: w.RequestAdapterStatus, value: w.Adapter, msg: string, user,unused: rawptr) {
    context = runtime.default_context()
    complete((^Reply)(user),rawptr(value),.NoError if status == .Success else .Internal,msg)
}

@(private)
device_ready :: proc "c"(status: w.RequestDeviceStatus, value: w.Device, msg: string, user,unused: rawptr) {
    context = runtime.default_context()
    complete((^Reply)(user),rawptr(value),.NoError if status == .Success else .Internal,msg)
}

DEFAULT_BACKEND :: w.BackendType.Metal when ODIN_OS == .Darwin else w.BackendType.Vulkan

// Restrict instance creation too. Probing the D3D backend can load a different
// application's DXC before the Vulkan adapter request ever runs.
instance :: proc(backend := DEFAULT_BACKEND) -> w.Instance {
    when !STANDARD_WEBGPU {
        extras := w.InstanceExtras{chain={sType=.InstanceExtras},flags={.Default},dx12ShaderCompiler=.Fxc}
        #partial switch backend {
        case .Metal: extras.backends = {.Metal}
        case .Vulkan: extras.backends = {.Vulkan}
        case .D3D12: extras.backends = {.DX12}
        case: return nil
        }
        return w.CreateInstance(&w.InstanceDescriptor{nextInChain=&extras.chain})
    } else {
        return w.CreateInstance()
    }
}

startup_span :: proc(t: ^time.Tick, name: string) {
    end := time.tick_now()
    fmt.println("gpu_us",name,i64(time.tick_diff(t^,end)/time.Microsecond))
    t^=time.tick_now()
}

open :: proc(d: ^Device, surface: w.Surface = nil, backend := DEFAULT_BACKEND) -> (ok: bool) {
    if d.handle != nil { return false }
    defer if !ok { close(d) }
    when #config(COMPUTER_FRAME_PROFILE,false) { stamp:=time.tick_now() }
    if d.instance == nil { d.instance = instance(backend) }
    if d.instance == nil { return false }
    when #config(COMPUTER_FRAME_PROFILE,false) { startup_span(&stamp,"instance") }
    a: Reply
    opts := w.RequestAdapterOptions{powerPreference=.HighPerformance,backendType=backend,compatibleSurface=surface}
    _ = w.InstanceRequestAdapter(d.instance,&opts,{mode=.AllowSpontaneos,callback=adapter_ready,userdata1=&a})
    when #config(COMPUTER_FRAME_PROFILE,false) { startup_span(&stamp,"adapter") }
    wait(d,&a)
    when #config(COMPUTER_FRAME_PROFILE,false) { startup_span(&stamp,"adapter_wait") }
    d.adapter = w.Adapter(a.resource)
    if a.error != .NoError || d.adapter == nil { return false }
    status: w.Status
    d.info,status = w.AdapterGetInfo(d.adapter)
    d.info_valid = status == .Success
    if !d.info_valid || d.info.adapterType == .CPU { return false }
    when STANDARD_WEBGPU {
        // Probe only. These extension IDs belong to the pinned Dawn header.
        if trace_boot {
            fmt.println("gpu_features",d.info.backendType,
                "multi_draw",w.AdapterHasFeature(d.adapter,transmute(w.FeatureName)i32(0x50031)),
                "sampling_table",w.AdapterHasFeature(d.adapter,transmute(w.FeatureName)i32(0x5003a)))
        }
    }
    for f in ([]w.FeatureName{.TimestampQuery,.Float32Filterable,.Float32Blendable,.TextureCompressionBC,.TextureCompressionASTC}) {
        if w.AdapterHasFeature(d.adapter,f) {
            d.features[d.feature_count] = f
            d.feature_count += 1
        }
    }
    reply: Reply
    d.fault = new(Fault)
    supported,available := w.AdapterGetLimits(d.adapter)
    if available != .Success { return false }
    // WGPU_LIMIT_U32_UNDEFINED and WGPU_LIMIT_U64_UNDEFINED are all ones.
    // Leave unrelated limits at their defaults.
    limits: w.Limits
    for &b in (cast(^[size_of(w.Limits)]u8)&limits)^ { b = 0xff }
    limits.nextInChain = nil
    limits.maxTextureDimension2D = supported.maxTextureDimension2D
    limits.maxBufferSize = supported.maxBufferSize
    limits.maxStorageBufferBindingSize = supported.maxStorageBufferBindingSize
    desc := w.DeviceDescriptor{
        requiredLimits=&limits,
        requiredFeatureCount=d.feature_count,requiredFeatures=raw_data(d.features[:]),
        deviceLostCallbackInfo={mode=.AllowSpontaneos,callback=lost,userdata1=d.fault},
        uncapturedErrorCallbackInfo={callback=uncaptured,userdata1=d.fault},
    }
    when STANDARD_WEBGPU {
        cache := Blob_Cache{
            chain={sType=w.SType(0x00050007),next=desc.nextInChain},
            isolation="computer-v1",
            load={callback=rawptr(load_blob)},store={callback=rawptr(store_blob)},
        }
        desc.nextInChain=&cache.chain
    }
    when #config(COMPUTER_FRAME_PROFILE,false) { startup_span(&stamp,"features") }
    _ = w.AdapterRequestDevice(d.adapter,&desc,{mode=.AllowSpontaneos,callback=device_ready,userdata1=&reply})
    when #config(COMPUTER_FRAME_PROFILE,false) { startup_span(&stamp,"device") }
    wait(d,&reply)
    when #config(COMPUTER_FRAME_PROFILE,false) { startup_span(&stamp,"device_wait") }
    d.handle = w.Device(reply.resource)
    if reply.error != .NoError || d.handle == nil { return false }
    d.queue = w.DeviceGetQueue(d.handle)
    d.limits,status = w.DeviceGetLimits(d.handle)
    when #config(COMPUTER_FRAME_PROFILE,false) { startup_span(&stamp,"queue") }
    if status == .Success && d.queue != nil { spall_open(); return true }
    return false
}

@(private)
scope_ready :: proc "c"(status: w.PopErrorScopeStatus, kind: w.ErrorType, message: string, user,unused: rawptr) {
    context = runtime.default_context()
    complete((^Reply)(user),nil,kind if status == .Success else .Internal,message)
}

validation_begin :: proc(d: ^Device) {
    w.DevicePushErrorScope(d.handle,.Validation)
}

validation_end :: proc(d: ^Device, message: []byte = nil) -> (ok: bool, reason: string) {
    r: Reply
    _ = w.DevicePopErrorScope(d.handle,{mode=.AllowSpontaneos,callback=scope_ready,userdata1=&r})
    wait(d,&r)
    n := copy(message,r.text[:r.count])
    return r.error == .NoError,string(message[:n])
}

shader :: proc(d: ^Device, source: string) -> w.ShaderModule {
    start:=trace_begin()
    defer trace_end(start,"module","")
    src := w.ShaderSourceWGSL{chain={sType=.ShaderSourceWGSL},code=source}
    return w.DeviceCreateShaderModule(d.handle,&w.ShaderModuleDescriptor{nextInChain=&src.chain})
}
