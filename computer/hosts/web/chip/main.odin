// One private instance per execution lane. Only control messages allocate.
package audio_device

import "base:runtime"
import "core:mem"
import patch "../../../shared/chip"

foreign import env "env"
@(default_calling_convention="c")
foreign env {
    dsp_open :: proc(data:uintptr,port,epoch:u32,shape:[^]u32)->uintptr ---
    dsp_width :: proc(handle:uintptr)->int ---
    dsp_process :: proc(handle:uintptr,p:[^]u32,words,n:u32)->u32 ---
    dsp_close :: proc(handle:uintptr) ---
}

links: []patch.Cable
@(export)
stage_links :: proc "c"(count:int) -> uintptr {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    if count!=len(links) {
        delete(links)
        links=make([]patch.Cable,count)
    }
    return uintptr(raw_data(links))
}

device: patch.Chip
nodes: []patch.Node
trace: []u32
pcm: [256]f32 // staging quantum, larger requests split by the worklet

@(export)
stage :: proc "c"(count:int) -> uintptr {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    if count!=len(nodes) {
        delete(nodes)
        nodes=make([]patch.Node,count)
    }
    return uintptr(raw_data(nodes))
}

@(export)
publish :: proc "c"() -> bool {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    patch.prepare_midi(&device)
    if !patch.bake(&device,nodes,links,{0,dsp_open,dsp_process,dsp_close,dsp_width}) {return false}
    if parallelism>0 {prepare_mailbox()}
    need:=0
    for node in nodes {need=max(need,patch.monitor(&device,node.port,node.epoch,nil))}
    if need>len(trace) {
        delete(trace)
        trace=make([]u32,need)
    }
    return true
}

@(export)
read_trace :: proc "c"(port,epoch:u32) -> int {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    return patch.monitor(&device,port,epoch,trace)
}

@(export)
trace_ptr :: proc "c"() -> uintptr {return uintptr(raw_data(trace))}

@(export)
pcm_ptr :: proc "c"() -> uintptr {return uintptr(&pcm)}

@(export)
midi :: proc "c"(word:u32) {
    context=runtime.default_context()
    patch.midi(&device,word)
}

@(export)
typing :: proc "c"(code,state,mods:u32) {
    context=runtime.default_context()
    patch.typing(&device,code,state,mods)
}

@(export)
idle :: proc "c"()->bool {
    // One worker owns both the producer and consumer of this MIDI queue.
    t:=&device.timeline
    if device.voices.count!=0 || device.transition!=0 || t.count!=0 || t.read!=t.write {return false}
    for sample in pcm {if sample!=0 {return false}}
    return true
}

@(export)
voice_load :: proc "c"(pressure:i32) -> u32 {
    context=runtime.default_context()
    if pressure!=0 {patch.browser_pressure(&device,pressure>0)}
    return u32(device.voices.count)
}

@(export)
pull :: proc "c"(frames:int) {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    out:=pcm[:frames*2]
    mem.zero_slice(out)
    patch.render_at(&device,out,0)
}

@(export)
midi_at :: proc "c"(word:u32,ms:f64) {
    context=runtime.default_context()
    if word==0 {device.keys.typing={}}
    patch.enqueue(&device,word,i64(ms*1e6))
}

@(export)
typing_at :: proc "c"(code,state,mods:u32,ms:f64) {
    context=runtime.default_context()
    patch.typing(&device,code,state,mods,i64(ms*1e6))
}

@(export)
pull_at :: proc "c"(frames:int,ms:f64) {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    out:=pcm[:frames*2]
    mem.zero_slice(out)
    patch.render_at(&device,out,i64(ms*1e6))
}

@(export)
locate_output :: proc "c"(port,epoch,attenuation:u32) {
    context=runtime.default_context()
    patch.locate_output(&device,port,epoch,attenuation)
}

@(export)
locate :: proc "c"(attenuation:u32) {
    context=runtime.default_context()
    patch.locate(&device,attenuation)
}

@(export)
align :: proc "c"(origin_ms:f64) {
    context=runtime.default_context()
    patch.align(&device,i64(origin_ms*1000))
}

@(export)
present :: proc "c"(ms:f64) {
    context=runtime.default_context()
    patch.present(&device,i64(ms*1000))
}
