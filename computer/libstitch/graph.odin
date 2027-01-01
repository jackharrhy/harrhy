package stitch

import "base:runtime"
import "core:mem"
import "core:slice"
import patch "../shared/project"
import "../shared/chip"
import "../sdk/odin/pins"
import "../sdk/odin/audio"
import s "../sdk/odin/signal"
import "../sdk/odin/signal/packet"

// One control thread owns graph publication. The audio thread only runs packets.
// Catalog entries are supplied by the application, never by document bytes.
Module :: struct {
    schema: patch.Schema,
    factory: proc()->s.Kernel,
    defaults: audio.Controls,
    sink: bool,
}
Instance :: struct {
    kernel: s.Kernel,
    dsp: packet.Instance,
    asset: []byte,
}
Graph :: struct {
    device: chip.Chip,
    owner:rawptr,
    attach:proc(rawptr,u32,rawptr),
    nodes: [dynamic]chip.Node,
    cables: [dynamic]chip.Cable,
    modules: [dynamic]Module,
    assets: [dynamic][]byte,
}
open :: proc "c"(owner:uintptr, port,epoch:u32, shape:[^]u32)->uintptr {
    context=runtime.default_context()
    g:=cast(^Graph)owner
    i:=new(Instance)
    i.kernel=g.modules[port-1].factory()
    k:=i.kernel
    if k.rack_poly {free(i);return 0}
    packet.init(&i.dsp,k)
    if k.prepare!=nil {
        i.asset=slice.clone(g.assets[port-1])
        if !packet.bind_asset(&i.dsp,k,i.asset) {close(uintptr(i));return 0}
    }
    if g.attach!=nil {g.attach(g.owner,port,raw_data(i.dsp.states))}
    shape[0],shape[1],shape[2]=u32(k.inputs),u32(k.outputs),u32(k.trace)
    return uintptr(i)
}
process :: proc "c"(ptr:uintptr, words:[^]u32, size,n:u32)->u32 {
    context=runtime.default_context()
    i:=cast(^Instance)ptr
    return packet.run(&i.dsp,i.kernel,words[:size],n)
}
close :: proc "c"(ptr:uintptr) {
    context=runtime.default_context()
    i:=cast(^Instance)ptr
    packet.destroy(&i.dsp)
    delete(i.asset)
    free(i)
}
dispose :: proc(g:^Graph) {
    chip.destroy(&g.device)
    delete(g.nodes)
    delete(g.modules)
    delete(g.cables)
    delete(g.assets)
    g^={}
}
arena_bytes :: proc(n:int)->[]byte {return make([]byte,n)}
// Compile the same nested KV3 that the wall uses. Skip visual-only endpoints.
init :: proc(g:^Graph, scene:string, catalog:[]Module)->bool {
    arena:mem.Dynamic_Arena
    mem.dynamic_arena_init(&arena)
    defer mem.dynamic_arena_destroy(&arena)
    old:=context.allocator
    context.allocator=mem.dynamic_arena_allocator(&arena)
    schemas:=make([]patch.Schema,len(catalog))
    for m,i in catalog {schemas[i]=m.schema}
    plan,ok:=patch.compile(scene,schemas,arena_bytes)
    if !ok {return false}
    ports:=make([]u32,plan.n)
    context.allocator=old
    for node,j in plan.nodes[:plan.n] {
        found:=false
        for m in catalog {
            if m.schema.app!=node.app {continue}
            found=true
            if m.factory==nil {break}
            append(&g.modules,m)
            append(&g.assets,[]byte{})
            ports[j]=u32(len(g.modules))
            n:=chip.Node{port=ports[j],epoch=1,key=1,sink=u32(m.sink)}
            for &w,k in n.words {w=audio.instruction(m.defaults,u32(k))}
            append(&g.nodes,n)
            break
        }
        if !found {return false}
    }
    for edge in plan.edges[:plan.e] {
        a,b:=ports[edge.from],ports[edge.to]
        if a==0 && b==0 {continue}
        if a==0 || b==0 {return false}
        src,_:=pins.port(pins.outputs(plan.nodes[edge.from].layout),edge.output)
        dst,_:=pins.port(plan.nodes[edge.to].layout,u32(edge.socket))
        if src!=dst || !pins.signal_output(src) {return false}
        append(&g.cables,chip.Cable{a,edge.output,b,u32(edge.socket)})
    }
    return len(g.nodes)>0
}
publish :: proc(g:^Graph)->bool {
    return chip.bake(&g.device,g.nodes[:],g.cables[:],chip.Loader{context_data=uintptr(g),open=open,process=process,close=close})
}

// Keep the stable loader ports. A sampled-only document never emits chip
// events. Follow its live output through the actual patch, including gains.
isolate :: proc(g:^Graph,source,output:u32) {
    live:=make([]bool,len(g.modules)+1)
    defer delete(live)
    live[source]=true
    for changed:=true;changed; {
        changed=false
        for e in g.cables {
            if live[e.src] && !live[e.dst] && (e.src!=source || e.output==output) {
                live[e.dst],changed=true,true
            }
        }
    }
    for i:=len(g.nodes)-1;i>=0;i-=1 {
        if !live[g.nodes[i].port] {ordered_remove(&g.nodes,i)}
    }
    for i:=len(g.cables)-1;i>=0;i-=1 {
        e:=g.cables[i]
        if !live[e.src] || !live[e.dst] || e.src==source && e.output!=output {ordered_remove(&g.cables,i)}
    }
}
