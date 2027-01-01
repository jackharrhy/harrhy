package main

import "core:testing"
import "../../sdk/odin/pattern"
import "core:os"
import "base:runtime"
import "core:fmt"
import st ".."
import "../../sdk/odin/pins"

@(test)
attached_score :: proc(t:^testing.T) {
    // An empty dense XM pattern with two orders sharing the same cells.
    xm: [350]byte
    copy(xm[:],"Extended Module: ")
    xm[58],xm[59],xm[60],xm[61]=4,1,20,1
    xm[64],xm[68],xm[70],xm[72]=2,1,1,1
    xm[76],xm[78]=6,125
    xm[336],xm[341],xm[343]=9,1,5
    bytes:[128]byte
    score:pattern.Score
    testing.expect(t,pattern.init(&score,bytes[:],"Test",120,2,1,1,[]u8{0,0}))
    testing.expect(t,st_open_view(nil,0)==nil && st_open_view(&xm[0],len(xm)-1)==nil)
    for data,i in ([2][]byte{score.data,xm[:]}) {
        view:=st_open_view(raw_data(data),u32(len(data)))
        if view==nil {testing.fail_now(t,"Missing score view")}
        defer st_close(view)
        v:=View{order=1}
        st_info(view,&v)
        testing.expect(t,v.lanes==1 && v.orders==2 && v.rows==i32(2-i))
        testing.expect(t,st_sampled(view)==i32(i))
        testing.expect(t,view.graph==nil && view.module.data==nil)
        testing.expect(t,st_edit(view,&v,-1)==1)
        copy_bytes:[350]byte
        n:=st_data(view,&copy_bytes[0],len(copy_bytes))
        testing.expect(t,int(n)==len(data) && string(copy_bytes[:n])!=string(data))
        testing.expect(t,st_replace(view,raw_data(data),n)==1)
        testing.expect(t,st_data(view,&copy_bytes[0],n)==n && string(copy_bytes[:n])==string(data))
        st_play(view,1)
        pcm:=[2]f32{1,1}
        st_render(view,&pcm[0],1)
        st_info(view,&v)
        testing.expect(t,pcm=={} && v.playing== -1 && st_cue(view,0)==0)
        testing.expect(t,view.graph==nil && view.frames==0 && view.module.data==nil)
    }
}

when #config(PATTERN_ROUTE_TEST,false) {
    // Keep every chip in the schedule. Pull the real mixer before and after
    // unplugging Samples so even an accidental parallel player fails this test.
    @(test)
    sample_cable :: proc(t:^testing.T) {
        check_sample_cable(t)
    }
}

check_sample_cable :: proc(t:^testing.T) {
    path:=os.get_env("PATTERN_ROUTE_XM",context.temp_allocator)
    data,err:=os.read_entire_file(path,context.temp_allocator)
    if err!=nil {testing.fail_now(t,"Missing XM test file")}
    // Mutate the C-owned graph with the same allocator as st_open and st_close.
    context.allocator=runtime.default_context().allocator
    d:=st_open_full(raw_data(data),u32(len(data)))
    if d==nil {testing.fail_now(t,"Invalid module or Ensemble")}
    defer st_close(d)
    st_play(d,1)
    g:=d.graph
    port:=u32(d.sequencer+1)
    pin,found:=pins.lookup(pins.outputs(g.modules[port-1].schema.layout),"Samples")
    if !found {testing.fail_now(t,"Missing Samples pin")}
    index:= -1
    for e,i in g.cables {if e.src==port && e.output==pin {index=i}}
    if index<0 {testing.fail_now(t,"No Samples cable")}
    cable:=g.cables[index]
    for stage in 0..<3 {
        if stage==1 {ordered_remove(&g.cables,index)}
        if stage==2 {append(&g.cables,cable)}
        if !st.publish(g) {testing.fail_now(t,"Could not rewire the graph")}
        peak:=f32(0)
        for i in 0..<1024 {
            pcm:[256]f32
            st_render(d,&pcm[0],128)
            if i<16 {continue} // drain the graph transition fade
            for v in pcm {peak=max(peak,abs(v))}
        }
        fmt.printf("Samples stage %d, processors %d, peak %.8f\n",stage,len(g.nodes),peak)
        testing.expect(t,peak==0 if stage==1 else peak>0)
    }
}

@(test)
sampled_project :: proc(t:^testing.T) {
    data:=#load("../../shared/song/fixture.fsng",[]byte)
    d:=st_open(raw_data(data),u32(len(data)))
    if d==nil {testing.fail_now(t,"Sample bank could not open")}
    defer st_close(d)
    testing.expect(t,d.playing==0 && d.frames==0)
    for m in d.graph.modules {
        testing.expect(t,m.schema.app!="sn76489" && m.schema.app!="aypsg" && m.schema.app!="dmgapu",m.schema.app)
    }
}
