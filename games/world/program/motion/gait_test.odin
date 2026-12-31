#+build !freestanding
package motion

import "core:testing"
import la "core:math/linalg"
import "shared:animation"

@(test)
blend_schedule :: proc(t:^testing.T) {
    testing.expect(t,animation.valid(locomotion[:],Node.Stride))
    invalid:=locomotion
    invalid[0].a=.Output
    testing.expect(t,!animation.valid(invalid[:],Node.Stride))
    // A shared leaf must receive the sum from both branches.
    N :: enum { Rest, A, B, First, Second, Out }
    C :: enum { Amount }
    nodes:=[?]animation.Blend(N,C){
        {.First,.Rest,.A,.Amount},{.Second,.Rest,.B,.Amount},{.Out,.First,.Second,.Amount},
    }
    w:=animation.weights(nodes[:],.Out,[C]f32{.Amount=0.5})
    testing.expect(t,w[.Rest]==0.5 && w[.A]==0.25 && w[.B]==0.25)
}

@(test)
landing_seam :: proc(t:^testing.T) {
    // The trailing foot clears the ramp while the capsule is already on
    // the landing. The surface normal changes but its height is continuous.
    for sign in ([2]f32{1,-1}) {
        state:Feet
        p:=pose({phase=0.31,move=1,run=1,landing=2})
        for &v in p {v.y+=0.025}
        leg:=legs[0]
        testing.expect(t,p[leg.toe].y>0.20)
        flat:=Surface{0,{0,1,0}}
        last:=f32(0)
        for i in 0..<10 {
            after:=p
            s:=Surface{sign*0.20,la.normalize(Vec{0,1,-0.4*sign})}
            if i>=5 {s.normal=flat.normal}
            conform(&state,&after,{{s,s},{flat,flat}},{0,0,1},0,0.04,0.01)
            check_bones(t,p,after)
            if i==5 {testing.expect(t,abs(after[leg.toe].y-last)<0.01)}
            last=after[leg.toe].y
        }
    }
}

@(test)
stair_cycles :: proc(t:^testing.T) {
    for direction in ([2]f32{-1,1}) {
        m:=Motion{landing=2,move=1,stairs=direction}
        left:=pose(m)
        m.phase=0.5
        right:=pose(m)
        testing.expect(t,left[.Toe_L].z>left[.Toe_R].z)
        testing.expect(t,abs(left[.Toe_L].z-right[.Toe_R].z)<0.001)
        testing.expect(t,abs(left[.Hip].y-right[.Hip].y)<0.001)
        m.phase=0.25
        testing.expect(t,pose(m)[.Toe_R].y>0.10)
    }
    // Each jog foot has a single contact window, opposite the other.
    for key,i in run_jog_forwards {
        opposite:=run_jog_forwards[(i+13)%26]
        testing.expect(t,key[int(Joint.Toe_L)].y==opposite[int(Joint.Toe_R)].y)
    }
}

@(test)
planted_toes :: proc(t:^testing.T) {
    for speed in ([2]f32{1.05,6.4}) {
        for grade in ([3]f32{-0.4,0,0.4}) {
            normal:=la.normalize(Vec{0,1,-grade})
            m:Motion
            state:Feet
            last:[2]Vec
            samples:[2]int
            for tick in 0..<300 {
                z:=speed*f32(tick)*0.01
                advance(&m,{0,z*grade,z},true,false,0.01)
                p:=pose(m)
                for &v in p {v.y+=0.025}
                raw:=p
                shifts:[2]Vec
                ground:[2]Support
                held:[2]bool
                for leg,i in legs {
                    lock:=&state.plants[i]
                    held[i]=lock.active
                    shifts[i]=plant(lock,m,i,p[leg.toe],0.04,0.01)
                    ground[i]={{(p[leg.ankle].z+shifts[i].z)*grade,normal},
                               {(p[leg.toe].z+shifts[i].z)*grade,normal}}
                }
                conform(&state,&p,ground,{0,0,1},m.base.y,0.04,0.01,shifts)
                check_bones(t,raw,p)
                for leg,i in legs {
                    toe:=p[leg.toe]+m.base
                    if tick>30 && held[i] && state.plants[i].active {
                        testing.expect(t,la.length(toe-last[i])<0.0001)
                        samples[i]+=1
                    }
                    last[i]=toe
                }
            }
            testing.expect(t,samples[0]>10 && samples[1]>10)
        }
    }
}

@(test)
early_contact_and_release :: proc(t:^testing.T) {
    s:Plant
    m:=Motion{grounded=true,move=1,run=1,stairs=-1,phase=0.94}
    toe:=Vec{0,0.045,0.45}
    plant(&s,m,0,toe,0.04,0.01)
    testing.expect(t,s.active)
    first:=s.anchor
    for phase in ([3]f32{0.96,0.98,0}) {
        m.phase=phase
        m.base.z+=0.064
        shift:=plant(&s,m,0,toe,0.04,0.01)
        testing.expect(t,s.active && la.length(m.base+toe+shift-first)<0.0001)
    }
    // A swing that has yet to reach the floor cannot acquire that lock.
    s={}
    m.phase=0.94
    toe.y=0.08
    plant(&s,m,0,toe,0.04,0.01)
    testing.expect(t,!s.active)
}

@(test)
incline_pivot :: proc(t:^testing.T) {
    normal:=la.normalize(Vec{0,1,0.4})
    p:=test_pose(0)
    ground:[2]Support
    for leg,i in legs {
        ground[i]={{-p[leg.ankle].z*0.4,normal},{-p[leg.toe].z*0.4,normal}}
    }
    state:Feet
    state.plants[0].active=true
    held:=p
    conform(&state,&held,ground,{0,0,1},0,0.04,0.01)
    state.plants[0].active=false
    after:=p
    conform(&state,&after,ground,{0,0,1},0,0.04,0.01)
    testing.expect(t,abs(after[.Toe_L].z-held[.Toe_L].z)<0.0001)
}

@(test)
contact_release :: proc(t:^testing.T) {
    s:Plant
    m:=Motion{grounded=true,move=1,phase=0.1}
    toe:=Vec{0,0.04,0.2}
    plant(&s,m,0,toe,0.04,0.01)
    testing.expect(t,s.active)
    m.base.z+=0.02
    shift:=plant(&s,m,0,toe,0.04,0.01)
    testing.expect(t,abs(shift.z+0.02)<0.0001)
    m.phase=0.6
    plant(&s,m,0,toe,0.04,0.01)
    testing.expect(t,!s.active && abs(s.correction.z)<0.02)
    m.grounded=false
    plant(&s,m,1,toe,0.04,0.01)
    testing.expect(t,!s.active)
}
