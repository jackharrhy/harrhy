package pitlane

import fe "computer:posix"
import "computer:luacart"

@(export)
fe_cart_init :: proc "c"(h:fe.Host)->fe.Error {
    context=fe.guest_context()
    return luacart.start(h,#load("game.lua",string),"drive")
}

@(export)
fe_cart_destroy :: proc "c"() {
    context=fe.guest_context()
    luacart.stop()
}

@(export)
fe_cart_parameter :: proc "c"(schema,index:u32)->u32 {
    context=fe.guest_context()
    return luacart.parameter(schema,index)
}

@(export)
fe_cart_checkpoint :: proc "c"(out:[^]byte,capacity:u32)->i32 {
    context=fe.guest_context()
    return luacart.save(out,capacity)
}

@(export)
fe_cart_tick :: proc "c"(h:fe.Host,rx:[^]u8,n:u32,tx:[^]u8,cap:u32)->i32 {
    context=fe.guest_context()
    return luacart.tick(h,rx,n,tx,cap)
}
