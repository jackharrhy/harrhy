package project_controls

// The low byte is the faceplate. The remaining 24 bits hold a phase
// intercept in 1/3600 steps. Keep the bar number as well as its phase.
TRANSPORT_INITIAL :: 128+30
BAR :: 16*60*60
BARS :: 256
TRANSPORT_LOOP :: BAR*BARS
transport_key :: proc()->u32 {return key("sixteenth_transport",INTEGER)}
transport_rate :: proc(value:u32)->u64 {
    if value&128==0 {return 0}
    return (60+2*min(u64(value&127),100))*4
}
position :: proc(word:u32,tick:u64)->u64 {
    return (u64(word>>8)+tick%TRANSPORT_LOOP*transport_rate(word))%TRANSPORT_LOOP
}
retime :: proc(old,value:u32,tick:u64)->u32 {
    t:=tick%TRANSPORT_LOOP
    phase:u64
    if old&value&128!=0 {phase=position(old,t)}
    bias:=(phase+TRANSPORT_LOOP-t*transport_rate(value)%TRANSPORT_LOOP)%TRANSPORT_LOOP
    return u32(bias<<8) | (value&128) | min(value&127,100)
}

// The journal owns both sides of a quantized launch. Only the requested
// destination comes from the editor. The current bar owns the outgoing bank.
BANKS :: 4
CUE_REQUEST :: 1<<31
CUE_PENDING :: 1<<12
cue_key :: proc()->u32 {return key("bar_launch",INTEGER)}
destination :: proc(cue:u32)->u32 {return cue&3}
playing :: proc(cue,bar:u32)->u32 {
    if cue&CUE_PENDING!=0 && (cue>>4)&255==bar {return (cue>>2)&3}
    return destination(cue)
}
queue :: proc(previous,requested,bar:u32,running:bool)->u32 {
    next:=destination(requested)
    old:=playing(previous,bar)
    if !running || next==old {return next}
    return next | old<<2 | (bar&255)<<4 | CUE_PENDING
}
