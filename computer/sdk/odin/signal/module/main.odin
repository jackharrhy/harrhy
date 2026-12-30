// DSP2 runs in its own import-free Wasm instance. The owner supplies the
// signal kernel. Only this vector and the setup descriptor cross the boundary.
package processor

import "base:runtime"
import "core:mem"
import s ".."
import cart "effect:dsp"

kernel:s.Kernel
Instance :: struct {
    frame:s.Frame,
    states:[]u8,
    notes:[]u64,
    cursors:[]u32,
}
primary:Instance
packet:[]u32
info:[5]u32
QUANTUM :: s.QUANTUM
HEADER :: 8+QUANTUM

@(export)
setup :: proc "c"() -> uintptr {
    context=runtime.default_context()
    context.allocator=runtime.default_wasm_allocator()
    kernel=cart.kernel()
    packet=make([]u32,HEADER+2*QUANTUM*(kernel.inputs+kernel.outputs))
    init(&primary)
    info={0x34505344 if kernel.rack_poly else 0x32505344,u32(kernel.inputs),u32(kernel.outputs),u32(kernel.trace),u32(uintptr(raw_data(packet)))}
    return uintptr(&info)
}

init :: proc(instance:^Instance) {
    frame:=&instance.frame
    // Keep only persistent state per MIDI address. All ports reuse one block.
    lanes:=s.MIDI_KEYS if kernel.rack_poly else 1
    instance.states=make([]u8,lanes*kernel.state_bytes)
    instance.notes=make([]u64,lanes)
    instance.cursors=make([]u32,lanes)
    frame.inputs=make([]^s.Stereo,kernel.inputs)
    frame.outputs=make([]s.Stereo,kernel.outputs)
    frame.trace=make([]u32,kernel.trace)
}

@(export)
process :: proc "c"(n:u32) -> u32 {
    context=runtime.default_context()
    return run(&primary,n)
}

// A cart can explicitly promise that its mutable data lives in the frame.
// Related panes may then share code and scratch space on a single lane.
when #config(SIGNAL_INSTANCE_SAFE,false) {
    @(export)
    create_state :: proc "c"()->^Instance {
        context=runtime.default_context()
        context.allocator=runtime.default_wasm_allocator()
        p:=new(Instance)
        init(p)
        return p
    }

    @(export)
    free_state :: proc "c"(p:^Instance) {
        context=runtime.default_context()
        context.allocator=runtime.default_wasm_allocator()
        delete(p.states)
        delete(p.notes)
        delete(p.cursors)
        delete(p.frame.inputs)
        delete(p.frame.outputs)
        delete(p.frame.trace)
        free(p)
    }

    @(export)
    process_state :: proc "c"(p:^Instance,n:u32)->u32 {
        context=runtime.default_context()
        return run(p,n)
    }
}

run :: proc(instance:^Instance,n:u32)->u32 {
    frame:=&instance.frame
    notes,cursors,states:=instance.notes,instance.cursors,instance.states
    if n>QUANTUM {return 0}
    lane:=packet[5] if kernel.rack_poly else 0
    if lane>=u32(len(notes)) {return 0}
    if kernel.state_bytes>0 {frame.state=&states[int(lane)*kernel.state_bytes]}
    frame.note,frame.cursor=notes[lane],cursors[lane]
    defer {notes[lane],cursors[lane]=frame.note,frame.cursor}
    if kernel.rack_poly {
        event:=u64(packet[6]) | u64(packet[7])<<32
        if event>>48!=frame.note>>48 && kernel.state_bytes>0 {
            mem.zero(frame.state,kernel.state_bytes)
        }
        frame.note=event
    }
    controls:s.Words
    copy(controls[:],packet[:5])
    changed:=kernel.configure(frame,controls)
    if kernel.block!=nil && kernel.trace==0 {
        if n>0 {kernel.block(frame,cast([^]s.Stereo)&packet[HEADER],int(n))}
        packet[5],packet[6],packet[7]=frame.cursor,0,u32(changed)
        return 1
    }
    count:=0
    for i in 0..<int(n) {
        for &input,j in frame.inputs {
            input=cast(^s.Stereo)&packet[HEADER+2*(j*QUANTUM+i)]
        }
        before:=frame.cursor
        kernel.sample(frame)
        if len(frame.trace)>0 && before!=frame.cursor {
            packet[8+count]=frame.trace[before]
            count+=1
        }
        for output,j in frame.outputs {
            at:=HEADER+2*((kernel.inputs+j)*QUANTUM+i)
            packet[at],packet[at+1]=transmute(u32)output.x,transmute(u32)output.y
        }
    }
    packet[5],packet[6],packet[7]=frame.cursor,u32(count),u32(changed)
    return 1
}
