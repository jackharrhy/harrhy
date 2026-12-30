package canvas_view

import "core:math"

Style :: enum { Subway, Curved, Manhattan, Direct }
Point :: [2]f32
// Two sockets, two horizontal leads and one optional cross-row lane.
Path :: struct {
    points: [6]Point,
    count: int,
}

push :: proc(path:^Path, p:Point) {
    n:=path.count
    if n>0 && path.points[n-1]==p {return}
    if n>=2 {
        a,b:=path.points[n-2],path.points[n-1]
        if a.x==b.x && b.x==p.x && (b.y-a.y)*(p.y-b.y)>=0 ||
           a.y==b.y && b.y==p.y && (b.x-a.x)*(p.x-b.x)>=0 {
            path.points[n-1]=p
            return
        }
    }
    path.points[n]=p
    path.count+=1
}

route :: proc(a,b:Point,style:Style,detour:bool,lane:f32,reach:f32=20,bend:f32=0) -> (p:Path) {
    push(&p,a)
    dx:=b.x-a.x
    if detour {
        arm:=reach if dx<=0 else min(reach,dx*0.35)
        if dx<10 {arm=reach}
        push(&p,{a.x+arm,a.y})
        push(&p,{a.x+arm,lane})
        push(&p,{b.x-arm,lane})
        push(&p,{b.x-arm,b.y})
    } else if style!=.Direct {
        x:=a.x+clamp(dx*0.5+bend,dx*0.2,dx*0.8)
        push(&p,{x,a.y})
        push(&p,{x,b.y})
    }
    push(&p,b)
    return
}

length :: proc(p:Point) -> f32 {return math.sqrt(p.x*p.x+p.y*p.y)}

corner :: proc(a,b,c:Point,style:Style) -> (start,end:Point) {
    if style==.Manhattan || style==.Direct {return b,b}
    d,e:=length(a-b),length(c-b)
    if min(d,e)==0 {return b,b}
    radius:=min(f32(24) if style==.Curved else 12,d*0.5,e*0.5)
    return b+(a-b)*(radius/d),b+(c-b)*(radius/e)
}

distance :: proc(p,a,b:Point) -> f32 {
    d:=b-a
    q:=p-a
    k:=clamp((q.x*d.x+q.y*d.y)/max(f32(0.00001),d.x*d.x+d.y*d.y),0,1)
    return length(q-k*d)
}

// Logical screen coordinates. The release margin keeps two close sockets
// from oscillating when a hand wobbles at the boundary.
magnet_score :: proc(delta:Point,latched:bool)->f32 {
    d:=length(delta)
    if d>(f32(26) if latched else 18) {return 1e9}
    return d-4 if latched else d
}
