// Device-independent faceplate for a cart. Controls are durable,
// meter data is a lossy read-only view of the chip's own sample clock.
package panel

import fe "computer:posix"
import "computer:draw"
import "computer:audio"
import binding "computer:controls"
import v "computer:vector"
import cp "computer:checkpoint"
import le "core:encoding/endian"

Point :: [2]f32
Style :: struct {
    paper, text, accent, track: u32,
    face: v.Face,
}
DEFAULT :: Style{0, 0, 0, 0, .Mono}
Panel :: struct {
    theme: v.Theme,
    style: Style,
    controls: audio.Controls,
    fields:[4]binding.Field,
    custom:[]binding.Field,
    on_apply:proc(),
    gesture:u32,
    size: Point,
    features:u32,
    phase:u32,
    reader:fe.Reader,
    dirty:bool,
    active:int,
    origin:Point,
    initial:f32,
    fonts:v.Fonts,
    face_data:[192*1024]byte,
    work:[16384]u64,
    encoded:[131072]byte,
}
fields := [?]cp.Field{{1,.U32,5,0}}

style_from_theme :: proc(t: ^v.Theme, face: v.Face = .Mono, accent: u32 = 0) -> Style {
    return Style{
        paper  = t.bg_win,
        text   = t.ink_primary,
        accent = accent if accent != 0 else t.signal_accent,
        track  = t.bg_control,
        face   = face,
    }
}

init :: proc(p:^Panel,h:fe.Host,defaults:audio.Controls,style:=DEFAULT) -> fe.Error {
    init_controls(p,h,defaults) or_return
    v.load_theme(&p.theme, h, true)
    p.style = style_from_theme(&p.theme, style.face, style.accent) if style.paper == 0 else style
    return .None
}

