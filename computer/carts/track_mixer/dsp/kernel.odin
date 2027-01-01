package track_mixer

import "core:math"
import s "../../../sdk/odin/signal"

TRACKS :: 32
State :: struct {count:int, gain:f32}

kernel :: proc()->s.Kernel {
    return {state_bytes=size_of(State), inputs=TRACKS, outputs=1, configure=configure, block=block}
}

configure :: proc(f:^s.Frame,w:s.Words)->bool {
    v:=cast(^State)f.state
    v.count=clamp(int(w[1]&255),1,TRACKS)
    // Match the importer's fixed-point XM master. Disconnecting a channel
    // must not change the gain of the remaining channels.
    master:=math.round(256/math.sqrt(f32(v.count)))/256
    v.gain=master*f32(min(100,w[1]>>16&255))/50 if w[0]&256!=0 else 0
    return false
}

block :: proc(f:^s.Frame,data:[^]s.Stereo,n:int) {
    v:=cast(^State)f.state
    out:=data[TRACKS*s.QUANTUM:TRACKS*s.QUANTUM+n]
    for &x in out {x={}}
    for i in 0..<v.count {
        lane:=data[i*s.QUANTUM:i*s.QUANTUM+n]
        for &x,j in out {x+=lane[j]}
    }
    for &x in out {x*=v.gain}
}
