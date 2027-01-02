// Replay the exact controls and pin indices observed at the browser mixer.
package main

import "core:encoding/json"
import "core:fmt"
import "core:math"
import wt "../../../../core/wasm/wasmtime"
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
    g:Graph
    raw:=read("target/rack/matched/graph.json")
    defer delete(raw)
    err:=json.unmarshal(raw,&g,.JSON)
    defer delete(g.nodes)
    defer delete(g.links)
    assert(err==nil && len(g.nodes)==150 && len(g.links)==88)
    pool:processors.Pool
    defer {
        for port,src in pool.sources {if port<15 {delete(src.code)}}
        processors.destroy(&pool)
    }
    for i in 0..<15 {
        dir:="carts/oscilloscope" if i==4 else fmt.tprintf("target/rack/generated/rack_%d",i)
        data:=read(fmt.tprintf("%s/dsp.wasm",dir))
        m,why:=assets.scan(data,.Compile)
        assert(why=="" && m.imports==0 && m.data_at==0)
        pool.sources[u32(i)]={g.nodes[10*i+1],m.maximum if m.max_present else 65536,data}
    }
    profile:="linked"
    if len(os.args)>1 {profile=os.args[1]}
    if profile=="production" {profile="sandbox"}
    if len(os.args)<=2 || os.args[2]!="recovery" {
        fmt.println("profile",profile,"lanes",os.get_env("COMPUTER_AUDIO_LANES",context.temp_allocator))
    }
    loader:=processors.loader(&pool)
    switch profile {
    case "linked":
        for _,src in pool.sources {
            if !processors.available(src.code) {panic("rebuild the trusted benchmark")}
        }
        for port in pool.sources {pool.native[port]=true}
    case "sandbox","wasmtime":
    case "sandbox-scalar": loader.batch_width=nil
    case "bridges": bridges(&pool,g); return
    case: panic("unknown profile")
    }
    if len(os.args)>2 {
        if os.args[2]=="hold" || os.args[2]=="repeat" {
            measure(&pool,g,256,1,loader)
            if os.args[2]=="repeat" {
                compiled:=pool.modules.compile_time
                measure(&pool,g,256,1,loader)
                assert(pool.modules.compile_time==compiled,"second patch recompiled its modules")
            }
            return
        }
        if os.args[2]=="performance" {
            assert(len(os.args)>3,"pass local PPQ MIDI or unlooped Live arrangement files")
            for path in os.args[3:] {performance(g,loader,path)}
            return
        }
        if os.args[2]=="paced-stress" {
            paced(g,loader,256,true)
            paced(g,loader,256,true,true)
            return
        }
        if os.args[2]=="recovery" {recovery(g,loader,os.args[3:]);return}
        assert(os.args[2]=="paced")
        paced(g,loader,64)
        paced(g,loader,256)
        return
    }
    for args in ([3][2]int{{64,1},{256,1},{64,4}}) {
        measure(&pool,g,args.x,args.y,loader)
    }
}

measure :: proc(pool:^processors.Pool,g:Graph,count,layers:int,loader:chip.Loader) {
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
            pool.native[n.port]=pool.native[x.port]
            append(&nodes,n)
        }
        for x in slice.reinterpret([]chip.Cable,g.links) {
            append(&links,chip.Cable{x.src+shift,x.output,x.dst+shift,x.input})
        }
    }
    before:=time.tick_now()
    ok:=chip.bake(&c,nodes[:],links[:],loader)
    if layers==1 {
        fmt.println("bake",time.tick_since(before),"modules",wt.module_count(&pool.modules),"instances",wt.module_loads(&pool.modules),"compile",pool.modules.compile_time)
    }
    assert(ok)
    c.voices.offline=true
    pcm:[256]f32
    chip.render(&c,pcm[:])
    for i in 0..<count { chip.midi(&c,0x500090 | u32(36+i%64)<<8 | u32(i>>6)) }
    samples:[128*256]f32
    for i in 0..<256 {
        pcm={}
        chip.render(&c,pcm[:])
        if i<64 { copy(samples[256*i:],pcm[:]) }
    }
    assert(c.voices.count==count)
    linked,poly,width:=0,0,1
    for step in c.active.steps {
        proc_state:=(^processors.Processor)(step.state.instance)
        assert((proc_state.linked!=nil)==pool.native[step.node.port],"unexpected DSP backend")
        assert((proc_state.vm.vm!=nil)!=pool.native[step.node.port],"wrong sandbox executor")
        if proc_state.linked!=nil {linked+=1}
        if step.state.poly {poly+=1}
    }
    if len(c.active.parts)>0 {width=max(width,len(c.active.parts[0].indices))}
    fmt.println("notes",count,"layers",layers,"linked",linked,"wasmtime",len(c.active.steps)-linked,"poly",poly,"batch",width)
    for _ in 0..<3 {
        times,slowest:[224]i64
        late:=0
        for &t,i in times {
            pcm={}
            start:=time.tick_now()
            chip.render(&c,pcm[:])
            t=i64(time.tick_since(start))
            if t>1_000_000_000*128/48000 { late+=1 }
            for &part in c.active.parts {
                if part.population>0 {slowest[i]=max(slowest[i],i64(part.elapsed_ns))}
            }
        }
        slice.sort(times[:])
        slice.sort(slowest[:])
        fmt.println("lanes",max(c.voices.lanes,1),"p50_us",times[112]/1000,"p95_us",times[212]/1000,
            "p99_us",times[221]/1000,"max_us",times[223]/1000,"late",late,
            "part50_us",slowest[112]/1000,"part99_us",slowest[221]/1000)
    }
    // Match the four post-measurement windows in matched.mjs.
    for stage in 0..<4 {
        if stage==1 {
            assert(links[18].src==7 && links[18].output==3)
            links[18].output=0
            assert(chip.bake(&c,nodes[:],links[:],loader))
        }
        if stage==2 {
            for i in 0..<count { chip.midi(&c,0x80 | u32(36+i%64)<<8 | u32(i>>6)) }
        }
        if stage==3 {
            for _ in 0..<32 {pcm={}; chip.render(&c,pcm[:])}
        }
        for j in 0..<16 {
            pcm={}
            chip.render(&c,pcm[:])
            copy(samples[256*(64+16*stage+j):],pcm[:])
        }
    }
    data:=read(fmt.tprintf("target/rack/matched/c3.%d.%d.224.bin",count,layers))
    defer delete(data)
    assert(len(data)==size_of(samples),"refresh Chrome samples with --matched")
    diff:[5]f32
    peak:f32
    for x,i in slice.reinterpret([]f32,data) {
        stage:=max(0,1+(i/(256*16))-4)
        delta:=abs(samples[i]-x)
        assert(!math.is_nan(delta) && !math.is_inf(delta))
        diff[stage]=max(diff[stage],delta)
        peak=max(peak,abs(samples[i]))
    }
    fmt.println("PCM attack, held, rewired, release, tail",diff,"peak",peak)
    assert(peak>0)
    for d in diff {assert(d<0.00001, "native patch diverged from browser PCM")}
}
