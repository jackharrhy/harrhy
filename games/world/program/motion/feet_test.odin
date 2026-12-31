#+build !freestanding
package motion

import "core:testing"
import la "core:math/linalg"

test_pose :: proc(phase:f32, walk:=f32(1)) -> Pose {
    p:=pose({landing=2,move=walk,phase=phase})
    for &v in p {v.y+=0.025}
    return p
}

check_bones :: proc(t:^testing.T, before,after:Pose) {
    for l in legs {
        from:=Joint.Hip
        for to in ([3]Joint{l.knee,l.ankle,l.toe}) {
            testing.expect(t,abs(la.length(before[to]-before[from])-la.length(after[to]-after[from]))<0.0001)
            from=to
        }
    }
}

@(test)
flat_clip_and_unsupported_swing :: proc(t:^testing.T) {
    for n in 0..<40 {
        p:=test_pose(f32(n)/40)
        for s in ([2]Surface{{},{0,{0,1,0}}}) {
            after:=p
            state:Feet
            conform(&state,&after,{{s,s},{s,s}},{0,0,1},0,0.04,0.01)
            for j in Joint {testing.expect(t,la.length(after[j]-p[j])<0.0001)}
        }
    }
}

@(test)
split_treads :: proc(t:^testing.T) {
    p:=test_pose(0,0)
    after:=p
    state:Feet
    top,bottom:=Surface{0,{0,1,0}},Surface{-0.16,{0,1,0}}
    conform(&state,&after,{{top,top},{bottom,bottom}},{0,0,1},0.16,0.04,0.01)
    check_bones(t,p,after)
    testing.expect(t,abs(after[.Toe_L].y-0.04)<0.0001)
    testing.expect(t,abs(after[.Toe_R].y+0.12)<0.0001)
    testing.expect(t,after[.Hip].y<p[.Hip].y)
    testing.expect(t,after[.Knee_L].z>p[.Knee_L].z)
}

@(test)
ankle_on_upper_lip :: proc(t:^testing.T) {
    p:=test_pose(0,0)
    after:=p
    state:Feet
    top,bottom:=Surface{0,{0,1,0}},Surface{-0.16,{0,1,0}}
    conform(&state,&after,{{top,bottom},{top,top}},{0,0,1},0.16,0.04,0.01)
    check_bones(t,p,after)
    testing.expect(t,after[.Ankle_L].y>=0.0399)
    testing.expect(t,after[.Toe_L].y>bottom.height+0.04)
}

@(test)
step_up_keeps_pelvis_continuous :: proc(t:^testing.T) {
    p:=test_pose(0,0)
    state:Feet
    top:=Surface{0,{0,1,0}}
    previous:=p[.Hip].y
    for i in 0..<15 {
        after:=p
        base:=f32(0) if i==0 else f32(0.16)
        conform(&state,&after,{{top,top},{top,top}},{0,0,1},base,0.04,0.01)
        check_bones(t,p,after)
        testing.expect(t,abs(after[.Hip].y+base-previous)<0.03)
        testing.expect(t,abs(after[.Toe_L].y-0.04)<0.0001)
        previous=after[.Hip].y+base
    }
    testing.expect(t,abs(previous-p[.Hip].y-0.16)<0.0001)
}

@(test)
incline :: proc(t:^testing.T) {
    for grade in ([2]f32{0.4,-0.4}) {
        normal:=la.normalize(Vec{0,1,-grade})
        state:Feet
        for n in 0..<120 {
            p:=test_pose(f32(n)/120)
            after:=p
            floor:[2]Support
            for leg,i in legs {
                floor[i]={{p[leg.ankle].z*grade,normal},{p[leg.toe].z*grade,normal}}
            }
            conform(&state,&after,floor,{0,0,1},grade*f32(n)*0.01,0.04,0.01)
            check_bones(t,p,after)
            for l in legs {
                testing.expect(t,la.dot(after[l.toe],normal)>=0.0399)
                testing.expect(t,la.dot(after[l.ankle],normal)>=0.0399)
                if p[l.toe].y<=0.041 {
                    testing.expect(t,abs(la.dot(after[l.toe],normal)-0.04)<0.002)
                }
            }
        }
    }
}
