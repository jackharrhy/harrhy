package deck

import song "../../../shared/song"
import s "../../../sdk/odin/signal"
import a "../../../sdk/odin/audio"

kernel :: proc() -> s.Kernel {
    return {state_bytes=size_of(State),outputs=1,prepare=prepare,release=release,
            configure=configure,block=pull}
}

configure :: proc(f:^s.Frame, words:s.Words) -> bool {
    v:=cast(^State)f.state
    c,ok:=a.decode_patch(words)
    if !ok {c={}}
    reset:=v.reset!=c.pattern[0]
    if reset {
        song.stop(&v.player)
        v.reset=c.pattern[0]
    }
    changed:=v.run!=c.enabled || reset
    if changed {
        if c.enabled {song.play(&v.player)} else {song.pause(&v.player)}
        v.run=c.enabled
    }
    v.player.looping=c.knobs.y!=0
    v.gain=f32(c.knobs.x)*0.01
    return changed
}

pull :: proc(f:^s.Frame, out:[^]s.Stereo, n:int) {
    v:=cast(^State)f.state
    p:=&v.player
    song.render(p,out[:n])
    for &sample in out[:n] {sample*=v.gain}
    f.cursor=u32(p.order)<<16 | u32(p.row)
}
