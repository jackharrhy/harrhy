package main

import "base:runtime"
import "../../../../core/assets"
import "../../../../hosts/native/odin/processors"
import s "../../../../sdk/odin/signal"
import dsp "../../../../sdk/odin/signal/packet"

// Only the local benchmark build supplies these functions. No library path
// or function address comes from a cartridge, network peer or saved patch.
Factory :: #type proc()->s.Kernel
trusted:map[assets.Digest]Factory
Linked :: struct {
    kernel:s.Kernel,
    state:dsp.Instance,
    packet:[]u32,
    output,header:int,
}

linked_open :: proc "c"(user:uintptr,port,epoch:u32,shape:[^]u32)->uintptr {
    context=runtime.default_context()
    pool:=(^processors.Pool)(user)
    source,found:=pool.sources[port]
    if !found || source.epoch!=epoch {return 0}
    factory,ok:=trusted[assets.digest(source.code)]
    if !ok {return 0}
    v:=new(Linked)
    k:=factory()
    v.kernel=k
    dsp.init(&v.state,k)
    v.output=dsp.HEADER+2*dsp.QUANTUM*k.inputs
    v.header=8 if k.trace==0 else dsp.HEADER
    v.packet=make([]u32,v.output+2*dsp.QUANTUM*k.outputs)
    shape[0],shape[1],shape[2],shape[3]=u32(k.inputs),u32(k.outputs),u32(k.trace),2*u32(k.rack_poly)
    _=dsp.run(&v.state,k,v.packet,0)
    return uintptr(v)
}

linked_process :: proc "c"(id:uintptr,ptr:[^]u32,words,frames:u32)->u32 {
    context=runtime.default_context()
    v:=(^Linked)(id)
    if int(words)!=len(v.packet) {return 0}
    block:=ptr[:words]
    // Match the Wasm bridge's input, metadata and output copies.
    copy(v.packet[:v.output],block[:v.output])
    result:=dsp.run(&v.state,v.kernel,v.packet,frames)
    copy(block[5:v.header],v.packet[5:v.header])
    copy(block[v.output:],v.packet[v.output:])
    return result
}

linked_close :: proc "c"(id:uintptr) {
    context=runtime.default_context()
    v:=(^Linked)(id)
    dsp.destroy(&v.state)
    delete(v.packet)
    free(v)
}
