// A trusted cart kernel owns its state and ports. All memory is provisioned
// before publication. The kernel can opt in to planar block processing.
package signal

import "base:intrinsics"

// One address per MIDI 1 channel/key pair plus the independent typing keyboard.
// This describes the event namespace. The clock admits work per render quantum.
MIDI_CHANNELS :: 16
MIDI_KEYS :: (MIDI_CHANNELS+1)*128
QUANTUM :: 128
RATE :: 48000
FADE :: RATE/200
Stereo :: [2]f32
Words :: [5]u32 // panel control transport, not a processor selector
Frame :: struct {
    state: rawptr,
    inputs: []^Stereo,
    outputs: []Stereo,
    trace: []u32,
    cursor: u32,
    note:u64, // DSP3 current Rack lane MIDI state
}
Kernel :: struct {
    state_bytes, inputs, outputs, trace: int,
    configure: proc(^Frame, Words) -> bool, // true requests a de-click
    sample: proc(^Frame),
    rack_poly:bool,
    // Opt in only for independent packets that fit one metered tile.
    batchable:bool,
    // Safe to stop the clock after silence with no active or pending notes.
    standby:bool,
    // Optional immutable cart data. Prepare on graph publication, before playback.
    // One owner per non-polyphonic instance. Release after the last reader exits.
    prepare:proc(rawptr, []byte) -> bool,
    release:proc(rawptr),
    block:proc(^Frame,[^]Stereo,int), // optional, inputs then outputs at QUANTUM stride

}

input :: proc(f:^Frame, i:int=0) -> Stereo {
    if p:=f.inputs[i]; p!=nil {return p^}
    return {}
}

record :: proc(f:^Frame, v:u32) {
    intrinsics.atomic_store(&f.trace[f.cursor],v)
    f.cursor=(f.cursor+1)%u32(len(f.trace))
}

slew :: proc(v,target:f32) -> f32 {
    return v+clamp(target-v,-1.0/FADE,1.0/FADE)
}
