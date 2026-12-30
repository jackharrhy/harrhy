package sweep_dsp

import a "../../../sdk/odin/audio"
import s "../../../sdk/odin/signal"

kernel :: proc() -> s.Kernel {
    return {state_bytes=size_of(State), inputs=0, outputs=1, trace=0, configure=configure, sample=sample}
}

State :: struct {
    controls:a.Controls,
    sweep:a.Sweep,
}

configure :: proc(f:^s.Frame, words:s.Words) -> bool {
    v:=cast(^State)f.state
    controls,ok:=a.decode_patch(words)
    if !ok {controls={}}
    changed:=v.controls.enabled!=controls.enabled
    v.controls=controls
    if !controls.enabled { v.sweep={} }
    return changed
}

sample :: proc(f:^s.Frame) {
    v:=cast(^State)f.state
    k:=&v.controls
    f.outputs[0]=a.sweep_sample(&v.sweep,&k.pattern) if k.enabled else {}
    f.cursor=u32(v.sweep.clock)
}
