package main

import "core:fmt"
import "core:hash"
import "core:math"
import "core:slice"
import "core:time"
import "../../../../programs/tracker"
import "../../../../shared/chip"
import "../../../../hosts/native/odin/workers"

// Render the whole performance into a discard buffer. Include packet delivery
// and the cost of splitting at event boundaries. No DAC, pacing or voice cuts.
performance :: proc(g:Graph,loader:chip.Loader,path:string) {
    data:=read(path)
    defer delete(data)
    events:[]tracker.Event
    valid:bool
    if len(data)>=2 && data[0]==0x1f && data[1]==0x8b {events,valid=arrangement(data)}
    else {events,valid=tracker.performance(data)}
    defer delete(events)
    assert(valid,"expected PPQ MIDI or non-looping Live arrangement notes")
    _,card:=tracker.import_midi(data)
    lanes:workers.Realtime
    defer workers.stop_realtime(&lanes)
    c:=new(chip.Chip)
    defer free(c)
    defer chip.destroy(c)
    c.executor={&lanes,workers.prepare_realtime,workers.run_realtime}
    c.voices.offline=true
    chip.prepare_midi(c)
    assert(chip.bake(c,slice.reinterpret([]chip.Node,g.nodes),slice.reinterpret([]chip.Cable,g.links),loader))
    pcm:[256]f32
    chip.render(c,pcm[:])
    times:[dynamic]i64
    defer delete(times)
    cursor,attacks,busiest,sounding,peak_voices,slow:=0,0,0,0,0,0
    rails:=0
    peak:f32
    checksum:=u64(0xcbf29ce484222325)
    total:i64
    // Release held keys once the file ends. Include two seconds of tails.
    released:=false
    for frame:=0; ;frame+=128 {
        now,end:=ns_at(frame),ns_at(frame+128)
        if now-events[len(events)-1].ns>=2_000_000_000 {break}
        start:=time.tick_now()
        first:=cursor
        for cursor<len(events) && events[cursor].ns<end {
            e:=events[cursor]
            if e.word&0xf0==0x90 && e.word>>16!=0 {attacks+=1}
            assert(chip.enqueue(c,e.word,e.ns))
            cursor+=1
        }
        if first==len(events) && !released {
            for channel in 0..<16 {
                assert(chip.enqueue(c,u32(channel)|0x40b0,now))
                assert(chip.enqueue(c,u32(channel)|0x7bb0,now))
            }
            released=true
        }
        pcm={}
        chip.render_at(c,pcm[:],now)
        dt:=i64(time.tick_since(start))
        total+=dt
        checksum=hash.fnv64a(slice.reinterpret([]byte,pcm[:]),checksum)
        if dt>end-now {slow+=1}
        append(&times,dt)
        busiest=max(busiest,cursor-first)
        peak_voices=max(peak_voices,c.voices.previous)
        level:f32
        for x in pcm {
            assert(!math.is_nan(x) && !math.is_inf(x))
            level=max(level,abs(x))
            if abs(x)>=1 {rails+=1}
        }
        if level>1e-6 {sounding+=1}
        peak=max(peak,level)
    }
    assert(cursor==len(events) && c.timeline.count==0 && c.timeline.overflow==0)
    slice.sort(times[:])
    n:=len(times)
    fmt.println("file",path,"card",card,"messages",cursor,"attacks",attacks,"busiest",busiest,
        "voices",peak_voices,"stolen",c.voices.stolen,"late",c.timeline.late,
        "blocks",n,"sounding",sounding,"peak",peak,"full_scale_samples",rails,"p50_us",times[(n-1)/2]/1000,
        "p95_us",times[n-1-n/20]/1000,"p99_us",times[n-1-n/100]/1000,"max_us",times[n-1]/1000,
        "over",slow,"total_us",total/1000,"pcm",checksum)
    assert(attacks>0 && sounding>0,"no sounding note attacks")
}
