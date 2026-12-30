package chip

import "base:intrinsics"
import s "../../sdk/odin/signal"

// One serialized input writer. Only the renderer owns pending events and
// changes the sounding keys. Storage is acquired before either thread runs.
Midi_Event :: struct {
    ns:i64,
    order:u64,
    word,tag:u32,
}

Timeline :: struct {
    incoming,pending:[]Midi_Event,
    read,write,panic_at:u64,
    count:int,
    late,overflow:u64,
    frame:u64,
    // Optional measurement lane. Pairs a tagged input with the exact first
    // output frame rendered after that event, even in an already loud mix.
    markers:[]u64,
    // Live probe watches a single retrigger until it produces signal at a
    // polyphonic sink. A second attack before that leaves a missing marker.
    measure_audio:bool,
    watching:u32,
    address,offset:int,
}

prepare_midi :: proc(c:^Chip,entries:=2*s.MIDI_KEYS) {
    if len(c.timeline.incoming)!=0 {return}
    c.timeline.incoming=make([]Midi_Event,entries)
    c.timeline.pending=make([]Midi_Event,entries)
}

enqueue :: proc(c:^Chip,word:u32,ns:i64,tag:u32=0) -> bool {
    t:=&c.timeline
    w:=intrinsics.atomic_load(&t.write)
    if w-intrinsics.atomic_load(&t.read)>=u64(len(t.incoming)) {
        // Losing a release must never leave a voice ringing indefinitely.
        intrinsics.atomic_add(&t.overflow,u64(1))
        intrinsics.atomic_store(&t.panic_at,w+1)
        return false
    }
    t.incoming[w%u64(len(t.incoming))]={ns,w,word,tag}
    intrinsics.atomic_store(&t.write,w+1)
    return true
}

earlier :: proc(a,b:Midi_Event)->bool {
    return a.ns<b.ns || a.ns==b.ns && a.order<b.order
}

// A future scheduled packet must not block a more recent live input.
drain_midi :: proc(c:^Chip) {
    t:=&c.timeline
    r:=intrinsics.atomic_load(&t.read)
    if reset:=intrinsics.atomic_exchange(&t.panic_at,u64(0)); reset!=0 {
        r=max(r,reset-1)
        t.count=0
        silence(&c.keys)
    }
    end:=intrinsics.atomic_load(&t.write)
    for ;r<end;r+=1 {
        event:=t.incoming[r%u64(len(t.incoming))]
        if t.count==len(t.pending) {
            intrinsics.atomic_add(&t.overflow,u64(1))
            t.count=0
            silence(&c.keys)
        }
        i:=t.count
        t.count+=1
        for i>0 && earlier(event,t.pending[(i-1)/2]) {
            t.pending[i]=t.pending[(i-1)/2]
            i=(i-1)/2
        }
        t.pending[i]=event
    }
    intrinsics.atomic_store(&t.read,r)
}

pop_midi :: proc(t:^Timeline)->Midi_Event {
    event:=t.pending[0]
    t.count-=1
    tail:=t.pending[t.count]
    i:=0
    for 2*i+1<t.count {
        j:=2*i+1
        if j+1<t.count && earlier(t.pending[j+1],t.pending[j]) {j+=1}
        if !earlier(t.pending[j],tail) {break}
        t.pending[i]=t.pending[j]
        i=j
    }
    t.pending[i]=tail
    return event
}

render_span :: proc(c:^Chip,out:[]f32) {
    t:=&c.timeline
    render(c,out)
    if t.watching!=0 && t.offset!=0 {
        intrinsics.atomic_store(&t.markers[t.watching-1],t.frame+u64(t.offset))
        t.watching=0
    }
    t.frame+=u64(len(out)/2)
}

// ns is the input time corresponding to the first unrendered stereo frame.
// A note on and off in one quantum produce two separate spans.
render_at :: proc(c:^Chip,out:[]f32,ns:i64) {
    t:=&c.timeline
    if len(t.incoming)==0 || len(out)==0 {render(c,out);return}
    drain_midi(c)
    cursor:=0
    for t.count>0 {
        delta:=t.pending[0].ns-ns
        if delta>=1_000_000_000 && len(out)/2<s.RATE {break}
        at:=int((max(delta,i64(0))*s.RATE+500_000_000)/1_000_000_000)
        if at>=len(out)/2 {break}
        if at>cursor {render_span(c,out[2*cursor:2*at]);cursor=at}
        event:=pop_midi(t)
        // An event rounded to sample zero may already have been waiting
        // in the previous block. Use the same half-sample rule as placement.
        if delta < -(500_000_000/s.RATE) {t.late+=1}
        if event.word==0 {
            silence(&c.keys)
            // Cancel pending attacks from before the panic.
            for i in 0..<t.count {
                if t.pending[i].order<event.order {t.pending[i].word=CANCELLED}
            }
        } else if event.word!=CANCELLED {
            midi(c,event.word)
            if event.tag!=0 && int(event.tag)<=len(t.markers) {
                if t.measure_audio {
                    t.watching,t.offset=event.tag,0
                    t.address=int(event.word&15)*128+int((event.word>>8)&127)
                } else {intrinsics.atomic_store(&t.markers[event.tag-1],t.frame+1)}
            }
        }
    }
    render_span(c,out[2*cursor:])
}
CANCELLED :: max(u32)
