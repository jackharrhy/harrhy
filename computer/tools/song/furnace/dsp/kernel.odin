package chips

import vgm "../stream"
import s "../../../../sdk/odin/signal"
import a "../../../../sdk/odin/audio"

foreign import cores "support.o"
@(default_calling_convention="c")
foreign cores {
    rack_bytes :: proc()->u32 ---
    rack_reset :: proc(p:rawptr,sn,ay,ym,dmg:u32) ---
    rack_write :: proc(p:rawptr,cmd,addr,value:u32) ---
    rack_sample :: proc(p:rawptr,port:u32,out:^s.Stereo) ---
}

State :: struct {
    using performance:vgm.Stream,
    rack:rawptr,
    controls:a.Controls,
    gains:[3]s.Stereo,
}

emit :: proc(state:rawptr,port:int,cmd,addr,value:u8)->bool {
    rack_write(state,u32(cmd),u32(addr),u32(value))
    return true
}

kernel :: proc()->s.Kernel {
    return {state_bytes=size_of(State)+int(rack_bytes()),outputs=3,
            prepare=prepare,release=release,configure=configure,sample=sample}
}

rewind :: proc(v:^State) {
    v.time,v.next,v.at,v.ended=0,0,0,false
    rack_reset(v.rack,v.clocks[0],v.clocks[1],v.ym,v.clocks[2])
}

configure :: proc(f:^s.Frame,words:s.Words)->bool {
    v:=cast(^State)f.state
    c,ok:=a.decode_patch(words)
    if !ok {c={}}
    changed:=c.enabled!=v.controls.enabled
    if c.knobs.z!=v.controls.knobs.z || (changed && c.enabled && v.ended) {
        rewind(v)
        f.cursor=0
        changed=true
    }
    // The last three control words carry stereo gains in signed Q11.
    for &pair,i in v.gains {
        word:=words[2+i]
        pair=s.Stereo{f32(i16(word&65535)),f32(i16(word>>16))}*(f32(c.knobs.x)/204800)
    }
    v.controls=c
    return changed
}

sample :: proc(f:^s.Frame) {
    v:=cast(^State)f.state
    for &out in f.outputs {out={}}
    if !v.controls.enabled || v.ended {return}
    // Exact cumulative rate conversion. Never round a wait in isolation.
    for v.next*160<=v.time {
        if !vgm.advance(&v.performance,v.rack,emit) {v.ended=true;return}
        if v.ended {
            if v.controls.knobs.y==0 {return}
            carry:=v.time-v.next*160
            rewind(v)
            v.time=carry
        }
    }
    for &out,i in f.outputs {
        if !v.used[i] {continue}
        rack_sample(v.rack,u32(i),&out)
        out*=v.gains[i]
    }
    v.time+=147
    f.cursor=u32(v.time/160)
}
