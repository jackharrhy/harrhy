// Device-independent faceplate for a cart. Controls are durable,
// meter data is a lossy read-only view of the chip's own sample clock.
package panel

import fe "computer:posix"
import "computer:draw"
import "computer:audio"
import v "computer:vector"
import cp "computer:checkpoint"
import le "core:encoding/endian"

Point :: [2]f32
Panel :: struct {
    controls: audio.Controls,
    size: Point,
    features:u32,
    phase:u32,
    dirty:bool,
    active:int,
    origin:Point,
    initial:f32,
    fonts:v.Fonts,
    work:[16384]u64,
    encoded:[131072]byte,
}
fields := [?]cp.Field{{1,.U32,5,0}}
INK :: 0xffeadc9c
HOT :: 0xff64bcff
TRACK :: 0xff554232
PAPER :: 0xff1e1711

init :: proc(p:^Panel,h:fe.Host,defaults:audio.Controls) -> fe.Error {
    caps,err:=fe.display_caps(h)
    if err!=.None { return err }
    p.controls=defaults
    p.size={f32(caps.display_width),f32(caps.display_height)}
    p.features=caps.feature_bits
    p.dirty=true
    p.active=-1
    saved:[20]u8
    if cp.load(h,&fields,&saved)>0 {
        words:[5]u32
        for &word,i in words { word,_=le.get_u32(saved[4*i:],.Little) }
        if controls,ok:=audio.decode_patch(words); ok {
            p.controls=controls
        }
    }
    return .None
}

save :: proc(p:^Panel,out:[^]u8,cap:u32) -> i32 {
    data:[20]u8
    for i in 0..<5 { le.put_u32(data[i*4:],.Little,audio.instruction(p.controls,u32(i))) }
    return cp.save(out,cap,fields[:],data[:])
}

frame :: proc(p:^Panel,h:fe.Host,rx:[^]u8,n:u32,r:draw.Ring,
              press:proc(Point),paint:proc(v.Canvas),refresh:proc(fe.Host)=nil) -> fe.Error {
    for at:=u32(fe.RX_HEADER_BYTES); at<n; {
        ev:fe.Event
        fe.next_event(rx[:n],&at,&ev) or_return
        if ev.tag==.Viewport {
            p.size={f32(ev.u[0]),f32(ev.u[1])}
            p.dirty=true
        }
        if ev.tag!=.Pointer { continue }
        e:=fe.pointer(&ev)
        at_pointer:=Point{e.x,e.y}
        if e.kind==1 && e.buttons&1!=0 {
            p.origin=at_pointer
            p.active=-1
            press(at_pointer)
            p.dirty=true
        } else if p.active>=0 {
            d:=at_pointer-p.origin
            p.controls.knobs[p.active]=u8(v.dial_value(p.initial,d.x,d.y,150)*100+0.5)
            p.dirty=true
            if e.buttons&1==0 { p.active=-1 }
        }
    }
    if refresh!=nil && p.controls.enabled { refresh(h) }
    if !p.dirty || min(p.size.x,p.size.y)<1 { return .None }
    b:=v.begin(p.work[:],u32(p.size.x),u32(p.size.y),.Graphite,{2048,256,0,1})
    if b==nil { return .No_Memory }
    v.rect(b,0,0,p.size.x,p.size.y,PAPER)
    paint(b)
    v.submit(r,b,p.encoded[:],.Graphite,p.features) or_return
    p.dirty=false
    return .None
}

label :: proc(p:^Panel,b:v.Canvas,c:Point,s:string,ink:u32=INK) {
    h:=clamp(p.size.x*0.05,10,15)
    v.run(b,&p.fonts,.Mono,h,c.x-v.measure(&p.fonts,.Mono,h,s)*0.5,c.y+h*0.32,s,ink)
}

button :: proc(p:^Panel,b:v.Canvas,on,off:string) {
    c:=Point{p.size.x*0.5,p.size.y-23}
    v.rect(b,12,c.y-14,p.size.x-24,28,TRACK)
    label(p,b,c,on if p.controls.enabled else off,HOT)
}

dial :: proc(p:^Panel,j,count:int,y:f32) -> (Point,f32) {
    return {p.size.x*(f32(j)+0.5)/f32(count),y},min(26,p.size.x/(3*f32(count)),(p.size.y-94)*0.48)
}

select :: proc(p:^Panel,at:Point,count:int,y:f32) {
    if at.y>=p.size.y-42 { p.controls.enabled=!p.controls.enabled; return }
    for j in 0..<count {
        c,r:=dial(p,j,count,y)
        if abs(at.x-c.x)<r+9 && abs(at.y-c.y)<r+19 {
            p.active=j
            p.initial=f32(p.controls.knobs[j])*0.01
        }
    }
}

dials :: proc(p:^Panel,b:v.Canvas,names:[]string,y:f32,scale:proc(int,int)->(int,string)=nil) {
    for name,j in names {
        c,r:=dial(p,j,len(names),y)
        value:=int(p.controls.knobs[j])
        v.knob(b,c,r,f32(value)*0.01,HOT,TRACK)
        label(p,b,c-Point{0,r+16},name)
        unit:="%"
        if scale!=nil { value,unit=scale(j,value) }
        buf:[12]byte
        end:=6
        for {
            end-=1
            buf[end]=u8(value%10)+'0'
            value/=10
            if value==0 { break }
        }
        n:=copy(buf[6:],unit)
        label(p,b,c+Point{0,r+17},string(buf[end:6+n]),HOT)
    }
}
