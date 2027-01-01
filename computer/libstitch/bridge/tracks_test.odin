package main

import "core:testing"
import "base:runtime"
import st ".."
import "../../shared/chip"
import pat "../../carts/sequencer/dsp"
import s "../../sdk/odin/signal"
import "../../shared/song"

@(test)
channel_taps :: proc(t:^testing.T) {
    kernel:=pat.kernel()
    if kernel.outputs<4+song.MAX_TRACKS {testing.fail_now(t,"Sampler publishes only the stereo mix")}
    state:pat.State
    data:=#load("../../shared/song/fixture.fsng",[]byte)
    if !pat.prepare_score(&state,data) {testing.fail_now(t,"Could not prepare sample")}
    defer pat.release(&state)
    frame:=s.Frame{state=&state}
    packet: [s.QUANTUM*(8+song.MAX_TRACKS)]s.Stereo
    kernel.block(&frame,raw_data(packet[:]),s.QUANTUM)
    for sample,i in packet[6*s.QUANTUM:7*s.QUANTUM] {
        testing.expect(t,sample==packet[7*s.QUANTUM+i])
    }
}

// A single impulse with two different volume columns. Both channels
// refer to the same sample and the second instrument reverses polarity.
diagnostic_xm :: proc(x:[]byte) {
    copy(x,"Extended Module: ")
    x[37],x[58],x[59],x[60],x[61]=26,4,1,20,1
    x[64],x[68],x[70],x[72],x[74],x[76],x[78]=1,2,1,2,1,6,125
    x[336],x[341],x[343]=9,1,10
    x[345],x[346],x[347]=49,1,0x30
    x[350],x[351],x[352]=49,1,0x20
    for i in 0..<2 {
        ins:=x[355+i*319:]
        ins[0],ins[1],ins[27],ins[29]=7,1,1,40
        ins[263],ins[275],ins[278]=16,64,128
        ins[303],ins[304]=96,160
        if i==1 {ins[303],ins[304]=160,96}
    }
}

@(test)
track_impulses :: proc(t:^testing.T) {
    data:[355+2*319]byte
    diagnostic_xm(data[:])
    for instrument in 1..=2 {
        data[346]=u8(instrument)
        state:pat.State
        if !pat.prepare_score(&state,data[:]) {testing.fail_now(t,"Impulse score failed validation")}
        defer pat.release(&state)
        frame:=s.Frame{state=&state}
        packet:[s.QUANTUM*(8+song.MAX_TRACKS)]s.Stereo
        delay:[s.QUANTUM]s.Stereo
        for block in 0..<2 {
            pat.block(&frame,raw_data(packet[:]),s.QUANTUM)
            for i in 0..<s.QUANTUM {
                a,b:=packet[7*s.QUANTUM+i],packet[8*s.QUANTUM+i]
                if block==0 && i==0 {
                    testing.expect(t,b.x>0 && abs(a.x)==2*b.x)
                    testing.expect(t,(a.x>0)==(instrument==1))
                }
                testing.expect(t,packet[6*s.QUANTUM+i]==(a+b)*state.track.im.master)
                wet:=b+delay[i]
                if block==0 {testing.expect(t,wet==b)}
                else {testing.expect(t,b=={} && wet==delay[i])}
                delay[i]=a
            }
        }
    }
}

// A test effect with an exact quantum of history makes swapped ports and
// sub-block offsets visible without interpreting a wet/dry ramp.
quantum_delay :: proc()->s.Kernel {
    return {state_bytes=size_of([s.QUANTUM]s.Stereo),inputs=1,outputs=1,configure=delay_configure,block=delay_block}
}
delay_configure :: proc(f:^s.Frame,w:s.Words)->bool {return false}
delay_block :: proc(f:^s.Frame,data:[^]s.Stereo,n:int) {
    previous:=cast(^[s.QUANTUM]s.Stereo)f.state
    copy(data[s.QUANTUM:s.QUANTUM+n],previous[:n])
    copy(previous[:],data[:n])
}
@(test)
insert_on_one_track :: proc(t:^testing.T) {
    context.allocator=runtime.default_context().allocator
    scene_text :: `{
        nodes=[{id=1 app="sequencer" w=320 h=240}{id=2 app="probe_delay" w=240 h=180}
               {id=3 app="sum" w=240 h=180}{id=4 app="speakers" w=240 h=180}]
        links=[{from=0 output="T01" to=1 input="in"}
               {from=0 output="T02" to=2 input="b"}
               {from=1 to=2 input="a"}{from=2 to=3 input="in"}]
    }`
    catalog:[len(modules)+1]st.Module
    copy(catalog[:],modules[:])
    catalog[len(modules)]={{"probe_delay","audio:in"},quantum_delay,{},false}
    g:st.Graph
    defer st.dispose(&g)
    if !st.init(&g,scene_text,catalog[:]) {testing.fail_now(t,"Invalid routing graph")}
    xm:[993]byte
    diagnostic_xm(xm[:])
    g.assets[0]=xm[:]
    if !st.publish(&g) {testing.fail_now(t,"Failed to publish")}
    d:=new(Project)
    defer free(d)
    d.graph=&g
    st_play(d,1)
    dry:[s.QUANTUM]s.Stereo
    for i in 0..<2 {
        pcm:[2*s.QUANTUM]f32
        st_render(d,&pcm[0],s.QUANTUM)
        src:=chip.lookup(g.device.active,1).state.frame.outputs
        wet:=chip.lookup(g.device.active,2).state.frame.outputs
        mixed:=chip.lookup(g.device.active,3).state.frame.outputs
        testing.expect(t,mixed[0].x>0)
        for frame,j in dry {
            testing.expect(t,wet[j]==frame)
            if i==0 {testing.expect(t,src[4*s.QUANTUM+j].x==src[5*s.QUANTUM+j].x*2)}
        }
        copy(dry[:],src[4*s.QUANTUM:][:s.QUANTUM])
    }
}
