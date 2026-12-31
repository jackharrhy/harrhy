package signal

// Timed cables reuse the planar sample buffers. Silence means disconnected
// or stopped. The step index is one-based, phase is the fraction of a step.
clock :: proc(step: int, phase: f32) -> Stereo {
    return {f32(step+1),phase}
}

step :: proc(sample: Stereo) -> (index:int, phase:f32, running:bool) {
    if !(sample.x>=1 && sample.x<=16777216 && sample.y>=0 && sample.y<1) {return}
    return int(sample.x)-1,sample.y,true
}

// One monophonic note per lane. Negative pitch marks an attack, including
// same-key retriggers. Holding the key on every sample makes unplug safe.
note :: proc(key:int, velocity:f32, attack:bool) -> Stereo {
    if key<0 || key>127 || velocity<=0 {return {}}
    return {f32(key+1)*(-1 if attack else 1),min(velocity,1)}
}

read_note :: proc(sample:Stereo) -> (key:int, velocity:f32, attack:bool) {
    if !(abs(sample.x)>=1 && abs(sample.x)<=128 && sample.y>0 && sample.y<=1) {return -1,0,false}
    return int(abs(sample.x))-1,sample.y,sample.x<0
}

// Request the predicted room presentation frame in word 4. Zero keeps
// the local sample clock. The period divides into whole beats at integer BPM.
CLOCK_REQUEST :: 0x314b4c43
ROOM_PERIOD :: RATE*60*256
