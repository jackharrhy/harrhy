package pocket

import fe "computer:posix"
import "computer:draw"
import "computer:panel"
import "computer:audio"
import v "computer:vector"


p:panel.Panel
@(export)
fe_cart_init :: proc "c"(h:fe.Host) -> fe.Error {
    context=fe.guest_context()
    return panel.init(&p,h,{enabled=true,knobs={30,56,80}}, {0xff211c19,0xffe9e7e2,0xff95e2e1,0xff3c3430,.Mono})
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
    return panel.frame(&p,h,rx,n,r,press,paint,refresh)
}

press :: proc(at:panel.Point) { panel.select(&p,at,3,p.size.y*0.5) }
scale :: proc(i,value:int)->(int,string) {
    if i==2 {return value,"%"}
    duty:=[4]int{12,25,50,75}
    return duty[value*4/101],"%"
}
paint :: proc(b:v.Canvas) {
    count :: 4
    width:=(p.size.x-24)/count
    for i in 0..<count {
        lit:=p.controls.enabled && (p.phase&(1<<uint(i))!=0)
        v.rect(b,12+f32(i)*width,12,width-3,9,p.style.accent if lit else p.style.track)
    }
    panel.dials(&p,b,[]string{"Pulse 1","Pulse 2","Level"},p.size.y*0.5,scale)
    panel.button(&p,b,"Mute","Unmute")
}
refresh :: proc(h:fe.Host) {panel.monitor(&p,h)}