// Shader-only panels share the controls and checkpoint protocol without
// linking the vector renderer or requesting a theme mount.
init_controls :: proc(p:^Panel,h:fe.Host,defaults:audio.Controls) -> fe.Error {
    caps,err:=fe.display_caps(h)
    if err!=.None { return err }
    p.controls=defaults
    p.reader={}
    p.size={f32(caps.display_width),f32(caps.display_height)}
    p.features=caps.feature_bits
    p.fonts={}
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

FIELD_SCHEMA :: binding.SCHEMA

// Widget state and the signal processor have independent interfaces.
// Only pointer edits advance serials. A restore or a remote edit is silent.
read_controls :: proc(p:^Panel) {
    if p.fields[0].key==0 {
        p.fields={binding.toggle("enabled",false),binding.unit("knob1",0),
                  binding.unit("knob2",0),binding.unit("knob3",0)}
    }
    p.fields[0].value=u32(p.controls.enabled)
    for k,i in p.controls.knobs {p.fields[i+1].value=transmute(u32)(f32(k)/100)}
}

parameter :: proc(p:^Panel,index:u32)->u32 {
    if len(p.custom)>0 {return binding.parameter(p.custom,FIELD_SCHEMA,index)}
    if index==0 {read_controls(p)}
    return binding.parameter(p.fields[:],FIELD_SCHEMA,index)
}

begin_edit :: proc(p:^Panel,pressed:bool) {
    read_controls(p)
    if pressed {p.gesture+=1}
}

end_edit :: proc(p:^Panel) {
    binding.edit(&p.fields[0],p.gesture,u32(p.controls.enabled))
    for k,i in p.controls.knobs {
        binding.edit(&p.fields[i+1],p.gesture,transmute(u32)(f32(k)/100))
    }
}

// A named, constrained cart route, delivered only to the selected instance.
// Keep the cart's own pattern and phase while applying shared faceplate edits.
apply_route :: proc(p:^Panel, data:[]byte) {
    read_controls(p)
    if len(p.custom)>0 {
        if binding.apply(p.custom,data) {
            if p.on_apply!=nil {p.on_apply()}
            p.dirty=true
        }
        return
    }
    if binding.apply(p.fields[:],data) {
        p.controls.enabled=p.fields[0].value!=0
        for &k,i in p.controls.knobs {k=u8(transmute(f32)p.fields[i+1].value*100+0.5)}
        p.dirty=true
        return
    }
    if len(data)!=15 || string(data[:7])!="/panel/" {return}
    value:u32
    for digit in data[7:] {
        if digit>='0' && digit<='9' {value=value*16+u32(digit-'0')}
        else if digit>='a' && digit<='f' {value=value*16+10+u32(digit-'a')}
        else {return}
    }
    if value>>24>1 {return}
    decoded,ok:=audio.decode_patch({(value>>24)<<8,value&0xffffff,0,0,0})
    if !ok {return}
    p.controls.enabled,p.controls.knobs=decoded.enabled,decoded.knobs
    p.dirty=true
}

frame :: proc(p:^Panel,h:fe.Host,rx:[^]u8,n:u32,r:draw.Ring,
              press:proc(Point),paint:proc(v.Canvas),refresh:proc(fe.Host)=nil,
              gesture:proc(Point,u32,u32)=nil,restore:proc(fe.Host)=nil) -> fe.Error {
    for at:=u32(fe.RX_HEADER_BYTES); at<n; {
        ev:fe.Event
        fe.next_event(rx[:n],&at,&ev) or_return
        if ev.tag==.Intent && ev.u[0]==0 {
            data:=rx[ev.off:ev.off+ev.len]
            if restore!=nil && string(data)=="/panel/state" {restore(h)}
            else {apply_route(p,data)}
        }
        if ev.tag==.Viewport {
            p.size={f32(ev.u[0]),f32(ev.u[1])}
            p.dirty=true
        }
        if ev.tag!=.Pointer { continue }
        e:=fe.pointer(&ev)
        begin_edit(p,e.kind==1 && e.buttons&1!=0)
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
        if gesture!=nil {gesture(at_pointer,u32(e.kind),u32(e.buttons))}
        end_edit(p)
    }
    if refresh!=nil && p.controls.enabled { refresh(h) }
    if !p.dirty || min(p.size.x,p.size.y)<1 { return .None }
    if !p.fonts.ready {
        if !v.load_face(&p.fonts,h,p.style.face,p.face_data[:]) {return .Invalid}
    }
    b:=v.begin(p.work[:],u32(p.size.x),u32(p.size.y),v.paper(&p.theme),{2048,256,0,1})
    if b==nil { return .No_Memory }
    v.rect(b,0,0,p.size.x,p.size.y,p.style.paper)
    paint(b)
    v.submit(r,b,p.encoded[:],.Graphite,p.features,&p.fonts) or_return
    p.dirty=false
    return .None
}

label :: proc(p:^Panel,b:v.Canvas,c:Point,s:string,ink:u32=0) {
    h:=clamp(p.size.x*0.05,10,15)
    face:=p.style.face
    v.run(b,&p.fonts,face,h,c.x-v.measure(&p.fonts,face,h,s)*0.5,c.y+h*0.32,s,p.style.text if ink==0 else ink)
}

button :: proc(p:^Panel,b:v.Canvas,on,off:string) {
    c:=Point{p.size.x*0.5,p.size.y-23}
    v.rect(b,12,c.y-14,p.size.x-24,28,p.style.track)
    label(p,b,c,on if p.controls.enabled else off,p.style.accent)
}

// Use one set of positions for both painting and hit testing.
Dial :: struct { center:Point, radius:f32, name:string }

grab :: proc(p:^Panel,at:Point,layout:[]Dial) -> bool {
    for d,j in layout {
        if j>=len(p.controls.knobs) {break}
        if abs(at.x-d.center.x)<d.radius+8 && abs(at.y-d.center.y)<d.radius+12 {
            p.active=j
            p.initial=f32(p.controls.knobs[j])*0.01
            return true
        }
    }
    return false
}

dial :: proc(p:^Panel,j,count:int,y:f32) -> (Point,f32) {
    return {p.size.x*(f32(j)+0.5)/f32(count),y},min(26,p.size.x/(3*f32(count)),(p.size.y-94)*0.48)
}

select :: proc(p:^Panel,at:Point,count:int,y:f32) {
    if at.y>=p.size.y-42 { p.controls.enabled=!p.controls.enabled; return }
    layout:[len(p.controls.knobs)]Dial
    if count<1 || count>len(layout) {return}
    for j in 0..<count { layout[j].center,layout[j].radius=dial(p,j,count,y) }
    grab(p,at,layout[:count])
}

dials :: proc(p:^Panel,b:v.Canvas,names:[]string,y:f32,scale:proc(int,int)->(int,string)=nil) {
    layout:[len(p.controls.knobs)]Dial
    if len(names)>len(layout) {return}
    for name,j in names {
        c,r:=dial(p,j,len(names),y)
        layout[j]={c,r,name}
    }
    paint_dials(p,b,layout[:len(names)],scale)
}

paint_dials :: proc(p:^Panel,b:v.Canvas,layout:[]Dial,scale:proc(int,int)->(int,string)=nil) {
    for d,j in layout {
        if j>=len(p.controls.knobs) {break}
        c,r,name:=d.center,d.radius,d.name
        value:=int(p.controls.knobs[j])
        v.knob(b,c,r,f32(value)*0.01,p.style.accent,p.style.track)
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
        label(p,b,c+Point{0,r+17},string(buf[end:6+n]),p.style.accent)
    }
}

// Read only the latest cursor. The DSP clock never depends on repainting.
monitor :: proc(p:^Panel,h:fe.Host) {
    bytes:[fe.PAGE_HEADER+4]u8
    if data,ok:=fe.read_record(h,"/mnt/pin/monitor",&p.reader,bytes[:]); ok {
        next,_:=le.get_u32(data,.Little)
        if next!=p.phase {p.phase=next; p.dirty=true}
    }
}

// Three fixed digits keep narrow channel labels aligned while stepping.
numbered :: proc(buf:[]byte,prefix:string,value:int,suffix:string)->string {
    if len(buf)<len(prefix)+3+len(suffix) {return ""}
    at:=copy(buf,prefix)
    for power in ([3]int{100,10,1}) {
        buf[at]='0'+u8(value/power%10)
        at+=1
    }
    at+=copy(buf[at:],suffix)
    return string(buf[:at])
}
