package composite

import fe "computer:posix"
import "computer:draw"
import "computer:video"

view:video.View

@(export)
fe_cart_init :: proc "c"(h:fe.Host)->fe.Error {
    context=fe.guest_context()
    return video.init(&view,h,.Composite)
}

@(export)
fe_cart_parameter :: proc "c"(schema,index:u32)->u32 {
    context=fe.guest_context()
    return video.parameter(&view,schema,index)
}

@(export)
fe_cart_destroy :: proc "c"() {}

@(export)
fe_cart_checkpoint :: proc "c"(out:[^]byte,cap:u32)->i32 {
    context=fe.guest_context()
    return video.save(&view,out,cap)
}

@(export)
fe_cart_tick :: proc "c"(h:fe.Host,rx:[^]u8,n:u32,tx:[^]u8,cap:u32)->i32 {
    return draw.tick(h,rx,n,tx,cap,frame)
}

frame :: proc "contextless"(h:fe.Host,rx:[^]u8,n,dt:u32,r:draw.Ring)->fe.Error {
    context=fe.guest_context()
    return video.frame(&view,h,rx[:n],dt,r)
}
