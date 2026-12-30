package device_audio

import "core:testing"
import le "core:encoding/endian"
import "core:time"
import "core:fmt"
import patch "../../../../shared/chip"
import s "../../../../sdk/odin/signal"
import sweep "../../../../carts/sweep/dsp"
import delay "../../../../carts/delay/dsp"
import scope "../../../../carts/oscilloscope/dsp"
import speakers "../../../../carts/speakers/dsp"
import dsp "../../../../sdk/odin/audio"

node :: proc(port,source:u32,id:string,k:dsp.Controls) -> (n:Patch_Node) {
    n.port,n.epoch,n.source=port,1,source
    n.key=port
    n.sink=u32(id=="speakers")
    for &v,i in n.words { v=dsp.instruction(k,u32(i)) }
    return
}

fixture :: proc() -> [4]Patch_Node {
    return {
        node(0,0,"sweep",{enabled=true,knobs={50,50,1}}),
        node(1,1,"delay",{enabled=true,knobs={25,48,40}}),
        node(2,2,"oscilloscope",{enabled=true}),
        node(3,3,"speakers",{enabled=true,knobs={72,0,0}}),
    }
}

@(test)
clock_and_patch :: proc(t:^testing.T) {
    nodes:=fixture()
    baseline:=make([]f32,2*RATE)
    defer delete(baseline)
    for frames in ([3]int{64,128,256}) {
        c:Chip
        defer destroy_chip(&c)
        testing.expect(t,test_bake(&c,nodes[:]))
        defer sweep.release(c.latest.steps[0].state.frame.state)
        pcm:=make([]f32,len(baseline))
        defer delete(pcm)
        for i:=0; i<len(pcm); i+=2*frames { render_chip(&c,pcm[i:min(len(pcm),i+2*frames)]) }
        if frames==64 { copy(baseline,pcm) }
        for v,i in pcm { if v!=baseline[i] { testing.expect(t,false,"block size changed output"); break } }
        testing.expect(t,abs(pcm[800])>0.001 && abs(pcm[24800]-pcm[800]*f32(2.0/3))<0.00001)
        phase:=[1]u32{}
        testing.expect(t,monitor(&c,0,1,phase[:])==1 && phase[0]==100*RATE)
        bad:=nodes
        bad[1].source=3
        testing.expect(t,!test_bake(&c,bad[:]))
        testing.expect(t,monitor(&c,0,1,phase[:])==1 && phase[0]==100*RATE)
    }
}

@(test)
automate :: proc(t:^testing.T) {
    c:Chip
    defer destroy_chip(&c)
    nodes:=fixture()
    testing.expect(t,test_bake(&c,nodes[:]))
    defer sweep.release(c.latest.steps[0].state.frame.state)
    initial:=c.latest
    last,worst:f32
    for i in 0..<144 {
        nodes[1].words[1]=u32(25+i%2) | 48<<8 | 40<<16
        testing.expect(t,test_bake(&c,nodes[:]))
        if i==0 {initial=c.latest}
        testing.expect(t,c.latest==initial,"knob change replaced the graph")
        out:[1600]f32
        render_chip(&c,out[:])
        worst=max(worst,abs(out[0]-last))
        last=out[1598]
    }
    fmt.println("Max step across 144 automated delay blocks:",worst)
    testing.expect(t,worst<0.008)
    for frames in ([3]int{64,128,256}) {
        data:[512]f32
        start:=time.tick_now()
        for _ in 0..<1000 {
            render_chip(&c,data[:2*frames])
        }
        fmt.println(frames,"frames average",time.tick_since(start)/1000)
    }
}

test_bake :: proc(c:^Chip,nodes:[]Patch_Node)->bool {
    cables:[3]patch.Cable
    for &link,i in cables {link={nodes[i+1].source-1,0,u32(i+1),0}}
    first:=c.latest==nil
    if !patch.bake(c,nodes,cables[:],{},proc(id:u32)->(s.Kernel,bool) {
        return ([4]s.Kernel{sweep.kernel(),delay.kernel(),scope.kernel(),speakers.kernel()})[id],true
    }) {return false}
    if !first {return true}
    // The direct-kernel fixture has no cart host. Supply one note at
    // twelve o'clock through the same asset decoder as the player.
    data:[dsp.DOT_HEADER+16]byte
    le.put_u32(data[dsp.DOT_HEADER:],.Little,dsp.DOT_TAG)
    le.put_f32(data[dsp.DOT_HEADER+12:],.Little,-0.51)
    return sweep.prepare(c.latest.steps[0].state.frame.state,data[:])
}

