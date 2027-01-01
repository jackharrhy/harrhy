package main
import s "../../sdk/odin/signal"
import st ".."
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

sampled_scene :: #load("../../carts/stitch/sampled.kv3",string)
scene :: #load("../../carts/stitch/ensemble.kv3",string)
modules := [?]st.Module{
    {schema_pattern,pattern_kernel,{enabled=true},false},
    {schema_sn_voice,v1.kernel,{enabled=true,knobs={50,50,0}},false},
    {schema_ay_voice,v2.kernel,{enabled=true,knobs={50,50,0}},false},
    {schema_gb_voice,v3.kernel,{enabled=true,knobs={50,50,0}},false},
    {schema_sn76489,sn.kernel,{enabled=true,knobs={80,50,0}},false},
    {schema_aypsg,ay.kernel,{enabled=true,knobs={80,50,0}},false},
    {schema_dmgapu,gb.kernel,{enabled=true,knobs={80,50,0}},false},
    {schema_sum,add.kernel,{enabled=true,knobs={80,80,0}},false},
    {schema_oscilloscope,scope.kernel,{enabled=true,knobs={50,65,0}},false},
    {schema_speakers,out.kernel,{enabled=true,knobs={55,0,0}},true},
    {schema=schema_room_camera},
    {schema=schema_projector},
}

attach_sampled :: proc(owner:rawptr,port:u32,state:rawptr) {
    d:=cast(^Project)owner
    if port==u32(d.sequencer+1) {
        pat.attach(state,&d.live,d.origin,d.reference)
    }
}

pattern_kernel :: proc()->s.Kernel {
    k:=pat.kernel()
    k.prepare=pat.prepare_score
    return k
}
