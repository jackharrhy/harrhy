package presenter

import "base:runtime"
import "core:math"
import "../platform"
import session "../../../../shared/session"
import sc "../screen"

@(export)
fb_gpu_logical :: proc "c"(v: ^platform.Viewport, out: ^[2]u32) {
    context = runtime.default_context()
    out^ = logical(v^)
}

logical :: proc(v: platform.Viewport) -> (size: [2]u32) {
    scale := f32(max(1,v.dpr))/100
    for n,i in v.pixels { size[i] = max(64,u32(math.round(f32(n)/scale))) }
    return
}

// The guest is a producer. Only ask it for another delta when ownership
// of the previous one has advanced to the surface.
Action :: enum u32 { Suspend, Advance, Retry, Oversize }

@(export)
fb_gpu_window :: proc "c"(h: ^Host, v: ^platform.Viewport, dirty: ^u32) -> Action {
    context = runtime.default_context()
    return window(h,v,dirty)
}

window :: proc(h: ^Host, v: ^platform.Viewport, dirty: ^u32) -> Action {
    v^ = platform.viewport(h.screen.window)
    if min(v.pixels.x,v.pixels.y) == 0 { return .Suspend }
    if max(v.pixels.x,v.pixels.y) > h.screen.gpu.limits.maxTextureDimension2D { return .Oversize }
    if !h.redraw.pending { return .Advance }
    dirty^ = h.redraw.dirty
    return .Retry
}

@(export)
fb_gpu_acquire :: proc "c"(h: ^Host, v: ^platform.Viewport, dirty: u32, force: bool) -> sc.Result {
    context = runtime.default_context()
    return acquire(h,v^,dirty,force)
}

acquire :: proc(h: ^Host, v: platform.Viewport, dirty: u32, force: bool) -> sc.Result {
    if !session.request(&h.redraw,v.pixels,v.dpr,dirty,force) { return .Retry }
    state := sc.acquire(&h.screen,&h.acquired)
    if state == .Ready { session.acquired(&h.redraw,v.pixels,v.dpr) }
    return state
}
