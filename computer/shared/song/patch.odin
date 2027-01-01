package playback

// The editor, Workshop authority and desktop embedding use the same expansion.
// Positive indices refer to members. The sequencer and outlet already exist
// in the enclosing song. Native FBS1 bus effects own their own master mix.
Patch :: struct {slots,tracks:int}
Member :: struct {app:string, controls:u32, box:[4]f32}
Endpoint :: struct {src,pin,dst,input:int, registers:bool}
ENGINE :: -1
OUTLET :: -2
MIX_SEND :: 3

members :: proc(p:Patch)->int {
    return 2*p.slots + p.tracks + int(p.tracks!=0)
}
connections :: proc(p:Patch)->int {return 2*p.slots+2*p.tracks+1}

member :: proc(p:Patch,i:int)->Member {
    if i<2*p.slots {
        slot:=i/2
        app:="instrument" if i%2==0 else "sampler"
        y:=f32(p.slots-slot-1)*247+520
        return {app,u32(slot%100)|u32(slot/100)<<8|50<<16,{-2090+364*f32(i%2),y,246,188}}
    }
    j:=i-2*p.slots
    if j<p.tracks {
        return {"channel",u32(j)|50<<16,{-926,f32(j)*162,250,132}}
    }
    return {"track_mixer",u32(p.tracks)|50<<16,{-476,0,252,max(240,162*f32(p.tracks)-30)}}
}

connection :: proc(p:Patch,i:int)->Endpoint {
    if i<2*p.slots {
        if i%2==0 {return {i,0,i+1,0,true}}
        if i+1==2*p.slots {return {i,0,ENGINE,2,true}}
        return {i,0,i+2,1,true}
    }
    mix:=2*p.slots+p.tracks
    if i==connections(p)-1 {
        if p.tracks==0 {return {ENGINE,MIX_SEND,OUTLET,0,false}}
        return {mix,0,OUTLET,0,false}
    }
    track:=(i-2*p.slots)/2
    ch:=2*p.slots+track
    if i%2==0 {return {ENGINE,MIX_SEND+1+track,ch,0,false}}
    return {ch,0,mix,track,false}
}
