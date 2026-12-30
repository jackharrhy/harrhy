package tracker_output

import "../../../shared/studio"
import a "../../../sdk/odin/audio"
import s "../../../sdk/odin/signal"

kernel :: proc() -> s.Kernel {
    return {state_bytes=size_of(State),outputs=1,prepare=prepare,release=release,
            configure=configure,block=pull}
}

configure :: proc(f:^s.Frame, words:s.Words) -> bool {
    v:=cast(^State)f.state
    playing:=words[0]&256!=0 && v.program.active!=0
    reset:=v.reset!=words[3]
    if reset {
        v.reset=words[3]
        v.player.clock,v.player.row,v.player.peak=0,0,{}
        for &st in v.player.states {
            st={delay=st.delay}
            for &sample in st.delay {sample=0}
        }
    }
    changed:=playing!=v.playing || reset
    v.playing=playing
    return changed
}

pull :: proc(f:^s.Frame, out:[^]s.Stereo, n:int) {
    v:=cast(^State)f.state
    if v.playing {
        samples:=(cast([^][2]f32le)out)[:n]
        studio.render(&v.player,&v.program,&v.live.song,v.live.gain,samples)
    } else {
        for &sample in out[:n] {sample={}}
    }
    f.cursor=a.tracker_cursor(v.player.row,v.player.peak)
}
