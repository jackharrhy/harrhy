package tempo_dsp

import s "../../../sdk/odin/signal"
import binding "../../../sdk/odin/controls"
import a "../../../sdk/odin/audio"

State :: struct { units,step,rate:int }

kernel :: proc()->s.Kernel {
    return {state_bytes=size_of(State), outputs=1, configure=configure, sample=sample}
}

configure :: proc(f:^s.Frame,w:s.Words)->bool {
    v:=cast(^State)f.state
    if w[3]==s.CLOCK_REQUEST && w[4]!=0 {
        v.rate=int(binding.transport_rate(w[2]))
        phase:=(u64(w[2]>>8)*(s.RATE/60)+u64(w[4]-1)*u64(v.rate))%(u64(binding.BARS)*16*s.RATE*60)
        v.units=int(phase%(s.RATE*60))
        v.step=int(phase/(s.RATE*60))
        return false
    }
    local:=w
    if w[3]==s.CLOCK_REQUEST {local[2],local[3]=0,0}
    controls,ok:=a.decode_patch(local)
    if ok && controls.enabled { v.rate=(60+int(controls.knobs.x)*2)*4 }
    else { v^={} }
    return false
}

sample :: proc(f:^s.Frame) {
    v:=cast(^State)f.state
    if v.rate==0 {f.outputs[0]={}; f.cursor=0; return}
    period :: s.RATE*60
    f.outputs[0]=s.clock(v.step,f32(v.units)/period)
    f.cursor=u32(v.step%16+1)
    v.units+=v.rate
    if v.units>=period {v.units-=period;v.step=(v.step+1)%(16*binding.BARS)}
}
