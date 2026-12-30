package main

import "core:fmt"
import "base:intrinsics"
import "../../../../hosts/native/odin/workers"
import audio "../../../../hosts/native/odin/audio"
import "core:slice"
import "core:time"
import "core:thread"
import e "../../../../core/wasm/edge"
import "../../../../hosts/native/odin/processors"
import "../../../../shared/chip"

foreign import lib {e.Library}
@(default_calling_convention="c", link_prefix="WasmEdge_")
foreign lib {
    ModuleInstanceFindFunction :: proc(module:rawptr,name:e.Name)->rawptr ---
    VMGetExecutorContext :: proc(vm:rawptr)->rawptr ---
    ExecutorInvoke :: proc(executor,fn:rawptr,args:[^]e.Value,count:u32,out:^e.Value,n:u32)->e.Result ---
}

// Isolate one call at a time, without inserting timers into production audio.
// process(0) does normal setup, configuration and copies but no sample loop.
bridges :: proc(pool:^processors.Pool,g:Graph) {
    loader:=processors.loader(pool)
    fmt.println("port, copy, budget, lookup, named0, cached0, packet0, packet128 (ns per call)")
    for &node in slice.reinterpret([]chip.Node,g.nodes) {
        shape:[4]u32
        id:=loader.open(loader.context_data,node.port,node.epoch,raw_data(shape[:]))
        assert(id!=0)
        defer loader.close(id)
        v:=(^processors.Processor)(id)
        vm:=&v.vm
        m:=e.VMGetActiveModule(vm.vm)
        executor:=VMGetExecutorContext(vm.vm)
        label:=e.name("process")
        fn:=ModuleInstanceFindFunction(m,label)
        assert(fn!=nil && executor!=nil)
        block:=make([]u32,v.bytes/4)
        defer delete(block)
        copy(block[:5],node.words[:])
        block[6]=0x8000|80<<8|60
        buf:=slice.reinterpret([]byte,block)
        arg:=e.ValueGenI32(0)
        out:e.Value
        ns:[7]i64
        for &value,phase in ns {
            times:[5]i64
            for &t in times {
                N :: 512
                e.budget(vm,processors.DSP_FUEL)
                start:=time.tick_now()
                for _ in 0..<N {
                    switch phase {
                    case 0:
                        copy(e.view(vm.memory)[v.offset:][:v.output],buf[:v.output])
                        data:=e.view(vm.memory)[v.offset:][:v.bytes]
                        copy(buf[20:v.header],data[20:v.header])
                        copy(buf[v.output:],data[v.output:])
                    case 1: e.budget(vm,processors.DSP_FUEL)
                    case 2: assert(ModuleInstanceFindFunction(m,label)==fn)
                    case 3:
                        ok,r:=e.invoke(vm,"process",0)
                        assert(ok==1 && r.code==0)
                    case 4: assert(ExecutorInvoke(executor,fn,&arg,1,&out,1).code==0)
                    case 5,6: assert(loader.process(id,raw_data(block),u32(len(block)),128 if phase==6 else 0)==1)
                    }
                }
                t=i64(time.tick_since(start))/N
            }
            slice.sort(times[:])
            value=times[2]
        }
        fmt.println(node.port,ns)
    }
}

// Measure the submitter separately so this instrumentation never affects
// the timed comparison. Include the worker wake and join in dispatch.
Dispatch :: struct {
    pool:workers.Realtime,
    stall:bool,
    last:time.Duration,
    fn:proc(rawptr,int,int),
    data:rawptr,
}

step :: proc(raw:rawptr,job,lane:int) {
    d:=cast(^Dispatch)raw
    if job==1 && intrinsics.atomic_load(&d.stall) {
        intrinsics.atomic_store(&d.stall,false)
        time.sleep(7*time.Millisecond)
    }
    d.fn(d.data,job,lane)
    if lane==0 {d.last=time.Duration(time.tick_now()._nsec)}
}

dispatch :: proc(raw:rawptr,jobs,width:int,data:rawptr,work:proc(rawptr,int,int))->int {
    d:=cast(^Dispatch)raw
    d.fn,d.data=work,data
    width_used:=workers.run_realtime(&d.pool,jobs,width,d,step)
    d.last=time.Duration(time.tick_now()._nsec)-d.last
    return width_used
}

prepare :: proc(raw:rawptr)->int {
    return workers.prepare_realtime(&(cast(^Dispatch)raw).pool)
}

waveform :: proc(links:[]chip.Cable)->int {
    for x,i in links {if x.output==3 {return i}}
    panic("starter waveform cable required")
}

