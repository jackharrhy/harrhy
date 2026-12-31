package world_game

import rt "engine:runtime"
import cfg "direct:cart/config"
import "computer:draw"
import "computer:pins"
import "motion"

Profile :: enum { Ball, Tube }
round_mesh :: proc(r:draw.Ring,mesh:u32,shape:Profile,flat:=false) -> bool {
    N :: 16
    vertices:[13*N]draw.Vertex
    indices:[12*N*6]u32
    steps:=12 if shape==.Ball else 3
    for i in 0..=steps {
        t:=f32(i)/f32(steps)
        y,radius,ny,nr:=f32(0),f32(0),f32(0),f32(1)
        switch shape {
        case .Ball:
            ny,nr=rt.sine((t-0.5)*rt.PI),rt.sine(t*rt.PI)
            y,radius=ny*0.5,nr*0.5
        case .Tube:
            y=t-0.5
            radius=0.5
            if i==0 || i==steps {
                y= -0.5 if i==0 else 0.5
                radius,ny,nr=0,y*2,0
            } else {y= -0.5 if i==1 else 0.5}
        }
        for j in 0..<N {
            theta:=f32(j)*(2*rt.PI/N)
            x,z:=rt.sine(theta+rt.HALF_PI),rt.sine(theta)
            p:=rt.Vec{x*radius,y,z*radius}
            n:=rt.normal({x*nr,ny,z*nr})
            if shape==.Tube {p={p.x,-p.z,p.y};n={n.x,-n.z,n.y}}
            shade:=u32(185+rt.dot(n,rt.Vec{-29,47,23}))
            if flat {shade=255}
            k:=i*N+j
            vertices[k]={p=p,normal=n,color=0xff000000 | (shade*0x010101)}
            if i<steps {
                a,b:=u32(k),u32(i*N+(j+1)%N)
                tri:=[6]u32{a,a+N,b,b,a+N,b+N}
                for v,index in tri {indices[k*6+index]=v}
            }
        }
    }
    return draw.mesh(r,mesh,vertices[:(steps+1)*N],indices[:steps*N*6])==.None
}

ball :: proc(p,size:rt.Vec,col:u32) {
    instance(&balls,p,size,col,{0,0,0,1})
}

INK :: 0xff000000
CHALK :: 0xffeff7fa
PEN :: 0.055
BORDER :: 0.025
HEAD_SIZE :: 0.295

dot :: proc(p:rt.Vec,size:=f32(PEN)) {
    instance(&joints,p,{size,size,size},INK,{0,0,0,1})
    d:=size+BORDER
    instance(&rims,p,{d,d,d},CHALK,{0,0,0,1})
}

stroke :: proc(a,b:rt.Vec) {
    d:=b-a
    l:=rt.length(d)
    if l<0.0001 {return}
    q:=along(d)
    instance(&strokes,(a+b)*0.5,{PEN,PEN,l},INK,q)
    instance(&edges,(a+b)*0.5,{PEN+BORDER,PEN+BORDER,l},CHALK,q)
}

plug_pose :: proc(id:u32) -> (rt.Vec,rt.Vec) {
    eye,ray,yaw:=rt.party_pose(id)
    if id==rt.work_seat {eye,ray,yaw=rt.player_eye(),rt.player_gaze(),rt.session.heading}
    f:=rt.facing(yaw)
    right:=rt.Vec{-f.z,0,f.x}
    return eye+ray*0.69+right*0.13-rt.Vec{0,0.104,0},rt.normal(right*0.5-ray)
}

Visitor :: struct {
    clip:motion.Motion,
    feet:motion.Feet,
    pose:motion.Pose,
    source_toes:[2]rt.Vec,
}

probe :: proc(scene:^rt.Scene,base,point:rt.Vec,support_y:=f32(0)) -> motion.Surface {
    start:=base+rt.Vec{point.x,support_y+cfg.MOVE_STEP+0.001,point.z}
    hit:rt.Hit
    if rt.trace(scene,start,{0,-2*cfg.MOVE_STEP-0.002,0},&hit) && hit.normal.y>=cfg.MOVE_FLOOR_NORMAL {
        return {hit.p.y-base.y,hit.normal}
    }
    return {}
}

// Sweep the moving toe ahead by 70 ms. Start clearing a riser before
// the vertical sample crosses it. A wall without a walkable top is a miss.
riser :: proc(scene:^rt.Scene,base,toe,travel:rt.Vec,radius:f32,s:^motion.Surface) {
    if s.normal.y<=0 {return}
    ahead:=rt.Vec{travel.x,0,travel.z}*(0.07/rt.DT)
    distance:=rt.length(ahead)
    if distance<radius {return}
    ahead*=min(distance,cfg.MOVE_RADIUS)/distance
    hit:rt.Hit
    if !rt.trace(scene,base+rt.Vec{toe.x,s.height+radius,toe.z},ahead,&hit) ||
       hit.normal.y>=cfg.MOVE_FLOOR_NORMAL {return}
    top:=probe(scene,base,toe+ahead)
    if top.normal.y<=0 || top.height<=s.height || top.height-s.height>cfg.MOVE_STEP {return}
    t:=clamp(1-hit.t+radius/rt.length(ahead),0,1)
    s.height+=(top.height-s.height)*t*t*(3-2*t)
}

