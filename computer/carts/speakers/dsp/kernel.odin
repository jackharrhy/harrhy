package speakers_dsp

import a "../../../sdk/odin/audio"
import s "../../../sdk/odin/signal"

kernel :: proc() -> s.Kernel {
    return {state_bytes=size_of(State), inputs=1, outputs=1, trace=0, configure=configure, sample=sample}
}

State :: struct {
    controls:a.Controls,
    mix:f32,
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
    v.mix=s.slew(v.mix,f32(k.knobs[0])*0.01 if k.enabled else 0)
    f.outputs[0]=s.input(f)*v.mix
}
