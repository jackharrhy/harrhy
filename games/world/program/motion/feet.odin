package motion

import la "core:math/linalg"
import "core:math"
import "shared:animation"

Leg :: struct { knee, ankle, toe: Joint }
legs :: [2]Leg{{.Knee_L,.Ankle_L,.Toe_L},{.Knee_R,.Ankle_R,.Toe_R}}

// Heights relative to the movement capsule's base. A zero normal is a miss.
Surface :: struct { height:f32, normal:Vec }
Support :: struct { ankle, toe: Surface }
Feet :: struct {
    hip_y: f32,
    tracking: bool,
    plants:[2]Plant,
    support:[2]animation.Spring,
}

Plant :: struct {
    anchor, correction:Vec,
    active:bool,
}

// The same contact marker drives the sample and the IK target. Release
// the previous correction through toe-off, including during a turn.
plant :: proc(s:^Plant,m:Motion,side:int,toe:Vec,radius,dt:f32) -> Vec {
    phase:=m.phase+f32(side)*0.5
    if phase>=1 {phase-=1}
    duration:=0.46-0.34*m.run
    duration+=(0.49-0.32*m.run-duration)*abs(m.stairs)
    duration+=(0.40-duration)*m.duck
    // The blended clip may come down before its nominal contact marker.
    touchdown:=phase>0.9 && toe.y<=radius+0.006
    stance:=(phase<duration || touchdown) && m.move>0.65 && m.grounded && m.air==0
    if stance && !s.active && toe.y<=radius+0.05 {
        s.anchor=toe+m.base+s.correction
        s.active=true
    }
    delta:=s.anchor-m.base-toe
    delta.y=0
    if !stance || toe.y>radius+0.065 || la.length(delta)>0.24 {s.active=false}
    if s.active {s.correction=delta}
    else {s.correction*=max(f32(0),1-26*dt)}
    return s.correction
}

place :: proc(p:Pose, leg:Leg, floor:Support, radius:f32) -> (offset:f32, foot:Vec, minimum:f32) {
    ankle,toe:=p[leg.ankle],p[leg.toe]
    foot=toe-ankle
    // Follow the recorded heel lift and toe roll. Only rotate the foot
    // towards the floor while the ball of the foot is close to contact.
    swing:=clamp((toe.y-radius-0.025)/0.10,0,1)
    weight:=1-swing*swing*(3-2*swing)
    if floor.toe.normal.y>0 {
        up:=Vec{0,1,0}
        n:=la.normalize(up+(floor.toe.normal-up)*weight)
        axis:=la.cross(up,n)
        rotated:=foot+la.cross(axis,foot)+la.cross(axis,la.cross(axis,foot))/(1+n.y)
        // Pivot about the toe through both stance and release. Switching
        // the pivot to the ankle on toe-off kicks the toe along the ramp.
        rise:=floor.toe.height+radius/floor.toe.normal.y-radius+foot.y-rotated.y
        offset=rise
        minimum=rise+radius-toe.y
        foot=rotated
    }
    // When a foot bridges a tread edge, either end may be the higher one.
    if floor.ankle.normal.y>0 {
        shift:=toe-ankle-foot
        shift.y=0
        heel:=floor.ankle
        minimum=max(minimum,heel.height+(radius-la.dot(heel.normal,shift))/heel.normal.y-ankle.y)
    }
    offset=max(offset,minimum)
    return
}

// Pose and samples are in world axes relative to the capsule. Only the
// displayed skeleton moves. Never feed pelvis correction back into physics.
conform :: proc(state:^Feet, p:^Pose, ground:[2]Support, forward:Vec, base_y,radius,dt:f32, shifts:=[2]Vec{}) {
    offsets:[2]f32
    targets:=shifts
    feet:[2]Vec
    hip:=p[.Hip]
    lift:=f32(0)
    limit:=f32(1)
    for leg,i in legs {
        offset,foot,minimum:=place(p^,leg,ground[i],radius)
        offsets[i],feet[i]=offset,foot
        a,b:=p[leg.knee],p[leg.ankle]
        correction:=p[leg.toe]-b-foot
        targets[i]+=Vec{correction.x,0,correction.z}
        if state.plants[i].active && ground[i].toe.normal.y>0 {offsets[i]=minimum}
        // Track support in world space so the movement capsule can step
        // independently of the recorded swing. Contact always wins.
        support:=&state.support[i]
        clearance:=p[leg.toe].y-radius
        if !state.tracking || state.plants[i].active || ground[i].toe.normal.y<=0 || clearance<=0.001 {
            support^={base_y+offsets[i],0}
        } else {
            animation.follow(support,base_y+offsets[i],0.025*clamp(clearance/0.14,0,1),dt)
            // Keep some authored clearance when the support rises faster
            // than the filter, particularly just after toe-off.
            offsets[i]=max(minimum+min(clearance,radius*0.5),support.value-base_y)
        }
        lift+=offsets[i]*0.5
        length:=la.length(a-hip)+la.length(b-a)
        delta:=hip-b-targets[i]
        vertical:=math.sqrt(max(f32(0),length*length-delta.x*delta.x-delta.z*delta.z))
        limit=min(limit,offsets[i]+vertical-delta.y)
    }
    // Ease capsule step-ups in world space, without filtering clip bob.
    if state.tracking {
        prev:=state.hip_y-base_y
        lift=prev+clamp(lift-prev,-2.8*dt,2.8*dt)
    }
    lift=min(lift,limit)
    state.hip_y,state.tracking=base_y+lift,true
    for &v in p^ {v.y+=lift}
    for leg,i in legs {
        a,b:=p[leg.knee],p[leg.ankle]
        if abs(offsets[i]-lift)>0.00001 || targets[i]!=(Vec{}) {
            axis:=la.normalize(b-p[.Hip])
            pole:=a-p[.Hip]
            pole-=axis*la.dot(pole,axis)
            if la.dot(pole,pole)<0.0001 {pole=forward}
            b+=targets[i]
            b.y+=offsets[i]-lift
            p[leg.knee],p[leg.ankle]=reach(p[.Hip],a,p[leg.ankle],b,pole)
        }
        p[leg.toe]=p[leg.ankle]+feet[i]
    }
}
