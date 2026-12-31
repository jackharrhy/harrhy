package world_game

import rt "engine:runtime"
import "engine:physics"
import "computer:draw"
import "core:math/linalg"
import "core:mem"

// One indexed sweep for the whole loom. Keep the frame at the last cable
// guide so moving a plug only rewrites its free span.
SIDES :: 12
Sweep :: struct {
    point, radial:rt.Vec,
    next:u32,
    colour:rt.Vec,
}
Cable :: struct {
    guide:Sweep,
    seam:[SIDES]draw.Vertex,
    last:[physics.LINKS+1]rt.Vec,
}
Loom :: struct {
    installed:bool,
    revision:u32,
    bounds, fixed:rt.Draw_Bounds,
    centre:rt.Vec,
    vertices:[]draw.Vertex,
    indices:[]u32,
    nv,ni:u32,
    cables:[len(cords)]Cable,
}
loom:Loom

// Preserve the plug hue in a dark rubber jacket.
jacket :: proc(colour:u32) -> rt.Vec {
    rgb:=rt.Vec{f32(colour&255),f32(colour>>8&255),f32(colour>>16&255)}
    return rt.Vec{16,17,20}+rgb*0.225
}

section :: proc(s:^Sweep,p,direction:rt.Vec,first:=false) {
    if overflow {return}
    start:=s.next
    if !rt.grow_index(&loom.vertices,start+SIDES) {overflow=true;return}
    tangent:=rt.normal(direction)
    // Transport the cross section around bends without a world-up flip.
    u:=s.radial-tangent*rt.dot(s.radial,tangent)
    if rt.dot(u,u)<0.00001 {
        ref:=rt.Vec{1,0,0} if abs(tangent.x)<0.9 else rt.Vec{0,1,0}
        u=linalg.cross(tangent,ref)
    }
    u=rt.normal(u)
    v:=linalg.cross(tangent,u)
    if !first && !loom.installed && !rt.grow_index(&loom.indices,loom.ni+6*SIDES) {overflow=true;return}
    for j in 0..<SIDES {
        theta:=f32(j)*(2*rt.PI/SIDES)
        n:=u*rt.sine(theta+rt.HALF_PI)+v*rt.sine(theta)
        light:=rt.dot(n,{-0.32,0.79,0.51})
        rgb:=s.colour*(0.74+light*0.31)+rt.Vec{8,9,10}*max(f32(0),light*light*light)
        colour:=0xff000000 | u32(rgb.z)<<16 | u32(rgb.y)<<8 | u32(rgb.x)
        a,b:=start+u32(j),start+u32((j+1)%SIDES)
        loom.vertices[a]={p=p+n*JACKET_RADIUS,normal=n,color=colour}
        if !first && !loom.installed {
            for index in ([6]u32{a-SIDES,b-SIDES,b,b,a,a-SIDES}) {
                loom.indices[loom.ni]=index
                loom.ni+=1
            }
        }
    }
    s.next,s.point,s.radial=start+SIDES,p,u
}

curve :: proc(s:^Sweep,a,b,end:rt.Vec,steps:int) {
    start:=s.point
    for j in 1..=steps {
        t:=f32(j)/f32(steps)
        u:=1-t
        p:=start*(u*u*u)+a*(3*u*u*t)+b*(3*t*t*u)+end*(t*t*t)
        d:=(a-start)*(u*u)+(b-a)*(2*u*t)+(end-b)*(t*t)
        section(s,p,d)
    }
}

route :: proc(i:int,rear:rt.Vec,colour:u32) {
    s:=&loom.cables[i].guide
    s^={next=loom.nv,colour=jacket(colour)}
    x,y,z:=rt.Vec{1,0,0},rt.Vec{0,1,0},rt.Vec{0,0,1}
    // Bundle the runs beside the screen. Each turn eases into both straights.
    fi:=f32(i)
    top:=loom.centre+rt.Vec{3.24+fi*0.046,2.49+fi*0.062,0.316}
    guide:=guide_position(loom.centre,i)
    switch cords[i].pin {
    case .Capture:
        section(s,rear,y,true)
        elbow:=rt.Vec{rear.x,top.y,top.z}
        curve(s,rear+y*min(f32(0.25),(elbow.y-rear.y)*0.56),elbow,elbow+x*0.27,16)
        section(s,top-x*0.26,x)
        curve(s,top-x*0.117,top-y*0.117,top-y*0.26,12)
    case .Projection:
        bend:=rear+rt.Vec{-0.09,2.95,0}
        lift:=rt.normal(bend-rear)
        section(s,rear,lift,true)
        section(s,bend-lift*0.42,lift)
        span:=top-bend
        enter,leave:=bend+span*0.08,top-span*0.06
        incoming,outgoing:=span-y*1.1,span+y*1.1
        curve(s,bend+lift*0.12,enter-incoming*0.04,enter,16)
        curve(s,enter+incoming*0.28,leave-outgoing*0.28,leave,24)
        curve(s,leave+outgoing*0.035,top-y*0.10,top-y*0.32,12)
    case .Display:
        section(s,rear,z,true)
        curve(s,rear+z*0.47,guide-z*0.54,guide,20)
    }
    if cords[i].pin!=.Display {
        down:=rt.Vec{top.x,guide.y,top.z}
        section(s,down+y*0.34,-y)
        curve(s,down+y*0.152,down+z*0.152,down+z*0.34,14)
        section(s,guide,z)
    }
}

loom_bounds :: proc() -> rt.Draw_Bounds {
    lo,hi:=loom.vertices[0].p,loom.vertices[0].p
    for &v in loom.vertices[:loom.nv] {
        for x,k in v.p {lo[k]=min(lo[k],x);hi[k]=max(hi[k],x)}
    }
    return {(lo+hi)*0.5,(hi-lo)*0.5}
}

flex :: proc(r:draw.Ring,i:int) -> bool {
    cord:=&loom.cables[i]
    rope:=&leads.ropes[i]
    if loom.installed && cord.last==rope.p {return true}
    if !loom.installed {
        if !rt.grow_index(&loom.vertices,loom.nv+SIDES) {return false}
        copy(loom.vertices[loom.nv:],cord.seam[:])
        cord.guide.next=loom.nv+SIDES
    }
    s:=cord.guide
    // Interpolate the simulated centreline without feeding tessellation
    // back into contact resolution. Match the guide and plug tangents.
    tangent:=rope.feed
    for j in 0..<physics.LINKS {
        p:=rope.p[j+1]
        next:=rt.normal(rope.p[j+2]-rope.p[j]) if j+1<physics.LINKS else -rope.exit
        arm:=rt.length(p-s.point)/3
        curve(&s,s.point+tangent*arm,p-next*arm,p,4)
        tangent=next
    }
    if overflow {return false}
    if loom.installed {
        at:=cord.guide.next
        data:=mem.slice_to_bytes(loom.vertices[at:s.next])
        if draw.mesh_vertices(r,jackets.mesh,loom.nv,loom.ni,at,data)!=.None {return false}
    } else {
        loom.nv=s.next
    }
    loom.revision+=1
    cord.last=rope.p
    return true
}
