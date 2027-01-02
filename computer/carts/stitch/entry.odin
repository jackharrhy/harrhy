package stitch_cart

import fe "computer:posix"
import "computer:draw"
import "programs:stitch"

presets := [?]stitch.Preset{
    {route="/canvas/workshop", scene=#load("workshop.kv3",string)},
    {route="/canvas/sampled", scene=#load("sampled.kv3",string)},
    {route="/canvas/arcade", scene=#load("arcade.kv3",string)},
    {route="/canvas/pitlane", scene=#load("pitlane.kv3",string)},
    {route="/canvas/rack", scene=#load("rack.kv3",string)},
    {route="/canvas/vcv", scene=#load("vcv.kv3",string)},
    {route="/canvas/song", scene=#load("song.kv3",string)},
    {route="/canvas/playground", scene=#load("playground.kv3",string)},
    {route="/canvas/projection", scene=#load("projection.kv3",string)},
    {route="/canvas/ensemble", scene=#load("ensemble.kv3",string)},
    {route="/canvas/pocket", scene=#load("pocket.kv3",string)},
    {route="/canvas/live", scene=#load("live.kv3",string)},
    {route="/canvas/prism", scene=#load("prism.kv3",string)},
}

@(export)
fe_cart_init :: proc "c" (h: fe.Host) -> fe.Error {
    context = fe.guest_context()
    return stitch.start(h, #load("studio.kv3",string), #load("finishes.kv3",string), presets[:])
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