paced :: proc(g:Graph,loader:chip.Loader,notes:int,stress:=false,loss_only:=false) {
    nodes:=slice.reinterpret([]chip.Node,g.nodes)
    links:=slice.reinterpret([]chip.Cable,g.links)
    wire:=waveform(links)
    original:=links[wire]
    defer links[wire]=original
    d:Dispatch
    defer workers.stop_realtime(&d.pool)
    m:=new(audio.Mixer)
    defer free(m)
    c:=&m.chip
    defer chip.destroy(c)
    c.executor={&d,prepare,dispatch}
    assert(chip.bake(c,nodes,links,loader))
    pcm:[256]f32
    chip.render(c,pcm[:])
    for i in 0..<notes {chip.midi(c,0x500090 | u32(36+i%64)<<8 | u32(i>>6))}
    waits:[128]time.Duration
    for &t in waits {
        pcm={}
        chip.render(c,pcm[:])
        t=d.last
    }
    slice.sort(waits[:])
    fmt.println("requested",notes,"warm voices",c.voices.previous,"lanes",c.voices.lanes,"join p50/p99",waits[64],waits[126])
    r:audio.Render_Ring
    trace:=audio.Trace{loss_only=loss_only}
    if stress {
        trace.calls=make([]audio.Trace_Row,4096)
        trace.polls=make([]audio.Trace_Row,12288)
        m.trace=&trace
        d.pool.trace_join=&trace.join_ns
        chip.prepare_midi(c)
    }
    defer {delete(trace.calls);delete(trace.polls)}
    audio.start_ring(&r,m,128)
    start:=time.tick_now()
    for !intrinsics.atomic_load(&r.ready) {
        assert(time.tick_since(start)<2*time.Second)
        time.sleep(100*time.Microsecond)
    }
    clock:=Device{ring=&r,requests=REQUESTS}
    if stress {clock.requests=3000;clock.delay=&d.stall}
    consumer:=thread.create(drain,.High,"Test device")
    consumer.data=&clock
    thread.start(consumer)
    edits:=0
    for i:=15;i<clock.requests;i+=30 {
        for intrinsics.atomic_load(&clock.reads)<=i {time.sleep(time.Millisecond)}
        if stress {assert(chip.enqueue(c,0x640090|u32(36+edits%64)<<8,time.tick_now()._nsec))}
        links[wire].output=0 if links[wire].output!=0 else original.output
        assert(chip.bake(c,nodes,links,loader))
        edits+=1
    }
    thread.destroy(consumer)
    reserve:=intrinsics.atomic_load(&r.goal)/2
    audio.stop_ring(&r)
    assert(clock.peak>0)
    if stress {
        maximum,elevated:=0,0
        assert(trace.called==clock.requests && trace.polled<=len(trace.polls))
        for call in trace.calls[:trace.called] {
            maximum=max(maximum,call.goal)
            if call.goal>256 {elevated+=1}
        }
        report_pacing(&trace)
        fmt.println("loss only",loss_only,"peak goal",maximum,"above floor",elevated,"misses expected during injected straggler")
    }
    fmt.println("late events",c.timeline.late,"overflow",c.timeline.overflow)
    fmt.println("pressure cuts",c.voices.pressure_cuts,"last estimate us",int(c.voices.last_load_ns/1000),"attack cuts",c.voices.attack_cuts,"overruns",c.voices.overloads)
    fmt.println("reserve frames",reserve,"edits",edits,"short reads",clock.short,"of",clock.requests,"scheduler late",clock.late,"voices",c.voices.previous,"stolen",c.voices.stolen,"peak",clock.peak)
}

// After both threads stop, pair the first poll after sleeping with the
// latest callback entry. A callback can race the poll, so use observed
// consumption to identify it. Continuous refill has no wake sample.
report_pacing :: proc(trace:^audio.Trace) {
    depth,wake,join:[dynamic]i64
    defer {delete(depth);delete(wake);delete(join)}
    missing:=u64(0)
    calls:=trace.calls[:trace.called]
    for call in calls {
        append(&depth,i64(call.left))
        missing+=call.missing
    }
    asleep:=false
    for poll in trace.polls[:trace.polled] {
        if poll.end_ns!=0 {
            append(&join,poll.join_ns/1000)
            if asleep && poll.consumed>0 {
                delay:=poll.start-calls[poll.consumed/128-1].start
                if delay>=0 {append(&wake,delay/1000)}
            }
        }
        asleep=poll.end_ns==0
    }
    units:=[3]string{"queued_frames","wake_us","join_us"}
    for values,i in ([3][]i64{depth[:],wake[:],join[:]}) {
        n:=len(values)
        if n==0 {continue}
        slice.sort(values)
        fmt.println(units[i],"samples",n,"min",values[0],
            "p50",values[(n-1)/2],"p95",values[n-1-n/20],"p99",values[n-1-n/100],"max",values[n-1])
    }
    fmt.println("missing frames",missing)
}

// Match production ownership. A slow graph edit must never block the
// simulated device, and the callback must not do work on behalf of the editor.
REQUESTS :: 750
Device :: struct {
    ring:^audio.Render_Ring,
    requests:int,
    delay:^bool,
    reads,short,late:int,
    peak:f32,
}

drain :: proc(t:^thread.Thread) {
    device:=cast(^Device)t.data
    pcm:[256]f32
    start:=time.tick_now()
    for i in 0..<device.requests {
        due:=time.Duration(ns_at(i*128))
        when ODIN_OS==.Windows {
            // Avoid coarse Sleep rounding in this test clock only.
            for time.tick_since(start)<due {intrinsics.cpu_relax()}
        } else {
            if left:=due-time.tick_since(start);left>0 {time.sleep(left)}
        }
        if time.tick_since(start)>=time.Duration(ns_at((i+1)*128)) {device.late+=1}
        if audio.take(device.ring,pcm[:])<128 {device.short+=1}
        // Skip one wake twice, then hold one real worker through two
        // deadlines. The device clock continues to drain independently.
        if device.delay!=nil && i==1500 {intrinsics.atomic_store(device.delay,true)}
        if device.delay==nil || (i!=300 && i!=750) {audio.notify(device.ring)}
        intrinsics.atomic_store(&device.reads,i+1)
        for x in pcm {device.peak=max(device.peak,abs(x))}
    }
}
