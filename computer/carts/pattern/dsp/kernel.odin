package pattern_dsp

import s "../../../sdk/odin/signal"
import score "../../../sdk/odin/pattern"

State :: struct {
    storage:[score.MAX_BYTES]u8,
    song:score.Score,
    voices:[11]score.Voice,
    frame:u64,
    playhead:score.Transport,
}

kernel :: proc()->s.Kernel {
    return {state_bytes=size_of(State),inputs=1,outputs=3,prepare=prepare,release=release,configure=configure,block=block}
}

configure :: proc(f:^s.Frame,w:s.Words)->bool {
    v:=cast(^State)f.state
    if w[3]==s.CLOCK_REQUEST && w[4]!=0 {v.frame=u64(w[4]-1)}
    return false
}

block :: proc(f:^s.Frame,planes:[^]s.Stereo,n:int) {
    v:=cast(^State)f.state
    q:=&v.song
    b:=cast([^]s.Phrase)(&planes[s.QUANTUM])
    for j in 0..<3 {b[j]={magic=s.PHRASE_MAGIC,frames=f32(n)}}
    if q.lanes==0 {return}
    for i in 0..<n {
        tick:=v.frame*u64(q.hz)/(s.RATE*u64(q.divisor))
        // An optional incoming clock addresses rows directly. Without a
        // cable the document follows its imported tick rate and room epoch.
        if index,fraction,running:=s.step(planes[i]); running {
            tick=u64(index)*u64(q.speed)+u64(fraction*f32(q.speed))
        }
        v.frame+=1
        pos,changed:=score.seek(&v.playhead,q,tick)
        if !changed {continue}
        f.cursor=u32(pos.row+1)
        if pos.reset {for j in 0..<3 {s.phrase_push(&b[j],i,255,0,0)}}
        for &ch,k in v.voices[:q.lanes] {
            key,level,send:=score.interpret(q,&ch,k,pos)
            if send {s.phrase_push(&b[q.buses[k]],i,q.voices[k],key,level*17)}
        }
    }
}
