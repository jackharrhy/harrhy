package stitch_cart

import fe "computer:posix"
import "computer:draw"
import "programs:stitch"

@(export)
fe_cart_init :: proc "c" (h: fe.Host) -> fe.Error {
    context = fe.guest_context()
    return stitch.start(h, #load("studio.kv3",string), #load("finishes.kv3",string), #load("rack.kv3",string), #load("vcv.kv3",string), #load("song.kv3",string))
}

@(export)
fe_cart_destroy :: proc "c" () {
    context = fe.guest_context()
    stitch.stop()
}

@(export)
fe_cart_checkpoint :: proc "c" (out: [^]u8, cap: u32) -> i32 {
    context = fe.guest_context()
    return stitch.fe_cart_checkpoint(out, cap)
}

@(export)
stitch_frame :: proc "c" (h: fe.Host, rx: [^]u8, n, mods, dt: u32, r: draw.Ring) -> fe.Error {
    context = fe.guest_context()
    return stitch.frame(h, rx, n, mods, dt, r)
}
