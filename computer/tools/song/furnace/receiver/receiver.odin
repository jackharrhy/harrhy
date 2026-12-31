package receiver

import s "../../../../sdk/odin/signal"
import a "../../../../sdk/odin/audio"

State :: struct {
    gain:s.Stereo,
    family,clock:u32,
    enabled:bool,
    alignment:u64,
}

configure :: proc(f:^s.Frame,words:s.Words)->bool {
    v:=cast(^State)f.state
    c,ok:=a.decode_patch(words)
    pan:=(f32(c.knobs.y)-50)/50
    v.gain=s.Stereo{min(1,1-pan),min(1,1+pan)}*(f32(c.knobs.x)/80)
    before:=v.enabled
    v.enabled=ok && c.enabled
    return before!=v.enabled
}

Reset :: #type proc "c"(rawptr,u32,u32,u32,u32)
Write :: #type proc "c"(rawptr,u32,u32,u32)
Sample :: #type proc "c"(rawptr,u32,^s.Stereo)

render :: proc(f:^s.Frame,planes:[^]s.Stereo,n,port:int,reset:Reset,write:Write,sample:Sample) {
    v:=cast(^State)f.state
    core:=rawptr(uintptr(f.state)+size_of(State))
    b:=cast(^s.Register_Block)planes
    dst:=planes[s.QUANTUM:s.QUANTUM+n]
    for &o in dst {o={}}
    // Only supported rates and real APU registers may reach emulation.
    compatible:=(port==0 && b.family==1 && b.clock<=10000000) ||
                (port==1 && (b.family==2 || b.family==3) && b.clock<=4000000) ||
                (port==2 && b.family==4 && b.clock==4194304)
    // Pulling the cord silences and freezes this instance. Reconnecting
    // preserves latched registers until a reset or clock change arrives.
    if !compatible || !s.register_valid(b,n) {return}
    clock:=u32(b.clock)
    j:=0
    for &o,i in dst[:int(b.frames)] {
        init:=v.family!=u32(b.family) || v.clock!=clock
        for init || (j<int(b.count) && int(b.writes[j])>>16==i) {
            addr,value:=u32(s.REGISTER_RESET),u32(0)
            if !init {
                word:=u32(b.writes[j])
                addr,value=(word>>8)&255,word&255
                j+=1
            }
            if addr==s.REGISTER_RESET {
                v.family,v.clock=u32(b.family),clock
                reset(core,clock if port==0 else 0,clock if port==1 else 0,
                      u32(b.family==3),clock if port==2 else 0)
                init=false
            } else if port==0 && addr<=1 {
                write(core,0x50 if addr==0 else 0x4f,0,value)
            } else if port==1 && addr<16 {
                write(core,0xa0,addr,value)
            } else if port==2 && (addr<=22 || (addr>=32 && addr<=47)) {
                write(core,0xb3,addr,value)
            }
        }
        sample(core,u32(port),&o)
        if v.enabled {o*=b.gain; o*=v.gain} else {o={}}
    }
}
