package delay

import fe "computer:posix"
import "computer:draw"
import "computer:panel"
import "computer:audio"
import v "computer:vector"


p:panel.Panel
@(export)
fe_cart_init :: proc "c"(h:fe.Host) -> fe.Error {
    context=fe.guest_context()
    return panel.init(&p,h,{enabled=true,knobs={25,48,40}},{
        0xffb8cddc,0xff282324,0xff1f45a1,0xff96a6b8,.Mono,
    })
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

layout :: proc() -> [3]panel.Dial {
    w:=p.size.x
    y:=(p.size.y-38)*0.5
    r:=max(4,min(w/8,y-34))
    return {{{w*0.20,y},r,"TIME"},{{w*0.56,y},r*0.74,"FEEDBACK"},{{w*0.85,y},r*0.52,"MIX"}}
}
press :: proc(at:panel.Point) {
    if at.y>=p.size.y-42 { p.controls.enabled=!p.controls.enabled;return }
    d:=layout()
    panel.grab(&p,at,d[:])
}
paint :: proc(b:v.Canvas) {
    d:=layout()
    v.rect(b,0,0,p.size.x,5,p.style.accent)
    panel.paint_dials(&p,b,d[:],scale)
    panel.button(&p,b,"Bypass","Enable")
}

scale :: proc(j,value:int) -> (int,string) {
    if j==0 {return value*10," ms"}
    if j==1 {return value*95/100,"%"}
    return value,"%"
}
