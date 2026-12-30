package monitor

import a "../audio"
import s "../signal"

kernel :: proc(samples:int) -> s.Kernel {
    return {state_bytes=size_of(State), inputs=1, outputs=1, standby=true, trace=samples, configure=configure, sample=sample}
}

State :: struct {
    enabled:bool,
}

configure :: proc(f:^s.Frame, words:s.Words) -> bool {
    v:=cast(^State)f.state
    controls,ok:=a.decode_patch(words)
    v.enabled=ok && controls.enabled
    return false
}

sample :: proc(f:^s.Frame) {
    v:=cast(^State)f.state
    x:=s.input(f)
    f.outputs[0]=x
    if v.enabled {
        // Retain voltage headroom for modular signals. Only the monitor is scaled.
        s.record(f,u32(u16(i16(clamp(x.x*0.1,-1,1)*32767))) | u32(u16(i16(clamp(x.y*0.1,-1,1)*32767)))<<16)
    }
}
