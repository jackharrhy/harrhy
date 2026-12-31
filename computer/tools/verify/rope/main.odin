package main

import "core:fmt"
import "core:time"
import la "core:math/linalg"
import "engine:physics"
import rt "engine:runtime"

V :: physics.Vec
N :: physics.LINKS

main :: proc() {
    // Cross halfway between particles. Pushing only particles misses this.
    a,b:physics.Rope
    a.p[5],a.p[6]={-0.05,0,0},{0.05,0,0}
    b.p[4],b.p[5]={0,0.01,-0.05},{0,0.01,0.05}
    a.radius,b.radius=0.014,0.014
    assert(physics.separate(&a,5,&b,4))
    assert(b.p[4].y-a.p[5].y>=0.02799 && a.p[5].y<0 && b.p[5].y>0.01)
    // A thin raised obstacle fits between the particles of one long link.
    face:=rt.Face{a={-0.01,0,0},b={0.01,0,0},c={0,0.1,0},n={0,0,1}}
    rt.face_bounds(&face)
    scene:=rt.Scene{faces=&face,count=1}
    r:=physics.Rope{radius=0.014}
    for &p,i in r.p {p={(f32(i)-7.5)*0.10,0.04,0.006}}
    lo,hi:=physics.bounds(&r)
    rt.rope_room(&scene,&r,lo,hi)
    assert(r.p[7].z>0.006 && r.p[8].z>0.006)
    assert(r.p[6].z==0.006 && r.p[9].z==0.006)
    bench(2)
    first:=bench(5)
    assert(first==bench(5))
    bench(8)
}

bench :: proc(steps:int) -> (result:[4][N+1]V) {
    faces:=[2]rt.Face{
        {a={-5,0,-5},b={0,0,5},c={5,0,-5},n={0,1,0}},
        {a={-5,0,0},b={5,0,0},c={0,5,0},n={0,0,1}},
    }
    for &f in faces {rt.face_bounds(&f)}
    scene:=rt.Scene{faces=raw_data(faces[:]),count=len(faces)}
    ropes:[4]physics.Rope
    ends:[4]V
    for &r,i in ropes {
        fi:=f32(i)
        ends[i]={0.38+0.34*fi,1.39,0.31}
        physics.start_rope(&r,{fi*0.046,0.71-fi*0.056,0.02},ends[i],{0,0,1},{0,0,1},1.64+0.17*fi,0.014)
    }
    start:=time.tick_now()
    TICKS :: 1000
    min_y,min_z,stretch:=f32(10),f32(10),f32(0)
    for tick in 0..<TICKS {
        for j in 0..<steps {
            for &r,i in ropes {
                end:=ends[i]
                if tick>=200 && tick<800 {
                    t:=(f32(tick-200)+f32(j+1)/f32(steps))*rt.PI/100
                    end+=V{0.5*rt.sine(t+f32(i%2)*rt.PI), -0.48*(1-rt.sine(t+rt.HALF_PI)),0.52*abs(rt.sine(t))}
                }
                physics.integrate(&r,end,{0,0,1},rt.DT/f32(steps))
            }
            rt.rope_contacts(&scene,ropes[:])
        }
        for &r,k in ropes {
            assert(r.p[0]==V{f32(k)*0.046,0.71-f32(k)*0.056,0.02})
            if tick>=800 {assert(r.p[N]==ends[k])}
            total:=f32(0)
            for i in 1..=N {
                total+=la.length(r.p[i]-r.p[i-1])
                min_y,min_z=min(min_y,r.p[i].y),min(min_z,r.p[i].z)
            }
            if tick>900 {stretch=max(stretch,total/r.length-1)}
        }
    }
    us:=time.duration_microseconds(time.tick_since(start))/TICKS
    fmt.println(steps,"substeps, us/tick",us,"min y/z",min_y,min_z,"rest stretch",stretch)
    assert(min_y>=0.012 && min_z>=0.012 && stretch<0.01)
    for &r,i in ropes {result[i]=r.p}
    return
}

