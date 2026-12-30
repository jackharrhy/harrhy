package player

import "core:fmt"
import "core:time"
import "../platform"
import p "../presenter"

// A root program may request the event device. A display-only cart
// receives no extra rights simply because it was linked into the host.
boot_root :: proc(app: ^Player, sys: System, image: Image, size: [2]u32, gpu: p.Adapter, events := false) -> string {
    if events {
        if !bind_boards(&app.peripherals) { return "missing built-in board firmware (prepare with --boards)" }
        app.guest.devices, app.guest.commit = &app.peripherals, service_pins
    }
    return boot(app.guest,sys,image,size,gpu,events=events)
}

drive :: proc(app: ^Player, window: ^platform.Window, view: platform.Viewport) -> string {
    before := app.guest.tick
    if window != nil {
        when PROFILE {
            begin := time.tick_now()
            app.tick_time,app.poll_time,app.submit_time,app.acquire_time = 0,0,0,0
        }
        if why := pump(app,max(u64)); why != "" { return why }
        when PROFILE {
            fmt.println("frame",app.guest.tick,app.frames,i64(time.tick_since(begin)/time.Microsecond),i64(app.tick_time/time.Microsecond),i64(app.poll_time/time.Microsecond),i64(app.acquire_time/time.Microsecond),i64(app.submit_time/time.Microsecond),i64(app.active_time/time.Microsecond),app.controls.view)
        }
    } else {
        if why := advance(app,view,false,max(u64)); why != "" { return why }
        if app.journal_clock && before == app.guest.tick { time.sleep(time.Millisecond) }
    }
    return ""
}
