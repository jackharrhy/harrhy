#+build !freestanding
package project_controls

import "core:testing"

@(test)
phase_continuity :: proc(t:^testing.T) {
    word:=u32(TRANSPORT_INITIAL)
    for tick in ([5]u64{1,77,125,5_000_000,1<<42}) {
        next:=retime(word,0x80000000|128|u32(tick%101),tick)
        testing.expect_value(t,(u64(next>>8)+tick*transport_rate(next))%TRANSPORT_LOOP,
                               (u64(word>>8)+tick*transport_rate(word))%TRANSPORT_LOOP)
        word=next
    }
    stopped:=retime(word,30,63)
    testing.expect_value(t,transport_rate(stopped),0)
    restart:=retime(stopped,TRANSPORT_INITIAL,157)
    testing.expect_value(t,(u64(restart>>8)+157*transport_rate(restart))%TRANSPORT_LOOP,0)
}

@(test)
launch_on_downbeat :: proc(t:^testing.T) {
    a:=u32(TRANSPORT_INITIAL)
    cue:=queue(0,1,0,true)
    b:=retime(a,178,60)
    testing.expect_value(t,position(b,60),position(a,60))
    testing.expect_value(t,playing(cue,u32(position(b,104)/BAR)),0)
    testing.expect_value(t,playing(cue,u32(position(b,105)/BAR)),1)
    testing.expect_value(t,queue(cue,0,0,true),0)
    testing.expect_value(t,playing(queue(cue,2,0,true),1),2)
    testing.expect_value(t,playing(queue(3,2,255,true),0),2)
    testing.expect_value(t,queue(0,3,0,false),3)
}
