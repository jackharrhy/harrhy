package oscilloscope

import fe "computer:posix"
import "computer:draw"
import "computer:panel"
import "computer:audio"
import v "computer:vector"
import "computer:spectrum"
import "core:math"

p:panel.Panel
@(export)
fe_cart_init :: proc "c"(h:fe.Host) -> fe.Error {
    context=fe.guest_context()
    return panel.init(&p,h,{enabled=true,knobs={50,65,0}},{
        0xff221512,0xffefdecd,0xff61cff9,0xff412e28,.Mono,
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
    frame_dt=dt
    return panel.frame(&p,h,rx,n,r,press,paint,refresh)
}

peak:f32
frame_dt:u32
levels:spectrum.Bins
analysis:spectrum.Analysis
trace:[12000][2]f32
buffer:[4+4*len(trace)]u8
refresh :: proc(h:fe.Host) {
    data,err:=fe.read_file(h,"/mnt/pin/monitor",buffer[:])
    if err!=nil || len(data)!=len(buffer) { return }
    peak=max(0.01,spectrum.unpack(data,trace[:]))
    if p.controls.knobs.z!=0 {
        // Release 60 dB/s between transients, independently of frame rate.
        analyse(math.pow(f32(0.001),f32(frame_dt)/300))
    } else {levels={}}
    p.dirty=true
}
analyse :: proc(release:f32) {
    spectrum.update(&analysis,trace[:])
    for &level,i in levels { level=max(analysis.bins[i],level*release) }
}
press :: proc(at:panel.Point) {
    if at.y<p.size.y-152 {
        p.controls.knobs.z=1 if p.controls.knobs.z==0 else 0
        if !p.controls.enabled && p.controls.knobs.z!=0 {analyse(0)}
        return
    }
    panel.select(&p,at,2,p.size.y-102)
}
paint :: proc(b:v.Canvas) {
    fft:=p.controls.knobs.z!=0
    names:=[2]string{"Zoom","Span"}
    if fft {names={"Gain","Range"}}
    panel.dials(&p,b,names[:],p.size.y-102)
    panel.button(&p,b,"Hold","Resume")
    h:=max(0,(p.size.y-194)*0.5)
    v.rect(b,8,6,p.size.x-16,2*h+28,0xff110b08)
    panel.label(&p,b,{p.size.x*0.5,19},"FREQUENCY  /  dB" if fft else "STEREO  /  TIME")
    for i in 1..<8 {v.rect(b,10+(p.size.x-20)*f32(i)/8,30,1,2*h,p.style.track)}
    if fft {
        bands:=24+int(p.controls.knobs.y)*40/100
        w:=(p.size.x-20)/f32(bands)
        gain:=0.1+f32(p.controls.knobs.x)*0.14
        for level,i in levels[:bands] {
            height:=spectrum.db_height(level*gain)*2*h
            x:=10+w*f32(i)
            v.rect(b,x,30+2*h-height,max(1,w-1),height,0xffcf8a66)
            v.rect(b,x,29+2*h-height,max(1,w-1),2,p.style.accent)
        }
        return
    }
    // Share remaining vector instances equally. Preserve the entire time
    // window and bucket its extrema even on very wide displays.
    columns:=(int(v.space(b))-2)/2
    if h>0 && columns>0 {
        for ch in 0..<2 {
            y:=f32(30)+f32(ch)*h
            v.rect(b,10,y+h*0.5,p.size.x-20,1,panel.TRACK)
            v.trace(b,{10,y,p.size.x-20,h-2},trace[:],0,ch,240+int(p.controls.knobs.y)*117,
                    (0.1+f32(p.controls.knobs.x)*0.014)/max(peak,0.01),panel.INK if ch==0 else panel.HOT,columns)
        }
    }
}
