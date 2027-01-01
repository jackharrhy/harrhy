// The portable module owns one instance. A linked loader owns one per voice
// processor and worker. Both use the same DSP packet and MIDI address layout.
package packet

import "core:mem"
import s ".."

QUANTUM :: s.QUANTUM
HEADER :: 8+QUANTUM

Instance :: struct {
    frame:s.Frame,
    release:proc(rawptr),
    states:[]u8,
    notes:[]u64,
    cursors:[]u32,
}

init :: proc(instance:^Instance,kernel:s.Kernel) {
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

bind_asset :: proc(p:^Instance, kernel:s.Kernel, data:[]byte) -> bool {
    if kernel.prepare==nil || p.release!=nil || kernel.release==nil ||
       kernel.rack_poly || len(p.states)==0 || len(data)==0 {return false}
    if !kernel.prepare(raw_data(p.states),data) {return false}
    p.release=kernel.release
    return true
}

destroy :: proc(p:^Instance) {
    if p.release!=nil {p.release(raw_data(p.states));p.release=nil}
    delete(p.states)
    delete(p.notes)
    delete(p.cursors)
    delete(p.frame.inputs)
    delete(p.frame.outputs)
    delete(p.frame.trace)
}

run :: proc(instance:^Instance,kernel:s.Kernel,packet:[]u32,n:u32)->u32 {
    frame:=&instance.frame
    notes,cursors,states:=instance.notes,instance.cursors,instance.states
    if n>QUANTUM || kernel.prepare!=nil && instance.release==nil {return 0}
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
    if kernel.block!=nil {
        before:=frame.cursor
        if n>0 {kernel.block(frame,cast([^]s.Stereo)&packet[HEADER],int(n))}
        count:=u32(0)
        if kernel.trace>0 {
            // A vector kernel can publish a decimated monitor without
            // paying an indirect callback for every sample.
            for before!=frame.cursor && count<n {
                packet[8+count]=frame.trace[before]
                before=(before+1)%u32(kernel.trace)
                count+=1
            }
        }
        packet[5],packet[6],packet[7]=frame.cursor,count,u32(changed)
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