@(test)
midi_channels_velocity_sustain_and_panic :: proc(t:^testing.T) {
    c:Chip
    patch.midi(&c,0x633c90)
    patch.midi(&c,0x303c91)
    testing.expect(t,c.keys.keys[60].velocity==99 && c.keys.keys[128+60].velocity==48)
    patch.midi(&c,0x7f40b0)
    patch.midi(&c,0x003c90)
    patch.midi(&c,0x003c81)
    testing.expect(t,!c.keys.keys[60].down && c.keys.keys[60].held && !c.keys.keys[128+60].held)
    patch.midi(&c,0x7f7fe0)
    testing.expect(t,c.keys.channels[0].bend==8191 && c.keys.channels[1].bend==0)
    patch.midi(&c,0x0040b0)
    testing.expect(t,!c.keys.keys[60].held)
    testing.expect(t,patch.typing(&c,4,1,0))
    testing.expect(t,patch.typing(&c,27,1,0))
    testing.expect(t,patch.typing(&c,4,0,0))
    for key in c.keys.keys {testing.expect(t,!key.held)}
    for pitch in u32(40)..<62 {patch.midi(&c,0x640090 | pitch<<8)}
    for pitch in 40..<62 {testing.expect(t,c.keys.keys[pitch].held)}
    patch.midi(&c,0)
    for event in c.keys.events {testing.expect(t,event==0)}
}

// The source fans out to a mono analysis pass and directly to a poly sink.
// The sink must receive both its own note and the complete mono sum.
@(test)
poly_fanout_across_mono :: proc(t:^testing.T) {
    loader:=patch.Loader{
        open=proc "c"(_:uintptr,port,epoch:u32,shape:[^]u32)->uintptr {
            shape[0],shape[1],shape[2],shape[3]=port,1,0,2 if port!=1 else 0
            return uintptr(port)+1
        },
        close=proc "c"(_:uintptr){},
        process=proc "c"(id:uintptr,p:[^]u32,words,count:u32)->u32 {
            data:=cast([^]s.Stereo)&p[patch.HEADER]
            for i in 0..<int(count) {
                pitch:=f32(p[6]&127)/4096
                switch id {
                case 1: data[i]={pitch,pitch}
                case 2: data[patch.QUANTUM+i]=data[i]
                case 3:
                    if data[i].x!=pitch || data[patch.QUANTUM+i].x!=496.0/4096 {return 0}
                    data[2*patch.QUANTUM+i]=data[i]
                }
            }
            p[5],p[6],p[7]=0,0,0
            return 1
        },
    }
    c:Chip
    defer destroy_chip(&c)
    c.voices.offline=true
    nodes:=[3]Patch_Node{{port=0},{port=1},{port=2,sink=1}}
    links:=[3]patch.Cable{{0,0,1,0},{0,0,2,0},{1,0,2,1}}
    testing.expect(t,patch.bake(&c,nodes[:],links[:],loader))
    for note in u32(0)..<32 {patch.midi(&c,0x64009f | note<<8)}
    pcm:[512]f32
    patch.render(&c,pcm[:])
    testing.expect(t,c.voices.count==32 && pcm[511]==496.0/4096)
    patch.midi(&c,0)
    pcm={}
    patch.render(&c,pcm[:])
    testing.expect(t,c.voices.count==0 && pcm[511]==0)
}

// Exercise the PCM itself. A latest-value mailbox would miss this entire
// one-millisecond gate because both packets arrive before the same pull.
@(test)
subvector_gate :: proc(t:^testing.T) {
    c:Chip
    defer destroy_chip(&c)
    c.voices.offline=true
    patch.prepare_midi(&c)
    loader:=patch.Loader{
        open=proc "c"(_:uintptr,port,epoch:u32,shape:[^]u32)->uintptr {
            shape[0],shape[1],shape[2],shape[3]=0,1,0,2
            return 1
        },
        close=proc "c"(_:uintptr){},
        process=proc "c"(_:uintptr,p:[^]u32,words,count:u32)->u32 {
            data:=cast([^]s.Stereo)&p[patch.HEADER]
            gate:=f32(0.25) if p[6]&0x8000!=0 else f32(0)
            for i in 0..<int(count) {data[i]={gate,gate}}
            p[5],p[6],p[7]=0,0,0
            return 1
        },
    }
    nodes:=[1]Patch_Node{{port=1,sink=1}}
    testing.expect(t,patch.bake(&c,nodes[:],nil,loader))
    pcm:[256]f32
    patch.render_at(&c,pcm[:],0)
    markers:[1]u64
    c.timeline.markers=markers[:]
    c.timeline.measure_audio=true
    testing.expect(t,patch.enqueue(&c,0x003c80,4_166_667))
    testing.expect(t,patch.enqueue(&c,0x503c90,3_166_667,1))
    patch.render_at(&c,pcm[:],2_666_667)
    testing.expect(t,markers[0]==128+24+1)
    for y,i in pcm {
        testing.expect(t,y==(f32(0.25) if 24<=i/2 && i/2<72 else f32(0)))
    }
}
