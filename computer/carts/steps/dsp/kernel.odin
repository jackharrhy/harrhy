package steps_dsp

import s "../../../sdk/odin/signal"
import binding "../../../sdk/odin/controls"

State :: struct {
    banks:[binding.BANKS][4]u32,
    cue:u32,
}

kernel :: proc()->s.Kernel {
    return {state_bytes=size_of(State),inputs=1,outputs=4,prepare=prepare,release=release,
            configure=configure,sample=sample}
}
configure :: proc(f:^s.Frame,w:s.Words)->bool {
    v:=cast(^State)f.state
    v.cue=w[3]
    return false
}
sample :: proc(f:^s.Frame) {
    v:=cast(^State)f.state
    index,phase,run:=s.step(s.input(f))
    step:=index%16
    bank:=binding.playing(v.cue,u32(index/16)%binding.BARS)
    cursor:=u32(index% (16*binding.BARS)+1) | bank<<16
    hit:=cursor!=f.cursor
    f.cursor=cursor if run else 0
    for &out,j in f.outputs {
        out={}
        value:=(v.banks[bank][j]>>uint(2*step))&3
        if !run || value==0 || phase>=0.67 { continue }
        keys:=[4][3]int{{60,64,67},{55,59,62},{36,43,48},{32,62,90}}
        out=s.note(keys[j][value-1],0.8,hit)
    }
}
