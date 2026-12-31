package physics

import la "core:math/linalg"

// Physical resolution is independent of the number of rings in the rendered tube.
LINKS :: 16
Rope :: struct {
    p, prior: [LINKS+1]Vec,
    length, radius: f32,
    feed, exit: Vec,
    low, high: [LINKS]Vec,
}

start_rope :: proc(r:^Rope, guide, end, feed, exit:Vec, length, radius:f32) {
    r^={length=length,radius=radius,feed=feed,exit=exit}
    for &p,i in r.p {
        t:=f32(i)/LINKS
        p=guide+(end-guide)*t+(feed*0.42-Vec{0,0.61,0})*(4*t*(1-t))
    }
    r.prior=r.p
}

link_length :: proc(r:^Rope,i,j:int,rest,weight:f32) {
    d:=r.p[j]-r.p[i]
    dist:=la.length(d)
    if dist<0.000001 {return}
    scale:=f32(1) if i==0 || j==LINKS else f32(0.5)
    delta:=d*((dist-rest)*weight*scale/dist)
    if i>0 {r.p[i]+=delta}
    if j<LINKS {r.p[j]-=delta}
}

integrate :: proc(r:^Rope,end,exit:Vec,dt:f32) {
    r.p[LINKS],r.exit=end,exit
    // Feed a little more jacket through the guide when pulling a plug taut.
    rest:=max(r.length,la.length(end-r.p[0])+0.10)/LINKS
    for i in 1..<LINKS {
        p:=r.p[i]
        v:=(p-r.prior[i])*(1-3.7*dt)
        r.p[i]+=v*min(f32(1),dt*5/max(f32(0.000001),la.length(v)))-Vec{0,9.81*dt*dt,0}
        r.prior[i]=p
    }
    // Compliant two-link chords resist folding. The ends leave their
    // fittings along the local axis before the cable takes its own weight.
    for i in 0..<LINKS-1 {link_length(r,i,i+2,2*rest,0.015)}
    r.p[1]+=(r.p[0]+r.feed*rest-r.p[1])*0.09
    r.p[LINKS-1]+=(end+exit*rest-r.p[LINKS-1])*0.09
    for i in 0..<LINKS {link_length(r,i,i+1,rest,1)}
    for i in 0..<LINKS {link_length(r,LINKS-i-1,LINKS-i,rest,1)}
}

bounds :: proc(r:^Rope) -> (lo,hi:Vec) {
    lo,hi=r.p[0],r.p[0]
    for i in 0..<LINKS {
        for k in 0..<3 {
            r.low[i][k]=min(r.p[i][k],r.p[i+1][k])-r.radius
            r.high[i][k]=max(r.p[i][k],r.p[i+1][k])+r.radius
            lo[k]=min(lo[k],r.low[i][k])
            hi[k]=max(hi[k],r.high[i][k])
        }
    }
    return
}

overlap :: #force_inline proc(lo,hi,a,b:Vec) -> bool {
    return lo.x<=b.x && hi.x>=a.x && lo.y<=b.y && hi.y>=a.y && lo.z<=b.z && hi.z>=a.z
}

weights :: proc(i:int,t:f32) -> (f32,f32) {
    return 1-t if i!=0 else 0,t if i+1!=LINKS else 0
}

// Resolve contact at the nearest point anywhere along each capsule.
separate :: proc(a:^Rope,i:int,b:^Rope,j:int) -> bool {
    gap:=a.radius+b.radius
    hit:Closest
    fb_segment_distance(&a.p[i],&a.p[i+1],&b.p[j],&b.p[j+1],&hit)
    diff:=hit.a-hit.b
    dist2:=la.dot(diff,diff)
    if dist2>=gap*gap {return false}
    w,x:=weights(i,hit.t)
    y,z:=weights(j,hit.u)
    mass:=w*w+x*x+y*y+z*z
    if mass<0.001 {return false}
    n:=diff
    if dist2<1e-12 {
        n=la.cross(a.p[i+1]-a.p[i],b.p[j+1]-b.p[j])
        if la.dot(n,n)<1e-12 {n={0,0,1}}
    }
    n=la.normalize(n)
    push:=n*min(gap,(gap-la.dot(n,diff))/mass)
    a.p[i]+=push*w
    a.p[i+1]+=push*x
    b.p[j]-=push*y
    b.p[j+1]-=push*z
    return true
}

collide_ropes :: proc(ropes:[]Rope) {
    for &a,k in ropes {
        for &b,h in ropes[k:] {
            for i in 0..<LINKS {
                first:=i+2 if h==0 else 0
                for j in first..<LINKS {
                    if !overlap(a.low[i],a.high[i],b.low[j],b.high[j]) {continue}
                    separate(&a,i,&b,j)
                }
            }
        }
    }
}
