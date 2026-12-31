package chipscore

import fe "computer:posix"
import "computer:draw"
import "computer:panel"
import "computer:audio"
import v "computer:vector"
import le "core:encoding/endian"
import "core:strings"

p:panel.Panel
info:[256]byte
lines:[5]string
total:u32
levels:[3]u32le

@(export)
fe_cart_init :: proc "c"(h:fe.Host)->fe.Error {
    context=fe.guest_context()
    err:=panel.init(&p,h,{knobs={75,100,0}}, {0xff211c19,0xffe9e7e2,0xffaceb72,0xff3c3430,.Mono})
    if err!=.None {return err}
    p.controls.enabled=false
    header:[28]byte
    data,why:=fe.read_at(h,"dsp.data",0,header[:])
    if why!=.None || len(data)!=len(header) || string(data[:4])!="Vgm " {return .Invalid}
    total,_=le.get_u32(data[24:],.Little)
    mix,problem:=fe.read_at(h,"levels.bin",0,(cast(^[12]byte)&levels)[:])
    if problem!=.None || len(mix)!=12 {return .Invalid}
    text,issue:=fe.read_at(h,"title.txt",0,info[:])
    if issue!=.None || total==0 {return .Invalid}
    input:=string(text)
    for &line in lines {line,_,input=strings.partition(input,"\n")}
    return .None
}

@(export)
fe_cart_destroy :: proc "c"() {}
@(export)
fe_cart_parameter :: proc "c"(schema,index:u32)->u32 {
    context=fe.guest_context()
    if schema==panel.FIELD_SCHEMA {return panel.parameter(&p,index)}
    if schema!=audio.PATCH_SCHEMA {return 0}
    if index>=2 && index<5 {
        bus:=index-2
        return u32(levels[bus]) if p.controls.pattern[bus]==0 else 0
    }
    return audio.instruction(p.controls,index)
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
refresh :: proc(h:fe.Host) {
    panel.monitor(&p,h)
    if p.phase>=total && p.controls.knobs.y==0 {p.controls.enabled=false}
}
press :: proc(at:panel.Point) {
    if at.y<p.size.y-54 {
        for i in 0..<3 {
            if len(lines[i+2])>0 && abs(at.y-bus_y(i))<15 {
                p.controls.pattern[i]=1 if p.controls.pattern[i]==0 else 0
                return
            }
        }
        return
    }
    if at.x<p.size.x*0.28 {
        p.controls.enabled=false
        p.controls.knobs.z=(p.controls.knobs.z+1)%101
        p.phase=0
    } else if at.x<p.size.x*0.56 {
        p.controls.knobs.y=100-p.controls.knobs.y
    } else {
        p.controls.enabled=!p.controls.enabled
        if p.phase>=total {p.phase=0}
    }
}
stamp :: proc(t:u32)->[5]byte {
    sec:=t/44100
    return {'0'+u8(sec/600%10),'0'+u8(sec/60%10),':','0'+u8(sec/10%6),'0'+u8(sec%10)}
}
bus_y :: proc(i:int)->f32 {return 88+f32(i)*(p.size.y-190)/3}
paint :: proc(b:v.Canvas) {
    w,h:=p.size.x,p.size.y
    if w<160 || h<176 {panel.label(&p,b,p.size/2,"Chip score");return}
    paper,ink,hot,track:=p.style.paper,p.style.text,p.style.accent,p.style.track
    panel.label(&p,b,{w/2,26},lines[0],ink)
    panel.label(&p,b,{w/2,52},lines[1],hot)
    for i in 0..<3 {
        if len(lines[i+2])>0 {
            y:=bus_y(i)
            muted:=p.controls.pattern[i]!=0
            v.rect(b,12,y-14,w-24,28,track)
            panel.label(&p,b,{w*0.4,y},lines[i+2],ink)
            panel.label(&p,b,{w*0.83,y},"Muted" if muted else "On",ink if muted else hot)
        }
    }
    t,d:=stamp(p.phase),stamp(total)
    panel.label(&p,b,{50,h-84},string(t[:]),hot)
    panel.label(&p,b,{w-50,h-84},string(d[:]),ink)
    v.rect(b,12,h-64,w-24,5,track)
    v.rect(b,12,h-64,(w-24)*min(1,f32(p.phase)/f32(total)),5,hot)
    for label,i in ([3]string{"Stop","Loop","Pause" if p.controls.enabled else "Play"}) {
        x:=w*0.28*f32(i)
        a:=w*(0.44 if i==2 else 0.28)
        v.rect(b,x+5,h-47,a-10,38,hot if i==2 else track)
        panel.label(&p,b,{x+a/2,h-29},label,paper if i==2 else (hot if i==1 && p.controls.knobs.y!=0 else ink))
    }
}
