package tempo

import fe "computer:posix"
import "computer:draw"
import "computer:panel"
import "computer:audio"
import v "computer:vector"


import binding "computer:controls"
import s "computer:signal"

p:panel.Panel
transport:[1]binding.Field
confirmed:u32
restore_tempo :: proc() {
    confirmed=transport[0].value
    p.controls.knobs.x=u8(min(confirmed&127,100))
    p.controls.enabled=confirmed&128!=0
}
gesture :: proc(at:panel.Point,kind,buttons:u32) {
    value:=u32(p.controls.knobs.x) | u32(p.controls.enabled)<<7
    if value!=transport[0].value&255 {
        // Request only. The journal determines the phase on commit.
        binding.edit(&transport[0],p.gesture,value|0x80000000)
    }
}
@(export)
fe_cart_init :: proc "c"(h:fe.Host) -> fe.Error {
    context=fe.guest_context()
    err:=panel.init(&p,h,{enabled=true,knobs={30,0,0}}, {0xff211c19,0xffe9e7e2,0xffaceb72,0xff3c3430,.Mono})
    confirmed=u32(p.controls.knobs.x) | u32(p.controls.enabled)<<7
    transport[0]=binding.integer("sixteenth_transport",i32(confirmed))
    p.custom=transport[:]
    p.on_apply=restore_tempo
    return err
}

@(export)
fe_cart_destroy :: proc "c"() {}

@(export)
fe_cart_parameter :: proc "c"(schema,index:u32) -> u32 {
    context=fe.guest_context()
    if schema==panel.FIELD_SCHEMA {return panel.parameter(&p,index)}
    if schema!=audio.PATCH_SCHEMA { return 0 }
    if index==2 {return confirmed}
    if index==3 {return s.CLOCK_REQUEST}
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
    return panel.frame(&p,h,rx,n,r,press,paint,refresh,gesture)
}

press :: proc(at:panel.Point) { panel.select(&p,at,1,p.size.y*0.5) }
scale :: proc(i,value:int)->(int,string) { return 60+value*2," bpm" }
paint :: proc(b:v.Canvas) {
    count :: 16
    width:=(p.size.x-24)/count
    for i in 0..<count {
        lit:=p.controls.enabled && (p.phase==u32(i+1))
        v.rect(b,12+f32(i)*width,12,width-3,9,p.style.accent if lit else p.style.track)
    }
    panel.dials(&p,b,[]string{"Tempo"},p.size.y*0.5,scale)
    panel.button(&p,b,"Stop","Start")
}
refresh :: proc(h:fe.Host) {panel.monitor(&p,h)}
