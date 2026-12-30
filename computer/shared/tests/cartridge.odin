package tests

import "core:testing"
import "../studio"
import "../../sdk/odin/audio"

storage :: proc(bytes:int) -> rawptr {
    return raw_data(make([]byte,bytes,context.temp_allocator))
}

@(test)
instrument_image :: proc(t:^testing.T) {
    mix:=audio.initial()
    mix.instrument.source={}
    mix.instrument.bus={}
    mix.song.patterns[0][0][0]=60
    mix.gain=53
    net:studio.Network
    for id in u32(100)..<164 {
        testing.expect(t,studio.edit(&net,id,studio.MODULE,studio.VOICE,0,storage))
        testing.expect(t,studio.edit(&net,id,studio.LANE,1,0,storage))
        testing.expect(t,studio.edit(&net,id,studio.PITCH,id%25,0,storage))
        testing.expect(t,studio.edit(&net,id,studio.WAVE,id%4,0,storage))
        testing.expect(t,studio.edit(&net,id,studio.WIRE|200,1,0,storage))
    }
    testing.expect(t,studio.edit(&net,200,studio.MODULE,studio.FILTER,0,storage))
    for id in u32(7)..=8 { testing.expect(t,studio.edit(&net,200,studio.WIRE|id,1,0,storage)) }
    p:studio.Program
    testing.expect(t,studio.compile(&net,mix.instrument,&p,storage))
    testing.expect(t,p.active==73 && p.used==66)
    for kind in 1..=2 {
        image:=studio.freeze(&p,&mix,kind,storage)
        testing.expect(t,len(image)>1024)
        clone:studio.Program
        other:=mix
        other.song.patterns[0][0][0],other.gain=75,88
        testing.expect(t,studio.thaw(image,kind,&clone,&other,storage))
        testing.expect(t,clone.active==p.active && clone.used==p.used)
        if kind==1 {
            testing.expect(t,other.song.patterns[0][0][0]==75 && other.gain==88)
            other.song,other.gain=mix.song,mix.gain
        } else { testing.expect(t,other.song==mix.song && other.gain==mix.gain) }
        a,b:studio.Synth
        testing.expect(t,studio.ready(&a,&p,true,storage))
        testing.expect(t,studio.ready(&b,&clone,true,storage))
        before,after:[512][2]f32le
        studio.render(&a,&p,&mix.song,mix.gain,before[:])
        studio.render(&b,&clone,&other.song,other.gain,after[:])
        testing.expect(t,before==after && before!=([512][2]f32le{}))
        testing.expect(t,!studio.thaw(image[:len(image)-1],kind,&clone,&other,storage))
        testing.expect(t,!studio.thaw(image,3-kind,&clone,&other,storage))
        studio.write_word(image,studio.HEADER+p.count*studio.ROW,u32(p.count))
        testing.expect(t,!studio.thaw(image,kind,&clone,&other,storage))
    }
    testing.expect(t,studio.edit(&net,201,studio.MODULE,studio.DELAY,0,storage))
    testing.expect(t,studio.edit(&net,200,studio.WIRE|201,1,0,storage))
    testing.expect(t,studio.edit(&net,201,studio.WIRE|200,1,0,storage))
    testing.expect(t,!studio.compile(&net,mix.instrument,&p,storage))
    testing.expect(t,studio.freeze(&p,&mix,2,storage)==nil)
}
