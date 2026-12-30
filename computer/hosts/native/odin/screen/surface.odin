// One swap chain borrows the SDL window. A lease owns its frame and view
// until present or discard, including error paths during command encoding.
package screen

import "core:os"
import "core:fmt"
import "../device"
import "../platform"
import w "vendor:wgpu"

Screen :: struct {
    gpu: device.Device,
    window: ^platform.Window,
    surface: w.Surface,
    size: [2]u32,
    acquired: bool,
    mode: w.PresentMode,
}

Frame :: struct {
    owner: ^Screen,
    texture: w.Texture,
    view: w.TextureView,
}

@(private)
attach :: proc(instance: w.Instance, window: ^platform.Window) -> w.Surface {
    h := platform.handles(window)
    if instance == nil { return nil }
    metal := w.SurfaceSourceMetalLayer{chain={sType=.SurfaceSourceMetalLayer},layer=h.view}
    win := w.SurfaceSourceWindowsHWND{chain={sType=.SurfaceSourceWindowsHWND},hinstance=h.display,hwnd=h.view}
    wayland := w.SurfaceSourceWaylandSurface{chain={sType=.SurfaceSourceWaylandSurface},display=h.display,surface=h.view}
    x11 := w.SurfaceSourceXlibWindow{chain={sType=.SurfaceSourceXlibWindow},display=h.display,window=h.id}
    desc: w.SurfaceDescriptor
    switch h.kind {
    case .None: return nil
    case .Metal:
        if h.view == nil { return nil }
        desc.nextInChain = &metal.chain
    case .Win32:
        if h.view == nil || h.display == nil { return nil }
        desc.nextInChain = &win.chain
    case .Wayland:
        if h.view == nil || h.display == nil { return nil }
        desc.nextInChain = &wayland.chain
    case .X11:
        if h.display == nil || h.id == 0 { return nil }
        desc.nextInChain = &x11.chain
    }
    return w.InstanceCreateSurface(instance,&desc)
}

open :: proc(s: ^Screen, window: ^platform.Window, backend := device.DEFAULT_BACKEND) -> (ok: bool) {
    if window == nil || s.window != nil { return false }
    s.window = window
    defer if !ok { close(s) }
    s.gpu.instance = device.instance(backend)
    s.surface = attach(s.gpu.instance,window)
    if s.surface == nil || !device.open(&s.gpu,s.surface,backend) { return false }
    return configure_surface(s)
}

reattach :: proc(s: ^Screen, window: ^platform.Window) -> bool {
    if window==nil { return true }
    s.window=window
    s.surface=attach(s.gpu.instance,window)
    return s.surface!=nil && configure_surface(s)
}

configure_surface :: proc(s: ^Screen) -> bool {
    caps,status := w.SurfaceGetCapabilities(s.surface,s.gpu.adapter)
    if status != .Success { return false }
    defer w.SurfaceCapabilitiesFreeMembers(caps)
    // The player already paces simulation. Prefer a tear-free mailbox
    // when available, falling back to the guaranteed FIFO mode.
    s.mode = .Fifo
    modes := caps.presentModes[:caps.presentModeCount]
    for mode in modes {
        if mode == .Mailbox { s.mode = mode }
    }
    when #config(COMPUTER_FRAME_PROFILE,false) {
        override := os.get_env("COMPUTER_PRESENT",context.allocator)
        defer delete(override)
        for mode in modes {
            if (mode==.Immediate && override=="immediate") || (mode==.Fifo && override=="fifo") { s.mode=mode }
        }
        fmt.println("present",s.mode,"available",modes)
    }
    for fmt in caps.formats[:caps.formatCount] {
        if fmt == .BGRA8Unorm { return true }
    }
    return false
}

detach :: proc(s: ^Screen) {
    assert(!s.acquired)
    if s.surface != nil { w.SurfaceRelease(s.surface) }
    s.surface,s.window,s.size=nil,nil,{}
}

close :: proc(s: ^Screen) {
    detach(s)
    device.close(&s.gpu)
    s^ = {}
}

Result :: enum u32 { Retry, Ready, Failed }

acquire :: proc(s: ^Screen, dst: ^Frame) -> Result {
    if s.acquired || s.surface == nil || dst.texture != nil { return .Failed }
    size := platform.viewport(s.window).pixels
    if min(size.x,size.y) == 0 { return .Retry }
    if max(size.x,size.y) > s.gpu.limits.maxTextureDimension2D { return .Failed }
    if size != s.size {
        config := w.SurfaceConfiguration{
            device=s.gpu.handle,format=.BGRA8Unorm,usage={.RenderAttachment},
            width=size.x,height=size.y,alphaMode=.Auto,presentMode=s.mode,
        }
        when !device.STANDARD_WEBGPU {
            extra := w.SurfaceConfigurationExtras{chain={sType=.SurfaceConfigurationExtras},desiredMaximumFrameLatency=2}
            config.nextInChain = &extra.chain
            w.SurfaceConfigure(s.surface,&config)
        } else {
            w.SurfaceConfigure(s.surface,&config)
        }
        s.size = size
    }
    result := w.SurfaceGetCurrentTexture(s.surface)
    valid := result.status == .SuccessOptimal || result.status == .SuccessSuboptimal
    if !valid {
        if result.texture != nil { w.TextureRelease(result.texture) }
        #partial switch result.status {
        case .Lost:
            w.SurfaceRelease(s.surface)
            s.surface = attach(s.gpu.instance,s.window)
            if s.surface == nil { return .Failed }
            s.size = {}
        case .Outdated: s.size = {}
        case .Timeout,.Occluded:
        case: return .Failed
        }
        return .Retry
    }
    if result.texture == nil { return .Failed }
    if result.status == .SuccessSuboptimal { s.size = {} }
    view := w.TextureCreateView(result.texture)
    if view == nil {
        w.TextureRelease(result.texture)
        return .Failed
    }
    dst^ = {s,result.texture,view}
    s.acquired = true
    return .Ready
}

discard :: proc(s: ^Screen, frame: ^Frame) {
    if frame.owner != s || frame.texture == nil { return }
    w.TextureViewRelease(frame.view)
    w.TextureRelease(frame.texture)
    frame^ = {}
    s.acquired = false
}

present :: proc(s: ^Screen, frame: ^Frame) -> bool {
    if frame.owner != s || !s.acquired || frame.texture == nil { return false }
    defer discard(s,frame)
    return w.SurfacePresent(s.surface) == .Success
}
