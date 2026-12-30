package tests

import "core:testing"
import "computer:audio"

@(test)
replay_split :: proc(t:^testing.T) {
    pcm:=[6]f32le{1,1,1,1,1,1}
    inputs:=[1]audio.Signal{{7,pcm[:]}}
    events:=[2]audio.Control{{11,0,7,1,2},{14,0,0,0,0}}
    a,b:[1]audio.Cable
    x,y:[6]f32
    testing.expect(t,audio.render_bus(10,a[:],inputs[:],events[:],x[:]))
    testing.expect(t,audio.render_bus(10,b[:],inputs[:],events[:1],y[:2]))
    inputs[0].samples=pcm[2:]
    testing.expect(t,audio.render_bus(12,b[:],inputs[:],events[1:],y[2:]))
    testing.expect(t,x==y && x==[6]f32{0,0.5,1,1,0,0})
    testing.expect(t,!audio.render_bus(12,b[:],inputs[:],events[:],y[:]))
}

@(test)
bus_routing_boundaries :: proc(t: ^testing.T) {
    short := [3]f32le{1, 2, -1}
    full := [6]f32le{1, 1, 1, 1, 1, 1}
    signals := [3]audio.Signal{{7, short[:]}, {7, full[:]}, {8, full[:]}}
    events := [5]audio.Control{
        {10, 0, 7, 1, 4}, {10, 1, 9, 1, 4},
        {12, 1, 0, 0, 0}, {12, 1, 8, 0.5, 2}, {15, 0, 0, 0, 0},
    }
    cables: [2]audio.Cable
    dst: [6]f32
    dst[0] = 42
    testing.expect(t, !audio.render_bus(10, cables[:], signals[:], events[:], dst[:5]))
    testing.expect(t, dst[0] == 42 && cables[0].source == 0)
    testing.expect(t, audio.render_bus(10, cables[:], signals[:], events[:2], dst[:2]))
    testing.expect(t, cables[1].gain == 0.5)
    for &s in signals { s.samples = s.samples[2:] }
    testing.expect(t, audio.render_bus(12, cables[:], signals[:], events[2:4], dst[2:5]))
    testing.expect(t, cables[0].gain == 1 && cables[0].remaining == 0)
    signals[2].samples = full[5:]
    testing.expect(t, audio.render_bus(15, cables[:], signals[:], events[4:], dst[5:]))
    testing.expect(t, dst == [6]f32{0.25, 0, -0.5, 0.5, 0.5, 0.5})
}
