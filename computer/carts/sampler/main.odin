package sampler

import fe "computer:posix"
import "computer:draw"
import "computer:panel"
import "computer:audio"
import "computer:signal"
import "computer:spectrum"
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
    if index==0 {return audio.instruction(p.controls,index)|signal.RETURN_RECEIVER}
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


press :: proc(at:panel.Point) {
    if at.y<48 {
        i:=int(p.controls.knobs.x)+100*int(p.controls.knobs.y)
        i=clamp(i+(1 if at.x>p.size.x/2 else -1),0,254)
        p.controls.knobs.x,p.controls.knobs.y=u8(i%100),u8(i/100)
        return
    }
    if at.y<p.size.y-42 {p.controls.knobs.z=u8(clamp(at.x/p.size.x,0,1)*100)}
    else {p.controls.enabled=!p.controls.enabled}
}
trace:[signal.SCOPE_POINTS][2]f32
buffer:[fe.PAGE_HEADER+4+4*len(trace)]u8
refresh :: proc(h:fe.Host) {
    data,ok:=fe.read_record(h,"/mnt/pin/monitor",&p.reader,buffer[:])
    if !ok {return}
    _=spectrum.unpack(data,trace[:])
    p.dirty=true
}
paint :: proc(b:v.Canvas) {
    buf:[64]byte
    number:=1+int(p.controls.knobs.x)+100*int(p.controls.knobs.y)
    mid:=p.size.x*0.5
    panel.label(&p,b,{mid,23},panel.numbered(buf[:],"<     Slot ",number,"     >"))
    h:=max(8,p.size.y-130)
    v.rect(b,10,44,p.size.x-20,h,v.surface_well(&p.theme))
    v.rect(b,10,44+h*0.5,p.size.x-20,1,p.style.track)
    if p.controls.enabled {v.trace(b,{10,44,p.size.x-20,h},trace[:],0,0,len(trace),2.5,p.style.accent,256)}
    v.rect(b,10,h+52,p.size.x-20,4,p.style.track)
    v.rect(b,10,h+52,(p.size.x-20)*f32(p.controls.knobs.z)/100,4,p.style.accent)
    panel.label(&p,b,{mid,h+70},panel.numbered(buf[:],"Level ",2*int(p.controls.knobs.z),"%"))
    panel.button(&p,b,"Mute","Unmute")
}
