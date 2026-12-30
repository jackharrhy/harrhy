package device_audio

import "core:testing"
import patch "../../../../shared/chip"

@(test)
render_ring_alignment :: proc(t:^testing.T) {
    for frames in ([]int{1,64,128,256,279,512,1115,2048}) {
        capacity:=ring_frames(frames)
        testing.expect(t,capacity%patch.QUANTUM==0)
        // A 44.1 kHz device drifts through every possible vector offset.
        testing.expect(t,capacity-(patch.QUANTUM-1)>=max_reserve(frames) && max_reserve(frames)>=reserve_frames(frames)+2*patch.QUANTUM && reserve_frames(frames)==2*frames)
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

@(test)
adaptive_lead :: proc(t:^testing.T) {
    testing.expect(t,refill_guard(128)==0 && refill_guard(160)==96)
    for period in ([]int{128,140}) {
        floor:=2*period
        goal:=floor
        state:Tuning
        consumed:u64
        for i in 0..<1000 {
            frames:=period-int(period==140 && i%2==0)
            consumed+=u64(frames)
            goal=tune(&state,period,goal,consumed,0,floor-frames,floor)
        }
        testing.expect(t,goal==floor)
        consumed+=2*u64(period)
        goal=tune(&state,period,goal,consumed,0,0,floor)
        testing.expect(t,goal==floor+patch.QUANTUM)
        consumed+=u64(period)
        goal=tune(&state,period,goal,consumed,1,0,floor)
        testing.expect(t,goal==floor+2*patch.QUANTUM)
        testing.expect(t,tune(&state,period,goal,consumed,1,0,floor)==goal)
        for _ in 0..<2 {
            consumed+=RATE
            goal=tune(&state,period,goal,consumed,1,goal-period,floor)
        }
        testing.expect(t,goal==floor)
    }
}

@(test)
loss_only_lead :: proc(t:^testing.T) {
    period :: 128
    floor :: 2*period
    state:=Tuning{loss_only=true}
    // Two complete reads without a producer wake leave no spare PCM.
    goal:=tune(&state,period,floor,2*period,0,0,floor)
    testing.expect(t,goal==floor)
    goal=tune(&state,period,goal,3*period,period,0,floor)
    testing.expect(t,goal==floor+patch.QUANTUM)
    testing.expect(t,tune(&state,period,goal,3*period,period,0,floor)==goal)
    testing.expect(t,tune(&state,period,goal,3*period+RATE,period,goal-period,floor)==floor)
}
