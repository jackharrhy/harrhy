package main
import s "../../sdk/odin/signal"
import st ".."
import song "../../shared/song"
import pat "../../carts/pattern/dsp"
import sn "../../carts/sn76489/dsp"
import ay "../../carts/aypsg/dsp"
import gb "../../carts/dmgapu/dsp"
import v1 "../../carts/sn_voice/dsp"
import v2 "../../carts/ay_voice/dsp"
import v3 "../../carts/gb_voice/dsp"
import add "../../carts/sum/dsp"
import scope "../../carts/oscilloscope/dsp"
import out "../../carts/speakers/dsp"

scene :: #load("../../carts/stitch/ensemble.kv3",string)
modules := [?]st.Module{
    {{"pattern","clock:sync;events:A,events:B,events:C,audio:Samples"},pattern_kernel,{enabled=true},false},
    {{"sn_voice","events:in;registers:reg"},v1.kernel,{enabled=true,knobs={50,50,0}},false},
    {{"ay_voice","events:in;registers:reg"},v2.kernel,{enabled=true,knobs={50,50,0}},false},
    {{"gb_voice","events:in;registers:reg"},v3.kernel,{enabled=true,knobs={50,50,0}},false},
    {{"sn76489","registers:reg"},sn.kernel,{enabled=true,knobs={80,50,0}},false},
    {{"aypsg","registers:reg"},ay.kernel,{enabled=true,knobs={80,50,0}},false},
    {{"dmgapu","registers:reg"},gb.kernel,{enabled=true,knobs={80,50,0}},false},
    {{"sum","audio:a,audio:b"},add.kernel,{enabled=true,knobs={80,80,0}},false},
    {{"oscilloscope","audio:in"},scope.kernel,{enabled=true,knobs={50,65,0}},false},
    {{"speakers","audio:in"},out.kernel,{enabled=true,knobs={55,0,0}},true},
    {schema={"room_camera",""}},
    {schema={"projector","image:in"}},
}

attach_sampled :: proc(owner:rawptr,port:u32,state:rawptr) {
    d:=cast(^Project)owner
    if port==u32(d.sequencer+1) {
        v:=cast(^pat.State)state
        if d.origin!=0 {_=song.seek(&v.track,d.origin,0)}
        if d.reference {v.track.reference_mix=true}
        else {v.track.live=&d.live}
    }
}

pattern_kernel :: proc()->s.Kernel {
    k:=pat.kernel()
    k.prepare=pat.prepare_score
    return k
}
