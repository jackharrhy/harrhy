package sequencer_dsp

import s "../../../sdk/odin/signal"
import score "../../../sdk/odin/pattern"
import tracker "../../../shared/song"

State :: struct {
    storage:[score.MAX_BYTES]u8,
    song:score.Score,
    voices:[11]score.Voice,
    frame:u64,
    playhead:score.Transport,
    track: tracker.Graph,
    compiled: []byte,
    reset_chips,patched: bool,
}

kernel :: proc()->s.Kernel {
    return {state_bytes=size_of(State),inputs=3,outputs=5+tracker.MAX_TRACKS+s.BANK_SLOTS,prepare=prepare,release=release,configure=configure,block=block}
}

configure :: proc(f:^s.Frame,w:s.Words)->bool {
    v:=cast(^State)f.state
    v.patched=w[0]&s.RETURN_PROVIDER!=0
    if w[3]==s.CLOCK_REQUEST && w[4]!=0 {v.frame=u64(w[4]-1)}
    return false
}

block :: proc(f:^s.Frame,clock:[^]s.Stereo,n:int) {
    v:=cast(^State)f.state
    controls:=cast(^s.Register_Bank)&clock[2*s.QUANTUM]
    planes:=cast([^]s.Stereo)&clock[2*s.QUANTUM]
    meters:=cast(^s.Register_Bank)&planes[(5+tracker.MAX_TRACKS)*s.QUANTUM]
    meters^={}
    q:=&v.song
    b:=cast([^]s.Phrase)(&planes[s.QUANTUM])
    for j in 0..<3 {b[j]={magic=s.PHRASE_MAGIC,frames=f32(n)}}
    samples:=planes[4*s.QUANTUM:4*s.QUANTUM+n]
    if v.reset_chips {
        for j in 0..<3 {s.phrase_push(&b[j],0,255,0,0)}
        v.reset_chips=false
    }
    stems:=planes[5*s.QUANTUM:(5+tracker.MAX_TRACKS)*s.QUANTUM]
    for &x in stems {x={}}
    if v.track.playing {
        if v.patched {
            for &route,i in v.track.routes[:min(len(v.track.routes),s.BANK_SLOTS)] {
                word:=controls[i+1] if controls[0]==s.BANK_MAGIC else 0
                source:=int(word&255)
                gain:=f32(word>>8&255)/50
                if source>len(v.track.routes) || gain>2 {source=0}
                if source!=route.source || gain!=route.gain || !route.observe {
                    _=tracker.patch_instrument(&v.track,i+1,source,min(2,gain))
                }
            }
        }
        start:=0
        for i in 0..<n {
            if index,fraction,running:=s.step(clock[i]); running {
                if start<i {tracker.render_at(&v.track,samples[start:i],v.frame+u64(start),stems[start:],s.QUANTUM)}
                samples[i]=tracker.pulse(&v.track,index,fraction,stems[i:],s.QUANTUM)
                start=i+1
            }
        }
        if start<n {tracker.render_at(&v.track,samples[start:],v.frame+u64(start),stems[start:],s.QUANTUM)}
        if v.patched {
            meters[0]=s.METER_MAGIC
            for route,i in v.track.routes[:min(len(v.track.routes),s.BANK_SLOTS)] {
                if route.source==0 || route.generation!=v.track.generation {continue}
                wave:=tracker.sampler_scope(&v.track,i+1)
                // Signed extrema retain even a one-frame impulse.
                peak:f32
                for x in wave {
                    y:=x.x if abs(x.x)>abs(x.y) else x.y
                    if abs(y)>abs(peak) {peak=y}
                }
                requested:=controls[i+1]>>s.RETURN_SHIFT
                if controls[0]==s.BANK_MAGIC && requested>0 && requested<=s.BANK_SLOTS {
                    base:=(5+tracker.MAX_TRACKS+int(requested))*s.QUANTUM
                    copy(planes[base:base+n],wave)
                } else {requested=0}
                meters[i+1]=requested<<s.RETURN_SHIFT | u32(u16(i16(clamp(peak,-1,1)*32767)))
            }
        }
        v.frame+=u64(n)
        f.cursor=u32(v.track.order)<<16 | u32(v.track.row+1)
        return
    }
    for &x in samples { x={} }
    if q.lanes==0 {return}
    for i in 0..<n {
        tick:=v.frame*u64(q.hz)/(s.RATE*u64(q.divisor))
        // An optional incoming clock addresses rows directly. Without a
        // cable the document follows its imported tick rate and room epoch.
        if index,fraction,running:=s.step(clock[i]); running {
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
