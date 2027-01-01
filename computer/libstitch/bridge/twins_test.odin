package main

import "base:runtime"
import "core:fmt"
import "core:slice"
import "core:testing"
import "core:time"
import st ".."
import "../../shared/chip"
import "../../shared/song"
import "../../sdk/odin/pins"
import s "../../sdk/odin/signal"
import pat "../../carts/sequencer/dsp"

BENCH_TWINS :: #config(PATTERN_TWIN_BENCH,false)
Twin_Ports :: struct {pattern,scope:u32, samples:chip.Cable}

// Compile another occurrence of the same Workshop definition on this device.
add_ensemble :: proc(t:^testing.T,g:^st.Graph)->(ports:Twin_Ports) {
    first:=len(g.nodes)
    definition:=sampled_scene if #config(PATTERN_SAMPLED_ONLY,true) else scene
    if !st.init(g,definition,modules[:]) {testing.fail_now(t,"Could not compile Ensemble")}
    for &n in g.nodes[first:] {
        switch g.modules[n.port-1].schema.app {
        case "sequencer":
            ports.pattern=n.port
            n.words[3]=s.CLOCK_REQUEST
            g.assets[n.port-1]=#load(#config(PATTERN_TWIN_BANK,"../../shared/song/fixture.fsng"),[]byte)
        case "oscilloscope": ports.scope=n.port
        }
    }
    data:=g.assets[ports.pattern-1]
    slots:=0
    if len(data)>73 && string(data[:4])=="Exte" {slots=int(data[72])}
    else {
        doc,issue:=song.open_document(data,make([]byte,song.SCRATCH_BYTES,context.temp_allocator))
        if issue!="" {testing.fail_now(t,issue)}
        slots=doc.im.t[.Instruments].count
    }
    tracks:=int(data[68]) if string(data[:4])=="Exte" else 0
    if !add_slots(g,ports.pattern,slots,tracks) {testing.fail_now(t,"Cannot build sampler branches")}
    if ports.pattern==0 || ports.scope==0 {testing.fail_now(t,"Missing Pattern or scope")}
    layout:=pins.outputs(g.modules[ports.pattern-1].schema.layout)
    pin,ok:=pins.lookup(layout,"Samples")
    for link in g.cables {
        if link.dst==ports.scope && (g.modules[link.src-1].schema.app=="track_mixer" || ok && link.src==ports.pattern && link.output==pin) {ports.samples=link;return}
    }
    testing.fail_now(t,"Missing Samples connection")
}

// Inspect the cable feeding the speakers before the device-wide transition fade.
speaker_input :: proc(g:^st.Graph,ports:Twin_Ports)->[]s.Stereo {
    return chip.lookup(g.device.active,ports.scope).state.frame.outputs[:s.QUANTUM]
}

sampler :: proc(g:^st.Graph,ports:Twin_Ports)->^pat.State {
    instance:=cast(^st.Instance)chip.lookup(g.device.active,ports.pattern).state.instance
    return cast(^pat.State)raw_data(instance.dsp.states)
}

@(test)
independent_pattern_routes :: proc(t:^testing.T) {
    context.allocator=runtime.default_context().allocator
    pair,control:st.Graph
    defer st.dispose(&pair)
    defer st.dispose(&control)
    a:=add_ensemble(t,&pair)
    b:=add_ensemble(t,&pair)
    ref:=add_ensemble(t,&control)
    if !st.publish(&pair) || !st.publish(&control) {testing.fail_now(t,"Graph publication failed")}
    mix,solo:=new(Project),new(Project)
    defer free(mix)
    defer free(solo)
    mix.graph,solo.graph=&pair,&control
    st_play(mix,1)
    st_play(solo,1)
    silence:[s.QUANTUM]s.Stereo
    pcm,reference:[2*s.QUANTUM]f32
    EDITS :: 256 when BENCH_TWINS else 2
    INTERVAL :: 67 // Span at least one fixture row and drift relative to the beat.
    rewires:[EDITS]time.Duration
    draws:=make([]time.Duration,(EDITS+1)*INTERVAL,context.temp_allocator)
    audible:[2]int
    first_a,first_b:^pat.State
    first_row:int
    for &sample,i in draws {
        stage:=i/INTERVAL
        if i>0 && i%INTERVAL==0 {
            start:=time.tick_now()
            if stage%2==1 {
                for cable,k in pair.cables {
                    if cable==a.samples {ordered_remove(&pair.cables,k);break}
                }
            } else {append(&pair.cables,a.samples)}
            if !st.publish(&pair) {testing.fail_now(t,"Rewire rejected")}
            rewires[stage-1]=time.tick_since(start)
        }
        start:=time.tick_now()
        st_render(mix,&pcm[0],s.QUANTUM)
        sample=time.tick_since(start)
        st_render(solo,&reference[0],s.QUANTUM)
        expected:=speaker_input(&control,ref)
        if !slice.equal(expected,silence[:]) {audible[stage%2]+=1}
        if !slice.equal(speaker_input(&pair,b),expected) {testing.fail_now(t,"B changed during A's edit")}
        if !slice.equal(speaker_input(&pair,a),silence[:] if stage%2==1 else expected) {
            testing.fail_now(t,"A failed to follow Samples cable")
        }
        if (i%INTERVAL)*s.QUANTUM>=s.FADE {
            scale:=f32(1 if stage%2==1 else 2)
            for x,j in pcm {
                if x!=clamp(scale*reference[j],-1,1) {testing.fail_now(t,"Incorrect speaker mix")}
            }
        }
        va,vb,vr:=sampler(&pair,a),sampler(&pair,b),sampler(&control,ref)
        if i==0 {first_a,first_b=va,vb}
        if i%INTERVAL==0 {first_row=va.track.row}
        if i%INTERVAL==INTERVAL-1 {testing.expect(t,va.track.row!=first_row)}
        if va==vb || va!=first_a || vb!=first_b || va.frame!=mix.frames || vb.frame!=mix.frames ||
           va.track.frame!=vr.track.frame || vb.track.frame!=vr.track.frame ||
           va.track.row!=vr.track.row || vb.track.row!=vr.track.row {
            testing.fail_now(t,"Pattern sampler clocks diverged")
        }
    }
    testing.expect(t,audible[0]>0 && audible[1]>0)
    if BENCH_TWINS {
        report :: proc(name:string,d:[]time.Duration) {
            slice.sort(d)
            missed:=0
            for ns in d {if ns>=s.QUANTUM*time.Second/s.RATE {missed+=1}}
            fmt.printf("%s n=%d p50/p95/p99/max us %.3f/%.3f/%.3f/%.3f missed=%d\n",
                       name,len(d),f64(d[len(d)/2])/1000,f64(d[len(d)*95/100])/1000,
                       f64(d[len(d)*99/100])/1000,f64(d[len(d)-1])/1000,missed)
        }
        combined:[EDITS]time.Duration
        for d,j in rewires {combined[j]=d+draws[(j+1)*INTERVAL]}
        fmt.printf("Processors %d, sounding reference blocks connected/disconnected %v\n",len(pair.nodes),audible)
        report("publish",rewires[:])
        report("publish+first block",combined[:])
        report("render",draws[:])
    }
}
