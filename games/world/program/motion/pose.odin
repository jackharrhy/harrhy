package motion

import "core:math"
import la "core:math/linalg"
import "shared:animation"

Vec :: [3]f32

// Quaternius clips sampled at 30 Hz. The packed order is shared with
// tools/import_motion.py. Local axes are right, up and forward.
Joint :: enum { Hip, Chest, Head, Elbow_L, Wrist_L, Knee_L, Ankle_L, Toe_L,
                Elbow_R, Wrist_R, Knee_R, Ankle_R, Toe_R }
Motion_Key :: [len(Pose)][3]i16
Pose :: [Joint]Vec

Motion :: struct {
    base, forward: Vec,
    phase, seconds, move, run, duck, air, landing, stairs: f32,
    ready, grounded: bool,
}

// Advance once per simulation step, regardless of the number of views.
advance :: proc(m:^Motion, position:Vec, ground, duck:bool, dt:f32, stairs:=f32(0)) {
    delta:=position-m.base
    if !m.ready || la.dot(delta,delta)>1 {
        m^={ready=true,base=position,forward={},grounded=ground,landing=2}
        delta={}
    }
    m.base=position
    delta.y=0
    distance:=la.length(delta)
    speed:=distance/dt
    m.stairs+=clamp(stairs-m.stairs,-10*dt,10*dt)
    if ground {
        if !m.grounded && m.air>0.6 {m.landing=0}
        m.move+=clamp(min(speed,1)-m.move,-10*dt,12*dt)
        m.run+=clamp(clamp((speed-1.1)/4.9,0,1)-m.run,-12*dt,12*dt)
        // The physics controller owns displacement. Advance by the distance
        // actually covered using the travel extracted from each source clip.
        if distance>0.00001 {
            m.forward=delta/distance
            stride:=WALK_FORWARDS_METRES+(RUN_JOG_FORWARDS_METRES-WALK_FORWARDS_METRES)*m.run
            // Keep walking strides close to the capture. At running speed
            // skip treads rather than playing a walk at 16 steps/second.
            stair_stride:=STAIR_UP_METRES if m.stairs>0 else STAIR_DOWN_METRES
            stride+=(max(stair_stride,speed*0.50)-stride)*abs(m.stairs)
            m.phase+=distance/(stride+(WALK_CROUCHED_FORWARDS_METRES-stride)*m.duck)
            m.phase-=f32(int(m.phase))
        }
    }
    m.duck=clamp(m.duck+dt*(9 if duck else -9),0,1)
    m.air=clamp(m.air+dt*(-12 if ground else 12),0,1)
    m.grounded=ground
    m.landing+=dt
    m.seconds+=dt
    // 220 seconds is a whole number of both 75- and 88-frame loops.
    if m.seconds>=220 {m.seconds-=220}
}

sample_clip :: proc(keys:[]Motion_Key, frame:f32) -> (out:Pose) {
    last:=len(keys)-1
    a:=min(int(frame),last-1)
    t:=clamp(frame-f32(a),0,1)
    for j in Joint {
        for k in 0..<3 {
            x,y:=f32(keys[a][int(j)][k]),f32(keys[a+1][int(j)][k])
            out[j][k]=(x+(y-x)*t)*0.001
        }
    }
    return
}

loop_clip :: proc(keys:[]Motion_Key, seconds:f32) -> Pose {
    frame:=seconds*30
    return sample_clip(keys,frame-f32(int(frame)/(len(keys)-1)*(len(keys)-1)))
}

// Contact phase is shared across locomotion clips. Zero is left contact,
// half a cycle is right contact. Only the GLB walk and jog need a shift.
cycle :: proc(keys:[]Motion_Key,phase:f32,contact:f32) -> Pose {
    period:=f32(len(keys)-1)
    frame:=phase*period+contact
    return sample_clip(keys,frame-period if frame>=period else frame)
}

Node :: enum {
    Idle, Walk, Jog, Up, Down, Crouch, Crawl, Land, Jump,
    Stride, Climb, Travel, Stand, Low, Ground, Touchdown, Output,
}
Ratio :: enum { Run, Descending, Stairs, Move, Duck, Landing, Air }

locomotion := [?]animation.Blend(Node,Ratio){
    {.Stride,    .Walk,      .Jog,    .Run},
    {.Climb,     .Up,        .Down,   .Descending},
    {.Travel,    .Stride,    .Climb,  .Stairs},
    {.Stand,     .Idle,      .Travel, .Move},
    {.Low,       .Crouch,    .Crawl,  .Move},
    {.Ground,    .Stand,     .Low,    .Duck},
    {.Touchdown, .Ground,    .Land,   .Landing},
    {.Output,    .Touchdown, .Jump,   .Air},
}

pose :: proc(m:Motion) -> (out:Pose) {
    landing:=m.landing*30
    ratios:=[Ratio]f32{
        .Run=m.run,
        .Descending=f32(int(m.stairs<0)),
        .Stairs=math.smoothstep(f32(0),1,abs(m.stairs))*(1-0.37*m.run),
        .Move=m.move,
        .Duck=m.duck,
        .Landing=clamp((len(jump_landing)-1-landing)/10,0,1)*(1-m.move)*(1-m.duck),
        .Air=m.air,
    }
    weights:=animation.weights(locomotion[:],.Output,ratios)
    for i in 0..<int(Node.Stride) {
        node:=Node(i)
        w:=weights[node]
        if w==0 {continue}
        sample:Pose
        #partial switch node {
        case .Idle:   sample=loop_clip(idle_relaxed[:],m.seconds)
        case .Walk:   sample=cycle(walk_forwards[:],m.phase,4)
        case .Jog:    sample=cycle(run_jog_forwards[:],m.phase,1)
        case .Up:     sample=cycle(stair_up[:],m.phase,0)
        case .Down:   sample=cycle(stair_down[:],m.phase,0)
        case .Crouch: sample=loop_clip(idle_crouching[:],m.seconds)
        case .Crawl:  sample=cycle(walk_crouched_forwards[:],m.phase,0)
        case .Land:   sample=sample_clip(jump_landing[:],landing)
        case .Jump:   sample=loop_clip(jump_in_the_air[:],m.seconds)
        }
        if w==1 {return sample}
        for j in Joint {out[j]+=sample[j]*w}
    }
    return
}

// Analytical two-bone reach. Preserve the clip's bend plane and lengths,
// clamping an unreachable target while the plug travels out of its socket.
reach :: proc(a,b,c,target,pole:Vec) -> (elbow,hand:Vec) {
    upper,lower:=la.length(b-a),la.length(c-b)
    axis:=la.normalize(target-a)
    if la.dot(axis,axis)<0.5 {axis=la.normalize(c-a)}
    d:=clamp(la.length(target-a),abs(upper-lower)+0.0001,upper+lower)
    along:=0.5*(d+(upper*upper-lower*lower)/d)
    bend:=pole-axis*la.dot(pole,axis)
    if la.dot(bend,bend)<0.00001 {
        hint:=Vec{0,-1,0} if abs(axis.y)<0.9 else Vec{1,0,0}
        bend=hint-axis*la.dot(hint,axis)
    }
    return a+axis*along+la.normalize(bend)*math.sqrt(max(f32(0),upper*upper-along*along)),a+axis*d
}
