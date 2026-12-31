package pigment

import "computer:draw"
import "computer:pins"
import cp "computer:checkpoint"
import le "core:encoding/endian"
import fe "computer:posix"

size: [2]f32
hue, saturation, value: f32
dirty: bool

@(export)
fe_cart_init :: proc "c" (host: fe.Host) -> fe.Error {
    context = fe.guest_context()
    caps,err := fe.display_caps(host)
    size = {f32(caps.display_width),f32(caps.display_height)}
    hue,saturation,value,dirty = 0.56,0.49,0.71,true
    saved: [12]u8
    if cp.load(host,&fields,&saved)>0 {
        v: [3]f32
        for &n,i in v { n,_ = le.get_f32(saved[4*i:],.Little) }
        if v.x>=0 && v.x<=1 && v.y>=0 && v.y<=1 && v.z>=0.02 && v.z<=1 { hue,saturation,value = v.x,v.y,v.z }
    }
    return err
}

@(export)
fe_cart_destroy :: proc "c" () {}

@(export)
fe_cart_tick :: proc "c" (host: fe.Host, rx: [^]u8, n: u32, tx: [^]u8, capacity: u32) -> i32 {
    return draw.tick(host,rx,n,tx,capacity,frame)
}


frame :: proc "contextless" (host: fe.Host, rx: [^]u8, n, dt: u32, r: draw.Ring) -> fe.Error {
    context = fe.guest_context()
    for cursor := u32(fe.RX_HEADER_BYTES); cursor < n; {
        ev: fe.Event
        fe.next_event(rx[:n],&cursor,&ev) or_return
        if ev.tag == .Viewport { size = {f32(ev.u[0]),f32(ev.u[1])} }
        if ev.tag != .Pointer { continue }
        p := fe.pointer(&ev)
        if p.buttons&1 != 0 && min(size.x,size.y)>0 {
            hue = clamp(p.x/size.x,0,1)
            saturation = clamp(p.y/(size.y*0.75),0,1)
            dirty = true
        }
        if p.wheel_y != 0 { value = clamp(value+p.wheel_y*0.04,0.02,1); dirty = true }
    }
    if !dirty { return .None }
    W :: 256
    H :: 160
    space,_ := draw.tail(r)
    packet,pixels := draw.texture_packet(space,1,W,H)
    if len(pixels)!=4*W*H { return .Overflow }
    selected := pins.swatch(hue,saturation,value)
    for y in 0..<H {
        for x in 0..<W {
            c := selected
            if y<120 {
                c = pins.swatch(f32(x)/W,f32(y)/120,value)
                dx,dy := f32(x)-hue*W,f32(y)-saturation*120
                d := dx*dx+dy*dy
                if d>=12 && d<=36 { c = {255,255,255,255} if d<25 else {0,0,0,255} }
            }
            copy(pixels[4*(y*W+x):],c[:])
        }
    }
    draw.submit(r,.Texture,packet) or_return
    dirty = false
    return .None
}

fields := [?]cp.Field{{1,.F32,3,0}}

@(export)
fe_cart_checkpoint :: proc "c" (out: [^]u8, capacity: u32) -> i32 {
    context = fe.guest_context()
    payload: [12]u8
    for n,i in ([3]f32{hue,saturation,value}) { le.put_f32(payload[4*i:],.Little,n) }
    return cp.save(out,capacity,fields[:],payload[:])
}

@(export)
fe_cart_parameter :: proc "c" (schema,index:u32) -> u32 {
    context = fe.guest_context()
    if schema!=pins.RGB || index!=0 { return 0 }
    return pins.VALID | pins.rgb24(pins.swatch(hue,saturation,value))
}
