package audio

import "core:math"

// Bits in a column are independent pulse ranges, ordered inside to outside.
Sweep_Pattern :: [24]u8
SWEEP_STEP :: 4800
SWEEP_PERIOD :: len(Sweep_Pattern)*SWEEP_STEP
Sweep :: struct {
    clock: int,
    active: u8,
    pan: f32,
}

sweep_start :: proc() -> (p:Sweep_Pattern) {
    p[0],p[4],p[7],p[12],p[16],p[21] = 4,2,8,1,4,2
    return
}

// Latch edits on the crossing. Neither frame rate nor block length sets tempo.
sweep_sample :: proc(s:^Sweep, pattern:^Sweep_Pattern) -> [2]f32 {
    step,tick := s.clock/SWEEP_STEP,s.clock%SWEEP_STEP
    if tick==0 {
        s.active=pattern[step]
        s.pan=math.sin(f32(step)*(2*math.PI/len(Sweep_Pattern)))*0.55
    }
    s.clock=(s.clock+1)%SWEEP_PERIOD
    if s.active==0 { return {} }
    t:=f32(tick)/SWEEP_STEP
    level:f32
    for j in 0..<4 {
        if s.active & (1<<uint(j))==0 { continue }
        phase:=f32(39+17*j)*t
        triangle:=1-4*abs(phase-f32(int(phase))-0.5)
        level+=0.13*triangle*min(t*80,1)*(1-t)*(1-t)*(1-t)
    }
    return {level*(1-s.pan),level*(1+s.pan)}
}
