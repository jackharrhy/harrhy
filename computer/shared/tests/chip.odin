package tests

import "core:testing"
import "../chip"
import s "../../sdk/odin/signal"

@(test)
worker_load :: proc(t:^testing.T) {
    v:=chip.Polyphony{count=64}
    testing.expect(t,chip.dispatch_width(0,&v)==0)
    v.serial_ns=1000
    testing.expect(t,chip.dispatch_width(15,&v)==1)
    v.serial_ns=9000
    medium:=chip.dispatch_width(15,&v)
    testing.expect(t,medium>1 && medium<15)
    v.lanes=medium
    v.count=256
    testing.expect(t,chip.dispatch_width(15,&v)==15)
    testing.expect(t,chip.dispatch_width(3,&v)==3)
}

@(test)
invalid_pcm :: proc(t:^testing.T) {
    inf:=transmute(f32)u32(0x7f800000)
    nan:=transmute(f32)u32(0x7fc01234)
    input:=[3]s.Stereo{{inf,0.25},{-0.5,nan},{nan,-inf}}
    actual,output:[3]s.Stereo
    chip.route(input[:],output[:],actual[:],{lane=true},false,true,nil)
    want:=[3]s.Stereo{{0,0.25},{-0.5,0},{}}
    testing.expect(t,actual==want && output==want)
}

@(test)
publish_without_pcm :: proc(t:^testing.T) {
    c:=chip.Chip{last={0.25,-0.25}}
    defer chip.destroy(&c)
    c.pending=new(chip.Schedule)
    chip.render(&c,nil)
    chip.render(&c,nil)
    first:[2]f32
    chip.render(&c,first[:])
    testing.expect(t,first==[2]f32{0.25,-0.25})
    testing.expect(t,c.transition==s.FADE-1 && !c.needs_fade)
}

@(test)
cable_reorder_keeps_processors :: proc(t:^testing.T) {
    a,b,replacement:chip.Voice
    before:=[2]chip.Step{{node={port=4},state=&a},{node={port=7},state=&b}}
    after:=[2]chip.Step{before[1],before[0]}
    old:=chip.Schedule{steps=before[:],poly=true}
    old.index[4]=0
    old.index[7]=1
    defer delete(old.index)
    next:=chip.Schedule{steps=after[:],poly=true}
    testing.expect(t,chip.same_processors(&old,&next))
    after[0].state=&replacement
    testing.expect(t,!chip.same_processors(&old,&next))
}
