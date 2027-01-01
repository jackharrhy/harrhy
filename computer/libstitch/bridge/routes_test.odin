package main

import "core:os"
import "base:runtime"
import "core:fmt"
import "core:testing"
import st ".."
import "../../sdk/odin/pins"

when #config(PATTERN_ROUTE_TEST,false) {
    // Keep every chip in the schedule. Pull the real mixer before and after
    // unplugging Samples so even an accidental parallel player fails this test.
    @(test)
    sample_cable :: proc(t:^testing.T) {
        path:=os.get_env("PATTERN_ROUTE_XM",context.temp_allocator)
        data,err:=os.read_entire_file(path,context.temp_allocator)
        if err!=nil {testing.fail_now(t,"Missing XM test file")}
        // Mutate the C-owned graph with the same allocator as st_open and st_close.
        context.allocator=runtime.default_context().allocator
        d:=st_open_full(raw_data(data),u32(len(data)))
        if d==nil {testing.fail_now(t,"Invalid module or Ensemble")}
        defer st_close(d)
        st_play(d,1)
        g:=&d.graph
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
}
