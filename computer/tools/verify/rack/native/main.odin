// Replay the exact controls and pin indices observed at the browser mixer.
package main

import "core:encoding/json"
import "core:fmt"
import "../../../../core/wasm/edge"
import "core:os"
import "core:slice"
import "core:time"
import "../../../../hosts/native/odin/processors"
import "../../../../hosts/native/odin/workers"
import "../../../../shared/chip"
import "../../../../core/assets"

Graph :: struct { nodes,links:[]u32 }
read :: proc(path:string) -> []byte {
    data,err:=os.read_entire_file(path,context.allocator)
    assert(err==nil,path)
    return data
}

main :: proc() {
    edge.LogOff()
    g:Graph
    err:=json.unmarshal(read("target/rack/matched/graph.json"),&g,.JSON)
    assert(err==nil && len(g.nodes)==150 && len(g.links)==88)
    pool:processors.Pool
    defer processors.destroy(&pool)
    for i in 0..<15 {
        dir:="carts/oscilloscope" if i==4 else fmt.tprintf("target/rack/generated/rack_%d",i)
        data:=read(fmt.tprintf("%s/dsp.wasm",dir))
        m,why:=assets.scan(data,.Compile)
        assert(why=="")
        pool.sources[u32(i)]={g.nodes[10*i+1],m.maximum if m.max_present else 65536,data}
    }
    for args in ([3][2]int{{64,1},{256,1},{64,4}}) {
        measure(&pool,g,args.x,args.y)
    }
}

measure :: proc(pool:^processors.Pool,g:Graph,count,layers:int) {
    lanes:workers.Realtime
    c:chip.Chip
    defer chip.destroy(&c)
    defer workers.stop_realtime(&lanes)
    c.executor={&lanes,workers.prepare_realtime,workers.run_realtime}
    nodes: [dynamic]chip.Node
    links: [dynamic]chip.Cable
    defer delete(nodes)
    defer delete(links)
    for layer in 0..<layers {
        shift:=u32(layer*15)
        for x in slice.reinterpret([]chip.Node,g.nodes) {
            n:=x
            n.port+=shift
            n.key+=shift
            if n.source!=0 { n.source+=shift }
            pool.sources[n.port]=pool.sources[x.port]
            append(&nodes,n)
        }
        for x in slice.reinterpret([]chip.Cable,g.links) {
            append(&links,chip.Cable{x.src+shift,x.output,x.dst+shift,x.input})
        }
    }
    ok:=chip.bake(&c,nodes[:],links[:],processors.loader(pool))
    assert(ok)
    c.voices.offline=true
    pcm:[256]f32
    chip.render(&c,pcm[:])
    for i in 0..<count { chip.midi(&c,0x500090 | u32(36+i%64)<<8 | u32(i>>6)) }
    samples:[64*256]f32
    for i in 0..<256 {
        pcm={}
        chip.render(&c,pcm[:])
        if i<64 { copy(samples[256*i:],pcm[:]) }
    }
    assert(c.voices.count==count)
    data:=read(fmt.tprintf("target/rack/matched/c3.%d.%d.224.bin",count,layers))
    assert(len(data)==size_of(samples))
    diff,peak:f32
    for x,i in slice.reinterpret([]f32,data) {
        diff=max(diff,abs(samples[i]-x))
        peak=max(peak,abs(samples[i]))
    }
    fmt.println("notes",count,"layers",layers,"max PCM delta",diff,"peak",peak)
    assert(peak>0 && diff<0.00001, "native patch diverged from browser PCM")
    for _ in 0..<3 {
        times:[224]i64
        late:=0
        for &t in times {
            pcm={}
            start:=time.tick_now()
            chip.render(&c,pcm[:])
            t=i64(time.tick_since(start))
            if t>1_000_000_000*128/48000 { late+=1 }
        }
        slice.sort(times[:])
        fmt.println("p50_us",times[112]/1000,"p99_us",times[221]/1000,"late",late)
    }
}
