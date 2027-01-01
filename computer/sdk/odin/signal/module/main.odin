// Each import-free Wasm heap owns a kernel and one packet buffer. A lane
// processes one packet at a time, even when several panes share that heap.
package processor

import "base:runtime"
import dsp "../packet"
import s ".."
import cart "effect:dsp"

kernel:s.Kernel
Instance :: dsp.Instance
primary:Instance
packet:[]u32
info:[5]u32
QUANTUM :: s.QUANTUM
HEADER :: dsp.HEADER

@(export)
setup :: proc "c"() -> uintptr {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    kernel=cart.kernel()
    packet=make([]u32,HEADER+2*QUANTUM*(kernel.inputs+kernel.outputs))
    dsp.init(&primary,kernel)
    info={0x34505344 if kernel.rack_poly else 0x32505344,u32(kernel.inputs),u32(kernel.outputs),u32(kernel.trace),u32(uintptr(raw_data(packet)))}
    return uintptr(&info)
}

// This instance owns its data for the lifetime of the module. Loading and
// decoding happen before any packet views or audio work are published.
when #config(SIGNAL_ASSET,false) {
    asset:[]byte
    @(export)
    reserve_asset :: proc "c"(n:u32) -> uintptr {
        context=runtime.default_context()
        context.allocator=runtime.default_wasm_allocator()
        if n==0 || n>u32(max(int)) || asset!=nil {return 0}
        asset=make([]byte,int(n))
        return uintptr(raw_data(asset))
    }

    @(export)
    bind_asset :: proc "c"() -> u32 {
        context=runtime.default_context()
        context.allocator=runtime.default_wasm_allocator()
        return u32(dsp.bind_asset(&primary,kernel,asset))
    }
}

@(export)
process :: proc "c"(n:u32) -> u32 {
    context=runtime.default_context()
    return dsp.run(&primary,kernel,packet,n)
}

@(export)
can_suspend :: proc "c"()->u32 {
    return u32(kernel.standby)
}

// DSP4 hosts may amortize a sandbox crossing over independent voices.
// Keep the ordinary packet ABI and per-address state. No storage is
// allocated for scalar callers.
batch:[]u32
@(export)
reserve_batch :: proc "c"(count:u32) -> uintptr {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    if !kernel.batchable || !kernel.rack_poly || kernel.trace!=0 || batch!=nil || len(packet)==0 ||
       count<2 || count>u32(max(int)/4/len(packet)) {return 0}
    batch=make([]u32,int(count)*len(packet))
    return uintptr(raw_data(batch))
}

@(export)
process_batch :: proc "c"(frames,count:u32) -> u32 {
    context=runtime.default_context()
    words:=len(packet)
    if frames>QUANTUM || words==0 || count==0 || count>u32(len(batch)/words) {return 0}
    for i in 0..<int(count) {
        if dsp.run(&primary,kernel,batch[i*words:][:words],frames)!=1 {return 0}
    }
    return 1
}

// A cart can explicitly promise that its mutable data lives in the frame.
// Related panes may then share code and scratch space on a single lane.
when #config(SIGNAL_INSTANCE_SAFE,false) {
    #assert(!#config(SIGNAL_ASSET,false))
    @(export)
    create_state :: proc "c"()->^Instance {
        context=runtime.default_context()
        context.allocator=runtime.default_wasm_allocator()
        p:=new(Instance)
        dsp.init(p,kernel)
        return p
    }

    @(export)
    free_state :: proc "c"(p:^Instance) {
        context=runtime.default_context()
        context.allocator=runtime.default_wasm_allocator()
        dsp.destroy(p)
        free(p)
    }

    @(export)
    process_state :: proc "c"(p:^Instance,n:u32)->u32 {
        context=runtime.default_context()
        return dsp.run(p,kernel,packet,n)
    }
}
