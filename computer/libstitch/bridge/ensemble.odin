package main
import s "../../sdk/odin/signal"
import st ".."
import pat "../../carts/sequencer/dsp"
import channel_dsp "../../carts/channel/dsp"
import mixer_dsp "../../carts/track_mixer/dsp"
import map_dsp "../../carts/instrument/dsp"
import sample_dsp "../../carts/sampler/dsp"
import "../../shared/chip"
import song "../../shared/song"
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
    {schema=schema_pattern},
    {schema_channel,channel_dsp.kernel,{enabled=true,knobs={0,0,50}},false},
    {schema_track_mixer,mixer_dsp.kernel,{enabled=true,knobs={2,0,50}},false},
    {schema_instrument,map_dsp.kernel,{enabled=true},false},
    {schema_sampler,sample_dsp.kernel,{enabled=true},false},
    {schema_sequencer,sequencer_kernel,{enabled=true},false},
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

sequencer_kernel :: proc()->s.Kernel {
    k:=pat.kernel()
    k.prepare=pat.prepare_score
    return k
}

// The desktop embeds the same processors without opening a window per
// control. An attached view never calls this constructor.
add_slots :: proc(g:^st.Graph,seq:u32,count:int,tracks:=0)->bool {
    if count<0 || count>s.BANK_SLOTS || tracks<0 || tracks>song.MAX_TRACKS || seq==0 || int(seq)>len(g.nodes) {return false}
    g.nodes[seq-1].words[0]|=s.RETURN_PROVIDER
    patch:=song.Patch{count,tracks}
    first:=u32(len(g.nodes)+1)
    outlet:u32
    for cable,i in g.cables {
        if cable.src==seq && cable.output==song.MIX_SEND {
            outlet=cable.dst
            ordered_remove(&g.cables,i)
            break
        }
    }
    if outlet==0 {return false}
    for i in 0..<song.members(patch) {
        item:=song.member(patch,i)
        for m in modules {
            if m.schema.app!=item.app {continue}
            append(&g.modules,m)
            append(&g.assets,[]byte{})
            n:=chip.Node{port=first+u32(i),epoch=1,key=1}
            n.words[0]=256 | (s.RETURN_RECEIVER if item.app=="sampler" else 0)
            n.words[1]=item.controls
            append(&g.nodes,n)
            break
        }
        if len(g.nodes)!=int(first)+i {return false}
    }
    for i in 0..<song.connections(patch) {
        e:=song.connection(patch,i)
        src:=seq if e.src==song.ENGINE else first+u32(e.src)
        dst:=seq if e.dst==song.ENGINE else outlet if e.dst==song.OUTLET else first+u32(e.dst)
        if e.dst==song.OUTLET && tracks==0 {
            // The optional chip comparison preset sums into socket B.
            socket:=u32(1) if g.modules[outlet-1].schema.app=="sum" else u32(0)
            append(&g.cables,chip.Cable{src,u32(e.pin),dst,socket})
        } else {append(&g.cables,chip.Cable{src,u32(e.pin),dst,u32(e.input)})}
    }
    return true
}
