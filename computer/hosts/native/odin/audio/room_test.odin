package device_audio

import "core:testing"

@(test)
room_monitor_follows_patch :: proc(t:^testing.T) {
    m:=new(Mixer)
    defer free(m)
    m.broadcast.enabled=true
    m.reception.enabled=true
    out:=[2]f32{1,-1}
    room_mix(m,out[:])
    testing.expect_value(t,out,[2]f32{})
    tap:[2]i16le
    testing.expect(t,room_read(&m.broadcast,tap[:]))
    testing.expect_value(t,tap,[2]i16le{32767,-32767})
    feed:=[2]i16le{8192,-8192}
    room_write(&m.reception,feed[:])
    room_mix(m,out[:])
    testing.expect_value(t,out,[2]f32{0.25,-0.25})
    m.reception.enabled=false
    out={1,-1}
    room_mix(m,out[:])
    testing.expect_value(t,out,[2]f32{1,-1})
}
