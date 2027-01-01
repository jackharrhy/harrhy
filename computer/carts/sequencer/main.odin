package sequencer
import fe "computer:posix"
import "computer:draw"
import "computer:panel"
import "computer:audio"
import "computer:signal"
import v "computer:vector"

p:panel.Panel
@(export)
fe_cart_init :: proc "c"(h:fe.Host)->fe.Error {
    context=fe.guest_context()
    return panel.init(&p,h,{enabled=true})
}
@(export)
fe_cart_destroy :: proc "c"() {}
@(export)
fe_cart_parameter :: proc "c"(schema,index:u32)->u32 {
    context=fe.guest_context()
    if schema!=audio.PATCH_SCHEMA {return 0}
    switch index {
    case 0:return audio.BORROW_DOCUMENT|signal.RETURN_PROVIDER|256|2
    case 3:return signal.CLOCK_REQUEST
    }
    return 0
}
@(export)
fe_cart_checkpoint :: proc "c"(out:[^]u8,cap:u32)->i32 {
    context=fe.guest_context()
    return panel.save(&p,out,cap)
}
@(export)
fe_cart_tick :: proc "c"(h:fe.Host,rx:[^]u8,n:u32,tx:[^]u8,cap:u32)->i32 {
    return draw.tick(h,rx,n,tx,cap,frame)
}
frame :: proc "contextless"(h:fe.Host,rx:[^]u8,n,dt:u32,r:draw.Ring)->fe.Error {
    context=fe.guest_context()
    return panel.frame(&p,h,rx,n,r,press,paint,refresh)
}
refresh :: proc(h:fe.Host) {panel.monitor(&p,h)}
press :: proc(at:panel.Point) {}
paint :: proc(b:v.Canvas) {
    at:=p.size*0.5
    panel.label(&p,b,at-{0,34},"Sequencer",p.style.accent)
    if p.phase==0 {panel.label(&p,b,at,"Waiting for score");return}
    buf:[32]byte
    panel.label(&p,b,at,panel.numbered(buf[:],"Order  ",int(p.phase>>16),""))
    panel.label(&p,b,at+{0,26},panel.numbered(buf[:],"Row    ",int(p.phase&65535)-1,""))
}
