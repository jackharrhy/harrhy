package tests

import "core:testing"
import "../studio"
import "../../sdk/odin/audio"
import s "../../sdk/odin/signal"
import output "../../carts/tracker_out/dsp"

@(test)
tracker_playback :: proc(t:^testing.T) {
    mix:=audio.initial()
    mix.song.patterns[0][0][0]=60
    net:studio.Network
    p:studio.Program
    reference:studio.Synth
    testing.expect(t,studio.compile(&net,mix.instrument,&p,storage))
    testing.expect(t,studio.ready(&reference,&p,true,storage))
    image:=studio.freeze(&p,&mix,2,storage)
    asset:=make([]byte,audio.TRACKER_HEADER+len(image),context.temp_allocator)
    copy(asset[audio.TRACKER_HEADER:],image)
    k:=output.kernel()
    state:output.State
    f:=s.Frame{state=&state}
    testing.expect(t,!k.prepare(&state,asset[:len(asset)-1]))
    testing.expect(t,k.prepare(&state,asset))
    defer k.release(&state)
    testing.expect(t,k.configure(&f,{256,0,0,0,0}))
    reference_block:[257][2]f32le
    block:[257]s.Stereo
    for i in 0..<100 {
        n:=1+(i*97)%257
        studio.render(&reference,&p,&mix.song,mix.gain,reference_block[:n])
        k.block(&f,raw_data(block[:]),n)
        for sample,j in block[:n] {
            testing.expect(t,sample==s.Stereo{f32(reference_block[j][0]),f32(reference_block[j][1])})
        }
        row,_:=audio.tracker_position(f.cursor)
        testing.expect(t,row==reference.row)
        if i==32 {
            testing.expect(t,k.configure(&f,{}))
            k.block(&f,raw_data(block[:]),len(block))
            testing.expect(t,block==([257]s.Stereo{}))
            testing.expect(t,k.configure(&f,{256,0,0,0,0}))
        }
    }
    testing.expect(t,reference.row>0)
    testing.expect(t,k.configure(&f,{0,0,0,1,0}))
    k.block(&f,raw_data(block[:]),1)
    testing.expect(t,f.cursor==0)
}
