package host

import "base:runtime"
import sdl "vendor:sdl3"
import p "platform"

when #config(COMPUTER_PRESENTER,false) {

    // The host object is built without an Odin main. Resolve the Objective-C
    // class and selector references once before any calls through AppKit.
    when ODIN_OS == .Darwin {
        @(export)
        fb_appkit_init :: proc "c"() {
            context = runtime.default_context()
            #force_no_inline runtime._startup_runtime()
        }
    }

    @(export)
    fb_window_open :: proc "c"(width,height: i32, desktop,dark: bool, saved: ^p.Rect) -> ^p.Window {
        context = runtime.default_context()
        return p.open(width,height,desktop,dark,saved^)
    }

    @(export)
    fb_window_move :: proc "c"(w:^p.Window, x,y:i32) -> bool {
        context = runtime.default_context()
        return sdl.SetWindowPosition(w.native,x,y)
    }

    @(export)
    fb_window_size :: proc "c"(w: ^p.Window, width,height: i32) -> bool {
        context = runtime.default_context()
        k := p.window_scale(w)
        return sdl.SetWindowSize(w.native,i32(f32(width)/k+0.5),i32(f32(height)/k+0.5))
    }

    @(export)
    fb_window_show :: proc "c"(w: ^p.Window) -> bool {
        context = runtime.default_context()
        if !p.show(w) { return false }
        p.text_input(w,true)
        return true
    }

    @(export)
    fb_window_close :: proc "c"(w: ^p.Window) {
        context = runtime.default_context()
        p.close(w)
    }

    @(export)
    fb_window_rect :: proc "c"(w: ^p.Window, result: ^p.Rect) {
        context = runtime.default_context()
        result^ = p.rect(w)
    }

    when ODIN_OS == .Darwin {
        @(export)
        fb_window_alert :: proc "c"(message: cstring) {
            context = runtime.default_context()
            p.alert(message)
        }
    }

    @(export)
    fb_window_raise :: proc "c"(w: ^p.Window) {
        context = runtime.default_context()
        p.raise(w)
    }

    @(export)
    fb_window_next :: proc "c"(w: ^p.Window, e: ^p.Event, redraw: p.Redraw, user: rawptr, probe, launching: bool) {
        context = runtime.default_context()
        w.redraw, w.user = redraw, user
        defer { w.redraw, w.user = nil, nil }
        if probe {
            // Exercise the SDL watcher while the outer loop is unable to poll.
            start := sdl.GetTicksNS()
            for i in 1..=15 {
                deadline := start+u64(i)*1_000_000_000/60
                if now := sdl.GetTicksNS(); now < deadline { sdl.DelayNS(deadline-now) }
                event: sdl.Event
                event.type, event.window.windowID, event.window.data1 = .WINDOW_EXPOSED, sdl.GetWindowID(w.native), 1
                _ = sdl.PushEvent(&event)
            }
            return
        }
        e^ = p.next(w, launching)
    }

    @(export)
    fb_window_grab :: proc "c"(w: ^p.Window, active: bool) -> bool {
        context = runtime.default_context()
        return p.grab(w,active)
    }

    @(export)
    fb_platform_error :: proc "c"() -> cstring {
        return sdl.GetError()
    }

    @(export)
    fb_clipboard_put :: proc "c"(s: cstring) -> bool {
        return sdl.SetClipboardText(s)
    }

    @(export)
    fb_clipboard_get :: proc "c"(dst: []byte) -> int {
        s := sdl.GetClipboardText()
        if s == nil { return 0 }
        defer sdl.free(s)
        text := string(cstring(s))
        if len(text) > len(dst) { return 0 }
        return copy(dst,transmute([]byte)text)
    }

}
