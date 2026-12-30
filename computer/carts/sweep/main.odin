package sweep

import fe "computer:posix"
import "computer:draw"
import "computer:panel"
import "computer:audio"
import v "computer:vector"
import le "core:encoding/endian"

p:panel.Panel
@(export)
fe_cart_init :: proc "c"(h:fe.Host) -> fe.Error {
    context=fe.guest_context()
    err:=panel.init(&p,h,{pattern=audio.sweep_start()})
    p.controls.enabled=false // restoring a patch never starts playback
    return err
}

@(export)
fe_cart_destroy :: proc "c"() {}

@(export)
fe_cart_parameter :: proc "c"(schema,index:u32) -> u32 {
    context=fe.guest_context()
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

refresh :: proc(h:fe.Host) {
    bytes:[4]u8
    if data,err:=fe.read_file(h,"/mnt/pin/monitor",bytes[:]); err==nil && len(data)==4 {
        p.phase,_=le.get_u32(data,.Little)
        p.dirty=true
    }
}

dial :: proc() -> (panel.Point,f32) { return {p.size.x*0.5,(p.size.y-42)*0.5},min(p.size.x,p.size.y-42)*0.46 }

press :: proc(at:panel.Point) {
    c,r:=dial()
    q:=(at-c)/r
    if at.y>=p.size.y-42 || q.x*q.x+q.y*q.y<0.04 { p.controls.enabled=!p.controls.enabled; return }
    if i,j,ok:=v.polar_hit(q,24,4,0.31,0.21,0.115); ok { p.controls.pattern[i] ~= 1<<uint(j) }
}

paint :: proc(b:v.Canvas) {
    c,r:=dial()
    for j in 0..<4 {
        radius:=r*(0.31+0.21*f32(j))
        a:=c+v.polar_point(0,48)*radius
        for i in 1..=48 {
            d:=c+v.polar_point(i,48)*radius
            v.segment(b,a.x,a.y,d.x,d.y,1,panel.TRACK)
            a=d
        }
        for col,i in p.controls.pattern {
            q:=c+v.polar_point(i,24)*radius
            on:=col&(1<<uint(j))!=0
            w:=f32(5 if on else 1.6)
            v.rect(b,q.x-w,q.y-w,2*w,2*w,panel.INK if on else 0xff80644b)
        }
    }
    beam:=c+v.polar_point(int(p.phase),audio.SWEEP_PERIOD)*r
    v.segment(b,c.x,c.y,beam.x,beam.y,2,panel.HOT)
    panel.button(&p,b,"Stop","Play")
}
