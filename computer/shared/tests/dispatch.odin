package tests

import "core:testing"
import "core:time"
import "../chip"
import s "../../sdk/odin/signal"

@(test)
controller_publication :: proc(t:^testing.T) {
    c:=new(chip.Chip)
    defer free(c)
    k:=&c.keys
    // Exercise both ends of every channel, including the typing source.
    for channel in 0..=chip.TYPING {
        chip.note(k,u8(channel),0,90)
        chip.note(k,u8(channel),127,80)
    }
    for channel in 0..=chip.TYPING {
        ch:=u8(channel)
        first,last:=channel*128,channel*128+127
        before:=k.events
        chip.refresh_notes(c)
        revision:=c.voices.revision
        chip.controller(k,ch,0xa0,60,111)
        testing.expect(t,k.revision==revision)
        chip.controller(k,ch,0xa0,127,111)
        chip.refresh_notes(c)
        testing.expect(t,k.revision==revision+1 && c.voices.revision==k.revision)
        for &note in c.voices.playing[:c.voices.count] {
            testing.expect(t,note.event==k.events[note.address])
        }
        testing.expect(t,k.events[first]==before[first] && u8(k.events[last]>>40)==111)
        chip.controller(k,ch,0xd0,21,0)
        chip.controller(k,ch,0xe0,0,0)
        chip.controller(k,ch,0xb0,1,92)
        chip.controller(k,ch,0xb0,64,127)
        chip.controller(k,ch,0xb0,123,0)
        for slot in ([2]int{first,last}) {
            word:=k.events[slot]
            testing.expect(t,!k.keys[slot].down && word&0x8000!=0)
            testing.expect(t,u8(word>>40)==21 && i16(word>>16)==-8192 && u8(word>>32)==92)
        }
        chip.controller(k,ch,0xb0,121,0)
        testing.expect(t,k.channels[ch]==chip.Channel{} && !k.keys[first].held)
        // Pitch and pressure still reach the release tail.
        chip.controller(k,ch,0xe0,127,127)
        chip.controller(k,ch,0xa0,0,76)
        testing.expect(t,i16(k.events[first]>>16)==8191 && u8(k.events[first]>>40)==76)
        chip.controller(k,ch,0xb0,120,0)
        before[first],before[last]=0,0
        testing.expect(t,k.events==before)
    }
    chip.refresh_notes(c)
    testing.expect(t,c.voices.count==0)
    k.serial=0xfffe
    chip.midi(c,0x643c90)
    chip.midi(c,0x003c80)
    chip.midi(c,0x643c90)
    testing.expect(t,k.events[60]>>48==1)
    testing.expect(t,chip.typing(c,4,1,0))
    chip.refresh_notes(c)
    testing.expect(t,c.voices.count==2)
    chip.midi(c,0)
    chip.refresh_notes(c)
    testing.expect(t,c.voices.count==0 && k.typing[4]==0)
}

@(test)
stable_voice_batches :: proc(t:^testing.T) {
    c:=new(chip.Chip)
    defer free(c)
    plan:chip.Schedule
    c.active=&plan
    c.executor.run=proc(_:rawptr,jobs,_:int,data:rawptr,run:proc(rawptr,int,int))->int {
        for job in 0..<jobs {run(data,job,0)}
        return jobs
    }
    v:=&c.voices
    v.offline=true
    v.count=s.MIDI_KEYS
    parts:[7]chip.Part
    for &note,i in v.playing {
        note.address=s.MIDI_KEYS-1-i
        note.event=u64(i+1)<<48
    }
    // Widening must not move held voices back off their current stores.
    occupied:=len(parts)
    for width in ([5]int{7,3,1,5,7}) {
        plan.parts=parts[:width]
        chip.render_parts(c,nil,{},0)
        occupied=min(width,occupied)
        testing.expect(t,v.lanes==occupied)
        for &note in v.playing {
            testing.expect(t,note.worker<occupied && int(v.owner[note.address].index)==note.worker)
        }
    }
    // Only two stores are occupied. Slot zero is empty, and
    // retriggering an existing pitch must reassign its new generation.
    notes:=v.playing[:6]
    for &note,i in notes {v.owner[note.address]={u16(note.event>>48),u16(2+i%2)}}
    v.count=len(notes)
    chip.render_parts(c,nil,{},0)
    testing.expect(t,v.lanes==2)
    testing.expect(t,parts[0].job==2 && parts[1].job==3 && parts[0].population==0)
    // With an expired deadline, store 3 checks after global index 3 and
    // skips 5. Store 2 reaches the first check only after processing 4.
    batch:=chip.Batch{parts=parts[:],notes=notes,previous=4,start=time.tick_now(),deadline=1}
    batch.start._nsec-=1_000_000
    for job in 0..<2 {chip.render_part(&batch,job,0)}
    for &note,i in notes {testing.expect(t,note.skipped==(i==5))}
    notes[0].event+=1<<48
    chip.render_parts(c,nil,{},0)
    testing.expect(t,v.lanes==3 && notes[0].worker==0)
    v.count=0
    chip.render_parts(c,nil,{},0)
    testing.expect(t,v.lanes==0)
    for &part in parts {testing.expect(t,part.population==0)}
}

@(test)
mono_barrier :: proc(t:^testing.T) {
    mono:chip.Voice
    poly:=chip.Voice{poly=true}
    steps:=[2]chip.Step{{state=&mono},{state=&poly}}
    p:=chip.Schedule{steps=steps[:]}
    chip.wire_groups(&p)
    chip.prepare_parts(&p,{prepare=proc(_:rawptr)->int {return 3}},{})
    testing.expect(t,steps[1].group!=0 && p.parts==nil)
}
