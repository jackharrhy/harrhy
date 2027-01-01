package instrument

import fe "computer:posix"
import "computer:draw"
import "computer:panel"
import "computer:audio"
import v "computer:vector"


p:panel.Panel
@(export)
fe_cart_init :: proc "c"(h:fe.Host) -> fe.Error {
    context=fe.guest_context()
    return panel.init(&p,h,{enabled=true,knobs={0,0,50}})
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
    if at.y<48 {
        i:=int(p.controls.knobs.x)+100*int(p.controls.knobs.y)
        i=clamp(i+(1 if at.x>p.size.x/2 else -1),0,254)
        p.controls.knobs.x,p.controls.knobs.y=u8(i%100),u8(i/100)
        return
    }
    if at.y>=p.size.y-42 {p.controls.enabled=!p.controls.enabled}
}
paint :: proc(b:v.Canvas) {
    buf:[64]byte
    number:=1+int(p.controls.knobs.x)+100*int(p.controls.knobs.y)
    mid:=p.size.x*0.5
    panel.label(&p,b,{mid,23},panel.numbered(buf[:],"<     Instrument ",number,"     >"))
    panel.label(&p,b,{mid,p.size.y*0.5},"Note  >  Sample",p.style.accent)
    panel.button(&p,b,"Disconnect","Connect")
}
