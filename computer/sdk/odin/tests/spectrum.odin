package tests

import "computer:spectrum"
import "computer:monitor"
import "computer:signal"
import le "core:encoding/endian"
import "core:math"
import "core:testing"

@(test)
stereo_energy :: proc(t:^testing.T) {
    a:spectrum.Analysis
    pcm:[spectrum.N][2]f32
    spectrum.update(&a,pcm[:])
    testing.expect(t,a.bins=={})
    for &s,i in pcm {
        x:=math.sin(f32(i)*(2*math.PI*16/spectrum.N))
        s={x,-x}
    }
    spectrum.update(&a,pcm[:])
    testing.expect(t,abs(a.bins[15]-1)<0.0001 && a.bins[26]<0.0001)
    for &s in pcm {s.y=s.x}
    spectrum.update(&a,pcm[:])
    testing.expect(t,abs(a.bins[15]-1)<0.0001)
}

@(test)
monitor_is_transparent :: proc(t:^testing.T) {
    k:=monitor.kernel(2)
    state:monitor.State
    x:=signal.Stereo{1.25,-0.75}
    inputs:=[1]^signal.Stereo{&x}
    outputs:[1]signal.Stereo
    history:[2]u32
    frame:=signal.Frame{state=&state,inputs=inputs[:],outputs=outputs[:],trace=history[:]}
    k.configure(&frame,{256,0,0,0,0})
    k.sample(&frame)
    testing.expect(t,outputs[0]==x && frame.cursor==1)
    bytes:[12]byte
    le.put_u32(bytes[8:],.Little,history[0])
    tail:[1]signal.Stereo
    peak:=spectrum.unpack(bytes[:],tail[:])
    testing.expect(t,abs(peak-0.125)<0.0001 && abs(tail[0].y+0.075)<0.0001)
    k.configure(&frame,{})
    x={-2.0,0.5}
    k.sample(&frame)
    testing.expect(t,outputs[0]==x && frame.cursor==1 && history[1]==0)
}
