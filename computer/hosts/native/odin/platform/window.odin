// SDL owns the native window. The GPU borrows its surface handles until close.
package platform

import "base:runtime"
import "core:math"
import sdl "vendor:sdl3"

Backend :: enum u32 { None, Metal, Wayland, X11, Win32 }

Handles :: struct {
    display, view: rawptr,
    id: u64,
    kind: Backend,
}

Viewport :: struct {
    pixels: [2]u32,
    dpr: u32,
}

Rect :: struct { x,y,w,h: i32 }

Window :: struct {
    managed: bool,
    native: ^sdl.Window,
    layer: sdl.MetalView,
    menu: rawptr,
    input: Input,
    next: u64,
    expose: bool,
    burst: u32,
    redraw: Redraw,
    user: rawptr,
    drop_file: proc(user: rawptr, path: string),
    paste, keys_only: bool,
}

Redraw :: proc "c"(user: rawptr)

// SDL's Cocoa and Win32 modal move/resize loops signal EXPOSED with
// data1=1 while the main thread is still inside the event pump. Normal
// exposes stay queued. No simulation or rendering runs on other threads.
@(private)
exposed :: proc "c"(user: rawptr, e: ^sdl.Event) -> bool {
    context = runtime.default_context()
    if e.type != .WINDOW_EXPOSED || e.window.data1 != 1 || !sdl.IsMainThread() { return true }
    w := cast(^Window)user
    if w.redraw == nil || e.window.windowID != sdl.GetWindowID(w.native) { return true }
    render := w.redraw
    w.redraw = nil
    render(w.user)
    w.redraw = render
    return true
}

handles :: proc(w: ^Window) -> Handles {
    p := sdl.GetWindowProperties(w.native)
    when ODIN_OS == .Darwin {
        ns := sdl.GetPointerProperty(p, sdl.PROP_WINDOW_COCOA_WINDOW_POINTER, nil)
        return {ns, sdl.Metal_GetLayer(w.layer), 0, .Metal}
    } else when ODIN_OS == .Windows {
        instance := sdl.GetPointerProperty(p, sdl.PROP_WINDOW_WIN32_INSTANCE_POINTER, nil)
        hwnd := sdl.GetPointerProperty(p, sdl.PROP_WINDOW_WIN32_HWND_POINTER, nil)
        return {instance, hwnd, 0, .Win32}
    } else {
        switch string(sdl.GetCurrentVideoDriver()) {
        case "wayland":
            d := sdl.GetPointerProperty(p, sdl.PROP_WINDOW_WAYLAND_DISPLAY_POINTER, nil)
            v := sdl.GetPointerProperty(p, sdl.PROP_WINDOW_WAYLAND_SURFACE_POINTER, nil)
            return {d, v, 0, .Wayland}
        case "x11":
            d := sdl.GetPointerProperty(p, sdl.PROP_WINDOW_X11_DISPLAY_POINTER, nil)
            id := sdl.GetNumberProperty(p, sdl.PROP_WINDOW_X11_WINDOW_NUMBER, 0)
            return {d, nil, u64(id), .X11}
        }
        return {}
    }
}

viewport :: proc(w: ^Window) -> Viewport {
    x,y: i32
    if !sdl.GetWindowSizeInPixels(w.native,&x,&y) { return {} }
    return {{u32(max(0,x)),u32(max(0,y))}, u32(math.round(clamp(sdl.GetWindowDisplayScale(w.native)*100,25,800)))}
}

// SDL window coordinates are points on macOS and typically pixels on Windows.
// The guest always sees the logical dimensions of this exact drawable.
window_scale :: proc(w: ^Window) -> f32 {
    v := viewport(w)
    if v.dpr == 0 { return 1 }
    return max(0.01, sdl.GetWindowPixelDensity(w.native))*100 / f32(v.dpr)
}

open :: proc(width,height: i32, desktop,dark: bool, saved: Rect) -> ^Window {
    sdl.SetMainReady()
    _ = sdl.SetAppMetadata("ComputerJack",nil,"xyz.harrhy.computerjack")
    if !sdl.InitSubSystem({.VIDEO}) { return nil }
    flags := sdl.WindowFlags{.RESIZABLE,.HIGH_PIXEL_DENSITY,.HIDDEN}
    when ODIN_OS == .Darwin { flags += {.METAL} }
    n := sdl.CreateWindow("ComputerJack",width,height,flags)
    if n == nil {
        sdl.QuitSubSystem({.VIDEO})
        return nil
    }
    w := new(Window)
    w.native = n
    k := window_scale(w)
    _ = sdl.SetWindowMinimumSize(n,i32(math.round(320/k)),i32(math.round(240/k)))
    resize(w, width,height)
    when ODIN_OS == .Darwin {
        cocoa_setup(w,desktop,dark,saved)
        w.layer = sdl.Metal_CreateView(n)
        if w.layer == nil {
            close(w)
            return nil
        }
    } else {
        if saved.w != 0 && saved.h != 0 { restore(w,saved) }
    }
    return w
}

resize :: proc(w: ^Window, width,height: i32) {
    k := window_scale(w)
    _ = sdl.SetWindowSize(w.native, i32(math.round(f32(width)/k)), i32(math.round(f32(height)/k)))
    _ = sdl.SetWindowPosition(w.native,sdl.WINDOWPOS_CENTERED,sdl.WINDOWPOS_CENTERED)
}

restore :: proc(w: ^Window, r: Rect) {
    resize(w,clamp(r.w,320,8192),clamp(r.h,240,8192))
    p := sdl.Point{r.x,r.y}
    area: sdl.Rect
    if sdl.GetDisplayUsableBounds(sdl.GetDisplayForPoint(p),&area) &&
       p.x >= area.x && p.y >= area.y && p.x < area.x+area.w-64 && p.y < area.y+area.h-32 {
        _ = sdl.SetWindowPosition(w.native,r.x,r.y)
    }
}

rect :: proc(w: ^Window) -> Rect {
    r: Rect
    if sdl.GetWindowFlags(w.native) & {.FULLSCREEN,.MINIMIZED} != {} { return {} }
    when ODIN_OS == .Darwin { return cocoa_rect(w) }
    if !sdl.GetWindowPosition(w.native,&r.x,&r.y) || !sdl.GetWindowSize(w.native,&r.w,&r.h) { return {} }
    k := window_scale(w)
    r.w, r.h = i32(math.round(f32(r.w)*k)),i32(math.round(f32(r.h)*k))
    return r
}

show :: proc(w: ^Window) -> bool {
    if !sdl.AddEventWatch(exposed,w) { return false }
    if !sdl.ShowWindow(w.native) { return false }
    _ = sdl.RaiseWindow(w.native)
    sdl.PumpEvents()
    return true
}

raise :: proc(w: ^Window) {
    _ = sdl.RestoreWindow(w.native)
    _ = sdl.RaiseWindow(w.native)
}

close :: proc(w: ^Window) {
    sdl.RemoveEventWatch(exposed,w)
    _ = sdl.StopTextInput(w.native)
    _ = sdl.SetWindowRelativeMouseMode(w.native,false)
    when ODIN_OS == .Darwin {
        cocoa_close(w)
        if w.layer != nil { sdl.Metal_DestroyView(w.layer) }
    }
    sdl.DestroyWindow(w.native)
    free(w)
    sdl.QuitSubSystem({.VIDEO})
}
