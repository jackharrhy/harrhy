package sum_dsp

import s "../../../sdk/odin/signal"
import a "../../../sdk/odin/audio"

State :: struct { target,gain: [2]f32 }

kernel :: proc()->s.Kernel {
    return {state_bytes=size_of(State),inputs=2,outputs=1,configure=configure,sample=sample}
}
configure :: proc(f:^s.Frame,w:s.Words)->bool {
    v:=cast(^State)f.state
    c,ok:=a.decode_patch(w)
    for &g,i in v.target {g=f32(c.knobs[i])*0.005 if ok && c.enabled else 0}
    return false
}
sample :: proc(f:^s.Frame) {
    v:=cast(^State)f.state
    f.outputs[0]={}
    for &g,i in v.gain {
        g=s.slew(g,v.target[i])
        f.outputs[0]+=s.input(f,i)*g
    }
}
