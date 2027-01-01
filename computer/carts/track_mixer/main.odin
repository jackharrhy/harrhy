package track_mixer

import fe "computer:posix"
import "computer:draw"
import "computer:panel"
import "computer:audio"
import v "computer:vector"


p:panel.Panel
@(export)
fe_cart_init :: proc "c"(h:fe.Host) -> fe.Error {
    context=fe.guest_context()
    return panel.init(&p,h,{enabled=true,knobs={2,0,50}})
}

@(export)
fe_cart_destroy :: proc "c"() {}

@(export)
fe_cart_parameter :: proc "c"(schema,index:u32) -> u32 {
    context=fe.guest_context()
    if schema==panel.FIELD_SCHEMA {return panel.parameter(&p,index)}
    if schema!=audio.PATCH_SCHEMA { return 0 }
    return audio.instruction(p.controls,index)
}

@(export)
fe_cart_checkpoint :: proc "c"(out:[^]u8,cap:u32) -> i32 {
    context=fe.guest_context()
    return panel.save(&p,out,cap)
}

@(export)
fe_cart_tick :: proc "c"(h:fe.Host,rx:[^]u8,n:u32,tx:[^]u8,cap:u32) -> i32 {
    return draw.tick(h,rx,n,tx,cap,frame)
}

frame :: proc "contextless"(h:fe.Host,rx:[^]u8,n,dt:u32,r:draw.Ring) -> fe.Error {
    context=fe.guest_context()
    return panel.frame(&p,h,rx,n,r,press,paint)
}


press :: proc(at:panel.Point) {
    if at.y<p.size.y-42 {p.controls.knobs.z=u8(clamp(at.x/p.size.x,0,1)*100)}
    else {p.controls.enabled=!p.controls.enabled}
}

paint :: proc(b:v.Canvas) {
    w,h:=p.size.x,p.size.y
    buf:[40]byte
    panel.label(&p,b,{w/2,h/2-50},"Master",p.style.accent)
    panel.label(&p,b,{w/2,h/2-22},panel.numbered(buf[:],"Trim ",2*int(p.controls.knobs.z),"%"))
    v.rect(b,16,h/2,w-32,5,p.style.track)
    v.rect(b,16,h/2,(w-32)*f32(p.controls.knobs.z)/100,5,p.style.accent)
    panel.button(&p,b,"Mute","Unmute")
}
