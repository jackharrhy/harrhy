package deck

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
    err:=panel.init(&p,h,{knobs={70,100,0}})
    p.controls.enabled=false // restoring a patch never starts playback
    if err!=.None {return err}
    data,read_err:=fe.read_at(h,"dsp.data",0,header[:])
    if read_err!=.None || len(data)<len(header) || string(data[:4])!="FBS1" {return .Invalid}
    return .None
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

refresh :: proc(h:fe.Host) {
    bytes:[4]u8
    if data,err:=fe.read_file(h,"/mnt/pin/monitor",bytes[:]); err==nil && len(data)==4 {
        p.phase,_=le.get_u32(data,.Little)
        p.dirty=true
    }
}

header:[96]byte

press :: proc(at:panel.Point) {
    if at.y>=p.size.y-48 {
        if at.x<p.size.x*0.30 {
            p.controls.enabled=false
            p.controls.pattern[0]=(p.controls.pattern[0]+1)&15
            p.phase=0
        } else {p.controls.enabled=!p.controls.enabled}
    } else if at.y>=p.size.y-92 {
        if at.x<p.size.x*0.33 {p.controls.knobs.y=100-p.controls.knobs.y}
        else {
            p.controls.knobs.x=u8(100*clamp((at.x-p.size.x*0.4)/(p.size.x*0.55),0,1))
            p.active=0
            p.initial=f32(p.controls.knobs.x)/100
        }
    }
}

digits :: proc(b:v.Canvas,x,y:f32, value:u32, count:int) {
    buf:[10]byte
    n:=value
    for i in 0..<count {buf[count-1-i]='0'+u8(n%10);n/=10}
    panel.label(&p,b,{x,y},string(buf[:count]),p.style.text)
}

paint :: proc(b:v.Canvas) {
    w,h:=p.size.x,p.size.y
    if w<120 || h<120 {panel.label(&p,b,{w/2,h/2},"Song",p.style.accent);return}
    panel.label(&p,b,{w/2,22},string(header[20:36]),p.style.text)
    bottom:=h-100
    v.rect(b,12,42,w-24,max(0,bottom-42),v.surface_well(&p.theme))
    if bottom>104 {
        for label,i in ([3]string{"ORDER","ROW","TRACKS"}) {
            x:=w*(f32(i)+0.5)/3
            panel.label(&p,b,{x,62},label,p.style.accent)
            digits(b,x,87,([3]u32{p.phase>>16,p.phase&65535,u32(header[12])})[i],3)
        }
        count:=u32(header[40])|u32(header[41])<<8
        if bottom>132 && count>0 {
            v.rect(b,24,bottom-22,w-48,4,p.style.track)
            v.rect(b,24,bottom-22,(w-48)*min(1,f32((p.phase>>16)+1)/f32(count)),4,p.style.accent)
        }
    }
    panel.label(&p,b,{w*0.17,h-70},"Loop",p.style.accent if p.controls.knobs.y!=0 else p.style.text)
    v.rect(b,w*0.4,h-73,w*0.55,6,p.style.track)
    v.rect(b,w*0.4,h-73,w*0.55*f32(p.controls.knobs.x)/100,6,p.style.text)
    v.rect(b,12,h-44,w*0.3-16,32,p.style.track)
    panel.label(&p,b,{w*0.15+4,h-28},"Stop")
    v.rect(b,w*0.3+4,h-44,w*0.7-16,32,p.style.accent)
    panel.label(&p,b,{w*0.65-4,h-28},"Pause" if p.controls.enabled else "Play",p.style.paper)
}
