package main

import "core:testing"
import "base:runtime"
import st ".."
import "../../shared/chip"
import "core:strings"
import "../../shared/song"
import seq "../../carts/sequencer/dsp"
import "../../sdk/odin/pins"
import s "../../sdk/odin/signal"

@(test)
expanded_channels :: proc(t:^testing.T) {
    context.allocator=runtime.default_context().allocator
    for cut in 0..=2 {
        data:[993]byte
        diagnostic_xm(data[:])
        view:=st_open(&data[0],len(data))
        if view==nil {testing.fail_now(t,"XM failed to open")}
        defer st_close(view)
        g:=view.graph
        mixer:u32
        for m,i in g.modules {if m.schema.app=="track_mixer" {mixer=u32(i+1)}}
        if mixer==0 {testing.fail_now(t,"No authored channel mix")}
        source:=u32(view.sequencer+1)
        for e in g.cables {
            if e.src==source && e.output==3 {testing.fail_now(t,"Stereo bypass in expanded project")}
        }
        if cut!=0 {
            for e,i in g.cables {
                if e.dst==mixer && e.input==u32(cut-1) {ordered_remove(&g.cables,i);break}
            }
        }
        if !st.publish(g) {testing.fail_now(t,"Invalid expanded topology")}
        st_play(view,1)
        pcm:[2*s.QUANTUM]f32
        st_render(view,&pcm[0],s.QUANTUM)
        stems:=chip.lookup(g.device.active,source).state.frame.outputs
        out:=speaker_input(g,{scope=u32(view.scope+1)})
        testing.expect(t,stems[4*s.QUANTUM].x>0 && stems[5*s.QUANTUM].x>0)
        for x,i in out {
            sum:s.Stereo
            if cut!=1 {sum+=stems[4*s.QUANTUM+i]}
            if cut!=2 {sum+=stems[5*s.QUANTUM+i]}
            testing.expect(t,x==sum*view.module.im.master)
        }
    }
}

@(test)
sampler_pcm :: proc(t:^testing.T) {
    context.allocator=runtime.default_context().allocator
    for split in ([2]bool{false,true}) {
        graph:st.Graph
        defer st.dispose(&graph)
        if !st.init(&graph,sampled_scene,modules[:]) || !add_slots(&graph,1,2) {testing.fail_now(t,"Invalid sampled graph")}
        data:[993]byte
        diagnostic_xm(data[:])
        if split {data[351]=2}
        graph.assets[0]=data[:]
        pin,ok:=pins.lookup(pins.outputs(schema_sampler.layout),"PCM")
        if !ok {testing.fail_now(t,"Sampler must publish stereo PCM independently of the register bus")}
        // The first consumer precedes its sampler. The second follows it.
        for cable,i in graph.cables {
            if cable.dst==2 {graph.cables[i]={5,pin,2,0}}
        }
        sink:=graph.nodes[2]
        sink.port=u32(len(graph.nodes)+1)
        append(&graph.modules,graph.modules[2])
        append(&graph.nodes,sink)
        append(&graph.assets,[]byte{})
        append(&graph.cables,chip.Cable{7,pin,sink.port,0})
        if !st.publish(&graph) {testing.fail_now(t,"Cannot connect sampler PCM")}
        view:=new(Project)
        defer free(view)
        view.graph=&graph
        st_play(view,1)
        pcm:[2*s.QUANTUM]f32
        st_render(view,&pcm[0],s.QUANTUM)
        lanes:=sampler(&graph,{pattern=1}).track
        data_a:=song.sampler_scope(&lanes,1)
        observed:=speaker_input(&graph,{scope=2})
        if len(data_a)!=s.QUANTUM || observed[0].x<=0 {testing.fail_now(t,"No live PCM on the connected sampler")}
        for sample,i in observed {testing.expect(t,sample==data_a[i])}
        data_b:=song.sampler_scope(&lanes,2)
        other:=chip.lookup(graph.device.active,7).state.frame.outputs[s.QUANTUM:2*s.QUANTUM]
        testing.expect(t,other[0].x<0 if split else other[0]=={})
        for sample,i in other {testing.expect(t,sample==data_b[i])}
        for link,i in graph.cables {
            if link.src==5 && link.output==0 {ordered_remove(&graph.cables,i);break}
        }
        if !st.publish(&graph) {testing.fail_now(t,"Cannot remove slot")}
        st_render(view,&pcm[0],s.QUANTUM)
        for sample in speaker_input(&graph,{scope=2}) {testing.expect(t,sample=={})}
    }
}

@(test)
editor_is_a_view :: proc(t:^testing.T) {
    manifest :: #load("../../carts/pattern/cart.kv3",string)
    for token in ([]string{"dsp.wasm","send:","events_out:","clock:"}) {
        testing.expect(t,!strings.contains(manifest,token),token)
    }
}

@(test)
instrument_wiring :: proc(t:^testing.T) {
    xm:[993]byte
    diagnostic_xm(xm[:])
    xm[351]=2
    for source in 0..=2 {
        state:seq.State
        if !seq.prepare_score(&state,xm[:]) {testing.fail_now(t,"Invalid diagnostic")}
        defer seq.release(&state)
        g:=&state.track
        testing.expect(t,song.patch_instrument(g,1,source))
        testing.expect(t,song.patch_instrument(g,2,2))
        testing.expect(t,!song.patch_instrument(g,1,3))
        output:[128]song.Stereo
        song.render_at(g,output[:],0,nil,0)
        a,b:=song.sampler_scope(g,1),song.sampler_scope(g,2)
        if len(a)==0 || len(b)==0 {testing.fail_now(t,"Missing scope")}
        testing.expect(t,b[0].x<0)
        expected:=[3]f32{0,-2,2};testing.expect(t,a[0].x==expected[source]*b[0].x)
        testing.expect(t,output[0]==(a[0]+b[0])*g.im.master)
    }
}

@(test)
patched_scopes :: proc(t:^testing.T) {
    context.allocator=runtime.default_context().allocator
    for source in 0..=2 {
        graph:st.Graph
        defer st.dispose(&graph)
        if !st.init(&graph,sampled_scene,modules[:]) || !add_slots(&graph,1,2) {testing.fail_now(t,"Invalid song graph")}
        data:[993]byte
        diagnostic_xm(data[:])
        data[351]=2
        graph.assets[0]=data[:]
        for cable,i in graph.cables {
            if cable.dst==5 && cable.input==0 {
                if source==0 {ordered_remove(&graph.cables,i)}
                else {graph.cables[i].src=u32(2*source+2)}
                break
            }
        }
        if !st.publish(&graph) {testing.fail_now(t,"Graph rejected")}
        view:=new(Project)
        defer free(view)
        view.graph=&graph
        st_play(view,1)
        pcm:[256]f32
        st_render(view,&pcm[0],128)
        v:=sampler(&graph,{pattern=1})
        testing.expect(t,v.track.routes[0].source==source)
        testing.expect(t,v.track.routes[1].source==2)
        scopes:[2][257]u32
        for &scope,i in scopes {
            testing.expect(t,chip.monitor(&graph.device,u32(5+i*2),1,scope[:])==257)
            value:=i16(scope[256])
            if i==1 || source==2 {testing.expect(t,value<0)}
            else if source==1 {testing.expect(t,value>0)}
            else {testing.expect(t,value==0)}
        }
        testing.expect(t,chip.lookup(graph.device.active,2).state.frame.outputs[0].x>0 if source==1 else chip.lookup(graph.device.active,2).state.frame.outputs[0].x<0)
    }
}
