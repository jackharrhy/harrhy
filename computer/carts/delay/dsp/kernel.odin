package delay_dsp

import a "../../../sdk/odin/audio"
import s "../../../sdk/odin/signal"

kernel :: proc() -> s.Kernel {
    return {state_bytes=size_of(State), inputs=1, outputs=1, trace=0, configure=configure, sample=sample}
}

State :: struct {
    controls:a.Controls,
    history:[s.RATE]s.Stereo,
    cursor,tap,next_tap,fade:int,
    mix,feedback:f32,
}

configure :: proc(f:^s.Frame, words:s.Words) -> bool {
    v:=cast(^State)f.state
    controls,ok:=a.decode_patch(words)
    if !ok {controls={}}
    v.controls=controls
    if v.tap==0 {v.tap=delay_samples(controls.knobs[0])}
    return false
}

sample :: proc(f:^s.Frame) {
    v:=cast(^State)f.state
    k:=&v.controls
    x:=s.input(f)
    target:=delay_samples(k.knobs[0])
    if v.fade==0 && target!=v.tap { v.next_tap,v.fade=target,s.FADE }
    tap:=v.history[(v.cursor+s.RATE-v.tap)%s.RATE]
    if v.fade>0 {
        next:=v.history[(v.cursor+s.RATE-v.next_tap)%s.RATE]
        v.fade-=1
        tap+=(next-tap)*(1-f32(v.fade)/s.FADE)
        if v.fade==0 { v.tap=v.next_tap }
    }
    v.feedback=s.slew(v.feedback,f32(k.knobs[1])*0.0095)
    v.mix=s.slew(v.mix,f32(k.knobs[2])*0.01 if k.enabled else 0)
    write:=x+tap*v.feedback
    for &a in write { a=clamp(a,-1,1) }
    v.history[v.cursor]=write
    v.cursor=(v.cursor+1)%s.RATE
    f.outputs[0]=x+(tap-x)*v.mix
}

delay_samples :: proc(value:u8) -> int {return max(1,int(value)*s.RATE/100)}
