package device_audio

import "core:testing"
import patch "../../../../shared/chip"

@(test)
render_ring_alignment :: proc(t:^testing.T) {
    for frames in ([]int{1,64,128,256,279,512,1115,2048}) {
        capacity:=ring_frames(frames)
        testing.expect(t,capacity%patch.QUANTUM==0)
        // A 44.1 kHz device drifts through every possible vector offset.
        testing.expect(t,capacity-(patch.QUANTUM-1)>=max_reserve(frames) && max_reserve(frames)>=reserve_frames(frames)+2*patch.QUANTUM && reserve_frames(frames)>=2*frames+patch.QUANTUM)
    }
}

@(test)
render_ring_wrap_and_starvation :: proc(t:^testing.T) {
    data:=[8]f32{2,-2,3,-3,99,99,1,-1}
    r:=Render_Ring{samples=data[:],read_at=6,queued=6}
    out:=[4]f32{99,99,99,99}
    testing.expect(t,take(&r,out[:])==2 && out==[4]f32{1,-1,2,-2})
    testing.expect(t,take(&r,out[:])==1 && out==[4]f32{3,-3,0,0})
    testing.expect(t,r.read_at==4 && r.queued==0)
    testing.expect(t,take(&r,out[:])==0 && out==[4]f32{})
    testing.expect(t,r.read_at==4 && r.queued==0)
}
