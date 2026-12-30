package computer

import "base:intrinsics"
import "core:fmt"
import "core:os"
import audio "../odin/audio"
import "core:slice"
import "core:thread"
import "core:time"
import sdl "vendor:sdl3"
import "../odin/player"
import "../odin/platform"
import "../odin/instruments"

ATTACKS :: 200
Trial :: struct {
    sound:^instruments.Sound,
    sent,delivered:[ATTACKS]i64,
    markers:[ATTACKS]u64,
    done,stop:bool,
}

strike :: proc(t:^thread.Thread) {
    b:=cast(^Trial)t.data
    defer intrinsics.atomic_store(&b.done,true)
    seed:u32=71
    for &ns,i in b.sent {
        seed=seed*1664525+1013904223
        time.sleep(time.Duration(17000+seed%16000)*time.Microsecond)
        if intrinsics.atomic_load(&b.stop) {return}
        ns=time.tick_now()._nsec
        // Retrigger one existing lane. No extra polyphony or voice release.
        if !instruments.receive(b.sound,0x640090 | u32(36+i%64)<<8,ns,u32(i+1)) {return}
    }
}

bench_midi :: proc(description:string,notes:int)->string {
    u:=new(Unit)
    defer release_unit(u)
    if why:=launch(u,0,description,"",nil,bench=true);why!="" {return why}
    app,w:=&u.app,u.window
    d:=app.desktop
    if d==nil {return "expected Stitch"}
    s:=d.rack.sound
    c:=&s.mixer.chip
    mode:=os.get_env("COMPUTER_MIDI_TRACE",context.temp_allocator)
    tracing:=mode=="1" || mode=="loss"
    trace:=audio.Trace{loss_only=mode=="loss"}
    edits_at:[200]i64
    if tracing {
        trace.calls=make([]audio.Trace_Row,audio.RATE)
        trace.polls=make([]audio.Trace_Row,2*len(trace.calls))
        s.workers.trace_join=&trace.join_ns
        s.mixer.trace=&trace
    }
    defer {delete(trace.calls);delete(trace.polls)}
    trial:=Trial{sound=s}
    c.timeline.markers=trial.markers[:]
    c.timeline.measure_audio=true
    s.probe={audition=true,delivery=trial.delivered[:]}
    defer platform.stop(&s.playback)
    w.redraw=redraw
    defer w.redraw=nil
    start:=time.tick_now()
    for app.frames<10 || len(d.rack.cables)!=22 || s.playback.output==nil || intrinsics.atomic_load(&s.probe.frames)<7200 {
        if app.closed || time.tick_since(start)>10*time.Second {return "could not start live rack and output"}
        if why:=player.drive(app,w,{}); why!="" {return why}
        free_all(context.temp_allocator)
    }
    out:=s.playback.output
    driver:="CoreAudio" when ODIN_OS==.Darwin else "WASAPI exclusive"
    if out.stream!=nil {driver=string(sdl.GetCurrentAudioDriver())}
    fmt.println("device",driver,"period",out.ring.device_frames,"backend",u.adapter.backend,"viewport",platform.viewport(w),"DSP",len(d.rack.pool.native))
    cable:=-1
    for wire,i in d.links {if wire.src_pin/16==3 {cable=i;break}}
    if cable<0 || !s.armed {return "starter wiring required"}
    pin:=d.links[cable].src_pin
    ns:=time.tick_now()._nsec
    for i in 0..<notes {
        if !instruments.receive(s,0x500090 | u32(36+i%64)<<8 | u32(i>>6),ns) {return "chord rejected"}
    }
    time.sleep(150*time.Millisecond)
    worker:=thread.create(strike,.High,"Stitch MIDI probe")
    worker.data=&trial
    thread.start(worker)
    defer {intrinsics.atomic_store(&trial.stop,true);thread.destroy(worker)}
    moved,resized,edits:=0,0,0
    begin:=time.tick_now()
    x,y:i32
    _=sdl.GetWindowPosition(w.native,&x,&y)
    for !intrinsics.atomic_load(&trial.done) || time.tick_since(time.Tick{_nsec=trial.sent[ATTACKS-1]})<120*time.Millisecond {
        ms:=int(time.tick_since(begin)/time.Millisecond)
        if ms>15000 || app.closed || s.playback.output!=out {return "interrupted MIDI run"}
        if ms>=moved*40 {
            if sdl.SetWindowPosition(w.native,x+i32(abs(moved%36-18)),y+i32(abs(moved%24-12))) {moved+=1}
        }
        if ms>=resized*100 {
            if sdl.SetWindowSize(w.native,930+16*i32(abs(resized%18-9)),600+12*i32(abs(resized%14-7))) {resized+=1}
        }
        if ms>=edits*80 {
            if tracing {edits_at[edits]=time.tick_now()._nsec}
            d.links[cable].src_pin=pin%16 if edits%2==0 else pin
            if why:=player.update_patch(d);why!="" {return why}
            edits+=1
        }
        if why:=player.drive(app,w,{});why!="" {return why}
        free_all(context.temp_allocator)
    }
    platform.stop(&s.playback)
    p,v:=&s.probe,&c.voices
    fmt.println("frames",app.frames,"moves",moved,"resizes",resized,"rewires",edits,"lanes",v.lanes,"active",v.previous,"stolen",v.stolen,"pressure",v.pressure_cuts,"attack",v.attack_cuts,"overruns",v.overloads)
    fmt.println("callbacks",p.calls,"startup",p.startup,"underruns",p.underruns,"missing",p.missing,"peak",p.peak,"max lead",p.max_lead,"late events",c.timeline.late,"overflow",c.timeline.overflow)
    if tracing {
        if trace.called>len(trace.calls) || trace.polled>len(trace.polls) {return "trace storage exhausted"}
        fmt.println("policy","loss" if trace.loss_only else "current")
        fmt.println("chord",ns)
        for sent,i in trial.sent {fmt.println("attack",sent,trial.delivered[i])}
        for edit in edits_at[:edits] {fmt.println("edit",edit)}
        for row in trace.calls[:trace.called] {fmt.println("call",row.start,row.end_ns,row.consumed,row.missing,row.left,row.goal)}
        for row in trace.polls[:trace.polled] {fmt.println("poll",row.start,row.end_ns,row.consumed,row.missing,row.left,row.goal,row.join_ns)}
    }
    latency:[ATTACKS]i64
    for stamp,i in trial.delivered {
        if stamp<=trial.sent[i] {return "missing MIDI marker"}
        latency[i]=(stamp-trial.sent[i])/1000
    }
    slice.sort(latency[:])
    fmt.println("MIDI to callback us n",ATTACKS,"p50",latency[99],"p95",latency[189],"p99",latency[197],"max",latency[199])
    if v.lanes==0 || p.peak<=0 || p.underruns!=0 || v.previous!=notes || v.stolen!=0 || moved==0 || resized==0 || edits==0 || c.timeline.overflow!=0 {return "incomplete or starved MIDI run"}
    if latency[189]>=10000 {return "MIDI p95 exceeds target"}
    return ""
}
