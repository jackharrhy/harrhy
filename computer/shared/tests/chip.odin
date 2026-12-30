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

@(test)
voice_pressure :: proc(t:^testing.T) {
    deadline :: 1e9*chip.QUANTUM/s.RATE
    v:=chip.Polyphony{previous=256,attack_frames=chip.ATTACK_WINDOW,cost_ns=deadline*0.99/256}
    for _ in 0..<100 {chip.record_pressure(&v,deadline*0.99,deadline)}
    testing.expect(t,!chip.under_pressure(&v,deadline))
    v.cost_ns=deadline*1.1/256
    chip.record_pressure(&v,deadline*20,deadline)
    testing.expect(t,!chip.under_pressure(&v,deadline))
    chip.record_pressure(&v,deadline*0.45,deadline)
    testing.expect(t,v.debt_ns==0)
    for _ in 0..<12 {chip.record_pressure(&v,deadline*1.1,deadline)}
    testing.expect(t,chip.under_pressure(&v,deadline))
    v.buffered=true
    chip.record_pressure(&v,deadline*2,deadline)
    testing.expect(t,!chip.under_pressure(&v,deadline) && v.debt_ns==0)
}

@(test)
scheduled_input :: proc(t:^testing.T) {
    c:=new(chip.Chip)
    defer free(c)
    chip.prepare_midi(c,4)
    defer chip.destroy(c)
    markers:[4]u64
    c.timeline.markers=markers[:]
    out:[256]f32
    // A later event arrived first. Identical timestamps retain wire order.
    // Rounds forward to the next block without arriving late.
    chip.enqueue(c,0x633c90,2_660_000,4)
    chip.enqueue(c,0x003c80,2_000_000,3)
    chip.enqueue(c,0x603c90,1_000_000,1)
    chip.enqueue(c,0x643c90,1_000_000,2)
    chip.render_at(c,out[:],0)
    testing.expect(t,markers==[4]u64{49,49,97,0} && !c.keys.keys[60].held)
    chip.render_at(c,out[:],2_666_667)
    testing.expect(t,markers[3]==129 && c.keys.keys[60].held && c.timeline.late==0)
    chip.enqueue(c,0x633d90,8_000_000)
    chip.enqueue(c,0,5_000_000)
    chip.render_at(c,out[:],5_333_333)
    chip.render_at(c,out[:],8_000_000)
    testing.expect(t,!c.keys.keys[60].held && !c.keys.keys[61].held && c.timeline.late==1)
    for _ in 0..<4 {testing.expect(t,chip.enqueue(c,0x603c90,11_000_000))}
    testing.expect(t,!chip.enqueue(c,0x003c80,12_000_000))
    chip.render_at(c,out[:],10_666_667)
    testing.expect(t,!c.keys.keys[60].held && c.timeline.overflow==1)
}