// At touchdown place the whole sole on one tread. A toe just past the
// nosing cannot reach the lower step while the ankle rests on the upper.
fit_tread :: proc(scene:^rt.Scene,base,toe,ankle:rt.Vec,radius:f32,s:motion.Support) -> rt.Vec {
    if s.toe.normal.y<0.99 || s.ankle.normal.y<0.99 || s.ankle.height-s.toe.height<radius {return {}}
    lower,upper:=toe,ankle
    lower.y=s.toe.height+radius*0.5
    upper.y=lower.y
    d:=upper-lower
    hit:rt.Hit
    if !rt.trace(scene,base+lower,d,&hit) || abs(hit.normal.y)>0.1 {return {}}
    axis:=rt.normal(d)
    if hit.t<0.5 {return d*hit.t+axis*radius}
    return d*(hit.t-1)-axis*radius
}

animate :: proc(scene:^rt.Scene,body:rt.Body,yaw:f32,id:u32) {
    actor:=&players[id-1]
    m:=&actor.clip
    delta:=body.p-m.base
    if rt.length(delta)>1 {actor.feet={}}
    // A capsule briefly leaves the ground between descending treads. Keep
    // the gait only within step reach, never during a jump or a long fall.
    grounded:=bool(body.ground)
    support_y:=f32(0)
    if !grounded && m.grounded && body.v.y<=0 {
        under:=probe(scene,body.p,{})
        grounded=under.normal.y>0 && under.height<=0
        if grounded {support_y=under.height}
    }
    direction:=rt.Vec{delta.x,0,delta.z}
    stairs:=f32(0)
    if grounded && rt.length(direction)>0.00001 {
        span:=rt.normal(direction)*cfg.MOVE_RADIUS
        a,b:=probe(scene,body.p,-span,support_y),probe(scene,body.p,span,support_y)
        if a.normal.y>0.99 && b.normal.y>0.99 && abs(b.height-a.height)>0.045 {
            stairs=1 if b.height>a.height else -1
        }
    }
    motion.advance(m,body.p,grounded,bool(body.duck),rt.DT,stairs)
    f:=rt.facing(yaw)
    grip:=pins.holding(cords[:],id)
    if m.move>0.1 && grip<0 {f=m.forward}
    right:=rt.Vec{-f.z,0,f.x}
    actor.pose=motion.pose(m^)
    radius:=f32((PEN+BORDER)*0.5)
    for &v in actor.pose {
        v=right*v.x+rt.Vec{0,v.y+radius-0.015,0}+f*v.z
    }
    if !m.grounded || m.air>0 {actor.feet={};return}
    ground:[2]motion.Support
    shifts:[2]rt.Vec
    for leg,i in motion.legs {
        toe:=actor.pose[leg.toe]
        lock:=&actor.feet.plants[i]
        was_locked:=lock.active
        shifts[i]=motion.plant(lock,m^,i,toe,radius,rt.DT)
        ankle:=actor.pose[leg.ankle]
        ground[i]={probe(scene,body.p,ankle+shifts[i],support_y),
                   probe(scene,body.p,toe+shifts[i],support_y)}
        if lock.active && !was_locked {
            fit:=fit_tread(scene,body.p,toe+shifts[i],ankle+shifts[i],radius,ground[i])
            if rt.length(fit)>0 {
                lock.anchor+=fit
                lock.correction+=fit
                shifts[i]+=fit
                ground[i]={probe(scene,body.p,ankle+shifts[i],support_y),
                           probe(scene,body.p,toe+shifts[i],support_y)}
            }
        }
        if ground[i].toe.normal.y==0 {lock^={};shifts[i]={}}
        if actor.feet.tracking && m.move>0 && !lock.active {
            riser(scene,body.p,toe+shifts[i],delta+toe-actor.source_toes[i],radius,&ground[i].toe)
        }
        actor.source_toes[i]=toe
    }
    motion.conform(&actor.feet,&actor.pose,ground,f,body.p.y,radius,rt.DT,shifts)
}

visitor :: proc(body:rt.Body,id:u32) {
    if !players[id-1].clip.ready {return}
    grip:=pins.holding(cords[:],id)
    p:=players[id-1].pose
    for &v in p {v+=body.p}
    dot(p[.Head],HEAD_SIZE)
    dot(p[.Chest])
    dot(p[.Hip])
    stroke(p[.Chest],p[.Head])
    stroke(p[.Hip],p[.Chest])
    if grip>=0 && leads.active {
        tip,axis:=fitting(grip)
        p[.Elbow_R],p[.Wrist_R]=motion.reach(p[.Chest],p[.Elbow_R],p[.Wrist_R],
                                     tip+axis*0.10,p[.Elbow_R]-p[.Chest])
    }
    for side in ([2][5]motion.Joint{{.Elbow_L,.Wrist_L,.Knee_L,.Ankle_L,.Toe_L},
                             {.Elbow_R,.Wrist_R,.Knee_R,.Ankle_R,.Toe_R}}) {
        for j in side {dot(p[j])}
        stroke(p[.Chest],p[side[0]])
        stroke(p[side[0]],p[side[1]])
        stroke(p[.Hip],p[side[2]])
        stroke(p[side[2]],p[side[3]])
        stroke(p[side[3]],p[side[4]])
    }
}
