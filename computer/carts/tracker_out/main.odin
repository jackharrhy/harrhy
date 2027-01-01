package tracker_out

import fe "computer:posix"
import "computer:audio"
import "computer:draw"
import "computer:panel"
import "computer:checkpoint"
import v "computer:vector"
import le "core:encoding/endian"

foreign import memory "footbag.o"
foreign memory {
    fe_wasm_arena :: proc "c"(bytes:u32)->rawptr ---
}

p:panel.Panel
asset:[]byte
revision,row:u32
fields:=[?]checkpoint.Field{{1,.Bytes,1,0}}

@(export)
fe_cart_init :: proc "c"(h:fe.Host) -> fe.Error {
    context=fe.guest_context()
    asset=nil
    revision,row=1,0
    return panel.init(&p,h,{}, {0xff221512,0xffefdecd,0xff61cff9,0xff412e28,.Mono})
}

@(export)
fe_cart_destroy :: proc "c"() {}

@(export)
fe_cart_parameter :: proc "c"(schema,index:u32) -> u32 {
    context=fe.guest_context()
    if schema!=audio.PATCH_SCHEMA {return 0}
    switch index {
    case 0: return audio.CHECKPOINT_ASSET | u32(p.controls.enabled)<<8
    case 2: return revision
    case 3: return u32(p.controls.knobs.x)
    }
    return 0
}

@(export)
fe_cart_checkpoint :: proc "c"(out:[^]u8,cap:u32) -> i32 {
    context=fe.guest_context()
    // Silence before the first score arrives. Transport never auto-starts.
    if len(asset)==0 {
        n:=checkpoint.begin_array(out,cap,1,1,fields[:])
        if n>0 {out[n-1]=0}
        return n
    }
    if cap<u32(len(asset)) || out==nil {return i32(fe.Error.Overflow)}
    copy(out[:cap],asset)
    return i32(len(asset))
}

load :: proc(h:fe.Host) {
    size,err:=fe.file_size(h,"mnt/pin/shared.fgs1")
    if err!=nil || size<audio.TRACKER_HEADER+20 || size>0x3fffffff {return}
    offset:=max(size,u32(len(asset)))
    base:=cast([^]byte)fe_wasm_arena(offset+size)
    if base==nil {return}
    data,e:=fe.read_file(h,"mnt/pin/shared.fgs1",base[offset:][:size])
    if e!=nil || len(data)!=int(size) || !checkpoint.valid(data) ||
        string(data[audio.TRACKER_HEADER:][:4])!="FMC2" || string(data)==string(asset) {return}
    asset=base[:size]
    copy(asset,data)
    revision+=1
    row=0
    p.dirty=true
}

@(export)
fe_cart_tick :: proc "c"(h:fe.Host,rx:[^]u8,n:u32,tx:[^]u8,cap:u32) -> i32 {
    return draw.tick(h,rx,n,tx,cap,frame)
}

frame :: proc "contextless"(h:fe.Host,rx:[^]u8,n,dt:u32,r:draw.Ring) -> fe.Error {
    context=fe.guest_context()
    return panel.frame(&p,h,rx,n,r,press,paint,refresh,nil,load)
}

press :: proc(_:panel.Point) {}

refresh :: proc(h:fe.Host) {
    bytes:[fe.PAGE_HEADER+4]u8
    if data,ok:=fe.read_record(h,"mnt/pin/monitor",&p.reader,bytes[:]); ok {
        next:=le.unchecked_get_u32le(data)%64
        if next!=row {row,p.dirty=next,true}
    }
}

paint :: proc(b:v.Canvas) {
    x,y:=p.size.x/2,p.size.y/2
    panel.label(&p,b,{x,y-21},"STEREO   /   48 kHz")
    w:=(p.size.x-24)/16
    for i in 0..<16 {
        on:=p.controls.enabled && row%16==u32(i)
        v.rect(b,12+f32(i)*w,y-3,w-2,10,p.style.accent if on else p.style.track)
    }
    label:="Playing" if p.controls.enabled else "Stopped"
    panel.label(&p,b,{x,y+26},"Open Tracker" if len(asset)==0 else label,p.style.accent)
}
