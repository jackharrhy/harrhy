package oscilloscope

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
    return panel.init(&p,h,{enabled=true,knobs={50,65,0}})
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

peak:f32
trace:[12000][2]f32
buffer:[4+4*len(trace)]u8
refresh :: proc(h:fe.Host) {
    data,err:=fe.read_file(h,"/mnt/pin/monitor",buffer[:])
    if err!=nil || len(data)!=len(buffer) { return }
    peak=0.01
    for &pair,i in trace {
        a,_:=le.get_u32(data[4+i*4:],.Little)
        pair={f32(i16(a))/32767,f32(i16(a>>16))/32767}
        peak=max(peak,abs(pair.x),abs(pair.y))
    }
    p.dirty=true
}
press :: proc(at:panel.Point) { panel.select(&p,at,2,p.size.y-102) }
paint :: proc(b:v.Canvas) {
    panel.dials(&p,b,[]string{"Zoom","Span"},p.size.y-102)
    panel.button(&p,b,"Hold","Resume")
    h:=max(0,(p.size.y-176)*0.5)
    // Share remaining vector instances equally. Preserve the entire time
    // window and bucket its extrema even on very wide displays.
    columns:=(int(v.space(b))-2)/2
    if h>0 && columns>0 {
        for ch in 0..<2 {
            y:=f32(10)+f32(ch)*h
            v.rect(b,10,y+h*0.5,p.size.x-20,1,panel.TRACK)
            v.trace(b,{10,y,p.size.x-20,h-2},trace[:],0,ch,240+int(p.controls.knobs.y)*117,
                    (0.1+f32(p.controls.knobs.x)*0.014)/max(peak,0.01),panel.INK if ch==0 else panel.HOT,columns)
        }
    }
}
