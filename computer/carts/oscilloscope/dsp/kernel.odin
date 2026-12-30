package oscilloscope_dsp

import a "../../../sdk/odin/audio"
import s "../../../sdk/odin/signal"

kernel :: proc() -> s.Kernel {
    return {state_bytes=size_of(State), inputs=1, outputs=1, standby=true, trace=s.RATE/4, configure=configure, sample=sample}
}

State :: struct {
    controls:a.Controls,

}

configure :: proc(f:^s.Frame, words:s.Words) -> bool {
    v:=cast(^State)f.state
    controls,ok:=a.decode_patch(words)
    if !ok {controls={}}
    v.controls=controls
    return false
}

sample :: proc(f:^s.Frame) {
    v:=cast(^State)f.state
    k:=&v.controls
    x:=s.input(f)
    f.outputs[0]=x
    if k.enabled {
        // Retain voltage headroom for modular signals. Only the monitor is scaled.
        s.record(f,u32(u16(i16(clamp(x.x*0.1,-1,1)*32767))) | u32(u16(i16(clamp(x.y*0.1,-1,1)*32767)))<<16)
    }
}
