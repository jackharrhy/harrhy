package tracker

import "core:slice"

Timed_Message :: struct {
    tick:u64,
    index:int,
    word,tempo:u32,
}

record :: proc(m:^Midi,tick:u64,word,tempo:u32) {
    append(m.capture,Timed_Message{tick,len(m.capture^),word,tempo})
}

Event :: struct {ns:i64, word:u32}

// Keep full-resolution channel messages for the rack. The card importer
// uses the same decoder without allocating an event list.
performance :: proc(data:[]byte)->([]Event,bool) {
    messages:[dynamic]Timed_Message
    defer delete(messages)
    m:=Midi{capture=&messages}
    if !scan_midi(&m,data) {return nil,false}
    slice.sort_by(messages[:], proc(a,b:Timed_Message)->bool {
        return a.tick<b.tick || a.tick==b.tick && a.index<b.index
    })
    events:[dynamic]Event
    tempo:u32=500000
    tick:u64
    elapsed,remainder:u128
    for msg in messages {
        units:=u128(msg.tick-tick)*u128(tempo)*1000+remainder
        elapsed+=units/u128(m.division)
        remainder=units%u128(m.division)
        tick=msg.tick
        if elapsed>u128(max(i64)) {delete(events);return nil,false}
        if msg.tempo!=0 {tempo=msg.tempo;continue}
        append(&events,Event{i64(elapsed),msg.word})
    }
    return events[:],len(events)>0
}
