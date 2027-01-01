package channel_dsp

import s "../../../sdk/odin/signal"

kernel :: proc()->s.Kernel {
    return {state_bytes=size_of(f32), inputs=1, outputs=1, trace=s.SCOPE_POINTS, configure=configure, block=block}
}

configure :: proc(f:^s.Frame,w:s.Words)->bool {
    gain:=cast(^f32)f.state
    gain^=f32(min(100,w[1]>>16&255))/50 if w[0]&256!=0 else 0
    return false
}

block :: proc(f:^s.Frame,data:[^]s.Stereo,n:int) {
    gain:=(cast(^f32)f.state)^
    out:=data[s.QUANTUM:s.QUANTUM+n]
    peak:s.Stereo
    for &y,i in out {
        y=data[i]*gain
        if abs(y.x)>abs(peak.x) {peak.x=y.x}
        if abs(y.y)>abs(peak.y) {peak.y=y.y}
    }
    s.record(f,u32(u16(i16(clamp(peak.x,-1,1)*32767))) | u32(u16(i16(clamp(peak.y,-1,1)*32767)))<<16)
}
