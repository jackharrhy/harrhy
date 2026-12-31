#+build !freestanding
package motion

import "core:testing"
import la "core:math/linalg"

@(test)
source_cycles :: proc(t:^testing.T) {
    for keys in ([?][]Motion_Key{idle_relaxed[:],idle_crouching[:],walk_forwards[:],
                                 run_jog_forwards[:],walk_crouched_forwards[:],jump_in_the_air[:],
                                 stair_up[:],stair_down[:]}) {
        testing.expect(t,keys[0]==keys[len(keys)-1])
        testing.expect(t,keys[0]!=keys[len(keys)/2])
    }
    stand:=pose({landing=2})
    low:=pose({landing=2,duck=1})
    testing.expect(t,low[.Head].y<stand[.Head].y-0.5)
    shin:=la.length(stand[.Knee_L]-stand[.Ankle_L])
    testing.expect(t,abs(shin-la.length(low[.Knee_L]-low[.Ankle_L]))<0.005)
}

@(test)
advance_by_distance :: proc(t:^testing.T) {
    motion:[2]Motion
    pos:Vec
    advance(&motion[0],pos,true,false,0.01)
    for _ in 0..<100 {
        pos.x+=0.01
        advance(&motion[0],pos,true,false,0.01)
    }
    testing.expect(t,abs(motion[0].phase-1/WALK_FORWARDS_METRES)<0.0001)
    phase:=motion[0].phase
    for _ in 0..<20 {advance(&motion[0],pos,true,false,0.01)}
    testing.expect(t,phase==motion[0].phase && motion[0].move==0)
    testing.expect(t,!motion[1].ready)
    pos.x+=10
    advance(&motion[0],pos,true,false,0.01)
    testing.expect(t,motion[0].phase==0)
}

@(test)
cable_reach :: proc(t:^testing.T) {
    p:=pose({landing=2})
    a,b,c:=p[.Chest],p[.Elbow_R],p[.Wrist_R]
    for goal,i in ([?]Vec{a+{0.1,0,0.42},a+{0,0,4},a}) {
        elbow,hand:=reach(a,b,c,goal,b-a)
        testing.expect(t,abs(la.length(elbow-a)-la.length(b-a))<0.0001)
        testing.expect(t,abs(la.length(elbow-hand)-la.length(b-c))<0.0001)
        if i==0 {testing.expect(t,la.length(hand-goal)<0.0001)}
    }
}
