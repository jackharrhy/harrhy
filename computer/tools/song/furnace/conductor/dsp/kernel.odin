package conductor

import s "../../../../../sdk/odin/signal"
import a "../../../../../sdk/odin/audio"
import vgm "../../stream"

OUTPUTS :: #config(SIGNAL_OUTPUTS,3)
#assert(OUTPUTS>0 && OUTPUTS<=3)

// The hardware index identifies the VGM command set. Only declared chips
// receive output sockets, ordered by their hardware index.
socket :: proc(v:^State,port:int)->int {
    when OUTPUTS==3 {return port}
    else {
        index:=0
        for clock in v.score.clocks[:port] {if clock!=0 {index+=1}}
        return index
    }
}

State :: struct {
    score:vgm.Stream,
    controls:a.Controls,
    gains:[3]s.Stereo,
    reset:bool,
    buses:[^]s.Register_Block,
    offset:int,
}

kernel :: proc()->s.Kernel {
    return {state_bytes=size_of(State),outputs=OUTPUTS,prepare=prepare,release=release,
            configure=configure,block=block}
}

rewind :: proc(v:^State) {
    v.score.time,v.score.next,v.score.at,v.score.ended=0,0,0,false
    v.reset=true
}

configure :: proc(f:^s.Frame,words:s.Words)->bool {
    v:=cast(^State)f.state
    c,ok:=a.decode_patch(words)
    if !ok {c={}}
    changed:=c.enabled!=v.controls.enabled
    if c.knobs.z!=v.controls.knobs.z || (changed && c.enabled && v.score.ended) {
        rewind(v)
        f.cursor=0
        changed=true
    }
    for &pair,i in v.gains {
        word:=words[2+i]
        pair=s.Stereo{f32(i16(word&65535)),f32(i16(word>>16))}*(f32(c.knobs.x)/204800)
    }
    v.controls=c
    return changed
}

emit :: proc(state:rawptr,port:int,cmd,addr,value:u8)->bool {
    v:=cast(^State)state
    // The SN76489 has a serial data port and a separate Game Gear stereo port.
    return s.register_push(&v.buses[socket(v,port)],v.offset,1 if cmd==0x4f else int(addr),int(value))
}

block :: proc(f:^s.Frame,planes:[^]s.Stereo,n:int) {
    v:=cast(^State)f.state
    q:=&v.score
    v.buses=cast([^]s.Register_Block)planes
    for clock,i in q.clocks {
        when OUTPUTS<3 {if clock==0 {continue}}
        family:=([3]int{1,3 if q.ym==16 else 2,4})[i]
        v.buses[socket(v,i)]={magic=s.REGISTER_MAGIC if q.used[i] else 0,family=f32(family),
                    clock=f32(clock),gain=v.gains[i]}
    }
    if !v.controls.enabled || q.ended {return}
    for i in 0..<n {
        v.offset=i
        for q.next*160<=q.time {
            if v.reset {
                for j in 0..<OUTPUTS {if !s.register_push(&v.buses[j],i,s.REGISTER_RESET,0) {return}}
                v.reset=false
            }
            if !vgm.advance(q,v,emit) {q.ended=true;return}
            if q.ended {
                if v.controls.knobs.y==0 {
                    // End-of-stream can carry final key-offs without a
                    // following frame. Never invalidate the preceding audio.
                    for j in 0..<OUTPUTS {
                        b:=&v.buses[j]
                        for b.count>0 && int(b.writes[int(b.count)-1])>>16==i {b.count-=1}
                    }
                    return
                }
                carry:=q.time-q.next*160
                rewind(v)
                q.time=carry
            }
        }
        q.time+=147
        for j in 0..<OUTPUTS {v.buses[j].frames=f32(i+1)}
        f.cursor=u32(q.time/160)
    }
}
