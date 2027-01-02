package world_game

import rt "engine:runtime"
import motor "computer:controller"
import "computer:canvas"
import "computer:draw"
import "computer:pins"
import bind "computer:controls"
import "core:math"

drive_code :: #load("drive.lua",string)
LANES :: 20
GRID :: 50
FLEET :: LANES*GRID
AXLE :: f32(0.804)
STRAIGHT :: f32(3.64)
CURVE :: f32(math.PI)
Car :: struct {
    radius, lap, distance: f32,
    pos, dir: rt.Vec,
    q: [4]f32,
    color: u32,
}
cars:[FLEET]Car
motors:[FLEET]motor.Drive
heaps:[FLEET]motor.Storage
race_live:bool
selected: int = -1
selection,field_revision:u32
palette := [?]u32{0xff3734fb,0xff2840ee,0xff47ceff,0xfff7f6f0,0xffff9435,0xffe98441,0xff959dfb,0xffedede9,0xff3130ed,0xff67d6f5,0xffa0db1c,0xff61523c}
lane_radius :: proc(i:int)->f32 {return 0.48+0.077*f32(i)}
lap_length :: proc(r:f32)->f32 {return 2*(STRAIGHT+r*CURVE)}

// Arc length is in metres on both straights and both half circles.
locate :: proc(r,distance:f32)->(at,dir:rt.Vec,q:[4]f32) {
    d:=distance
    h:=STRAIGHT/2
    side:=f32(1)
    if d>=STRAIGHT+r*CURVE {d-=STRAIGHT+r*CURVE;side= -1}
    if d<STRAIGHT {
        at={side*(d-h),AXLE,side*r}
        dir={side,0,0}
        q={0,0,0,1} if side>0 else [4]f32{0,1,0,0}
        return
    }
    angle:=(d-STRAIGHT)/r
    s,c:=math.sin(angle),math.cos(angle)
    at={side*(h+r*s),AXLE,side*r*c}
    dir={side*c,0,-side*s}
    half:=0.5*(angle+(CURVE if side<0 else 0))
    q={0,math.sin(half),0,math.cos(half)}
    return
}

race_init :: proc()->bool {
    for &car,i in cars {
        lane:=i/GRID
        r:=lane_radius(lane)
        length:=lap_length(r)
        car.radius,car.lap=r,length
        car.distance=length*(f32(i%GRID)+f32(lane*23%37)/37)/GRID
        car.color=palette[(i*31+i/3+lane*7)%len(palette)]
        if !motor.open(&motors[i],&heaps[i],u32(i+1),460+i32((lane*97)%480),drive_code) {return false}
    }
    race_live=true
    return true
}

drive_field :: proc(board:u32)->canvas.Change {
    node:=u32le(pins.node_id(0,1))
    return {u32le(board),canvas.FIELD,node,u32le(bind.key("drive",bind.INTEGER)),u32le(rt.contract(u32le(board),node,nil).app),0}
}

pick_car :: proc(eye,ray:rt.Vec)->int {
    if !race_live || ray.y>= -0.01 {return -1}
    depth:=(AXLE-eye.y)/ray.y
    if depth<=0 || depth>3.7 {return -1}
    point:=eye+ray*depth
    best:=f32(0.14*0.14)
    index:= -1
    for &c,i in cars {
        diff:=point-c.pos
        error:=rt.dot(diff,diff)
        if error<best {best,index=error,i}
    }
    return index
}

race_inspect :: proc(eye,ray:rt.Vec,board:u32)->bool {
    i:=pick_car(eye,ray)
    if i<0 {return false}
    d:=&motors[i]
    stamp:=((selection>>22)+1)&1023
    c:=drive_field(board)
    c.y=u32le(stamp<<22 | u32(d.limit)<<12 | d.id<<2 | u32(d.mode))
    data:=transmute([size_of(c)]byte)c
    if !canvas.valid(c) || !rt.install_fields(rt.work_seat,data[:]) {return false}
    selected,selection=i,u32(c.y)
    return true
}

race_step :: proc() {
    if !race_live {
        if !race_init() {return}
    }
    w:=&rt.workspace
    if selected>=0 && field_revision!=w.revision {
        field_revision=w.revision
        key:=drive_field(w.visible)
        for e in w.fields[:w.count] {
            if !canvas.same_field(e.change,key) || e.change.x!=key.x {continue}
            v:=u32(e.change.y)
            if v>>2!=selection>>2 || v==selection {continue}
            d:=&motors[selected]
            if motor.write(d,motor.handle(d),motor.Mode(v&3),d.red) {selection=v}
        }
    }
    // Decide against a frozen sample of all gaps. A parked car holds
    // following traffic in its own lane until the driver releases it.
    for &d,i in motors {
        car:=&cars[i]
        next:=i+1 if i%GRID!=GRID-1 else i+1-GRID
        gap:=cars[next].distance-car.distance
        if gap<0 {gap+=car.lap}
        red:=gap<(0.187 if d.red else 0.159)
        if red!=d.red {motor.write(&d,motor.handle(&d),d.mode,red)}
        motor.wake(&d)
    }
    for &car,i in cars {
        car.distance+=f32(motors[i].speed)*0.001*rt.DT
        if car.distance>=car.lap {car.distance-=car.lap}
        car.pos,car.dir,car.q=locate(car.radius,car.distance)
    }
}

part :: proc(c:^Car,x,y,z:f32,size:rt.Vec,col:u32) {
    instance(&boxes,c.pos+c.dir*x+rt.Vec{-c.dir.z*z,y,c.dir.x*z},size,col,c.q)
}

// Author the six parts once. Alpha zero marks faces painted with the
// car's own colour. The reference draw also consumes this definition.
Car_Part :: struct { centre, size:rt.Vec, paint:u32 }
body := [?]Car_Part{
    {{0,-0.016,0},{0.108,0.022,0.058},0xff121214},
    {{0,0,0},{0.132,0.026,0.053},0},
    {{-0.009,0.019,0},{0.061,0.021,0.044},0xff281c16},
    {{-0.014,0.031,0},{0.036,0.006,0.042},0},
    {{0.066,0.001,0},{0.004,0.011,0.043},0xffb8ffff},
    {{-0.066,0.001,0},{0.004,0.011,0.044},0xff0c10ff},
}
roots:[FLEET]draw.Instance

race_meshes :: proc(r:draw.Ring, cube:[]draw.Vertex, tris:[]u32)->bool {
    verts:[24*len(body)]draw.Vertex
    indices:[36*len(body)]u32
    for piece,j in body {
        for v,i in cube {
            point:=v
            point.p=v.p*piece.size+piece.centre
            point.color=piece.paint
            verts[24*j+i]=point
        }
        for k,i in tris {indices[36*j+i]=u32(24*j)+k}
    }
    return draw.mesh(r,rt.game_mesh(.Prototype),verts[:],indices[:])==.None

}

race_draw :: proc(ring:draw.Ring)->bool {
    if !race_live {return true}
    asphalt :: 0xff342f2b
    snow :: 0xffebf0f3
    scarlet :: 0xff2127ed
    amber :: 0xff32c9ff
    box({0,0.753,0},{7.88,0.044,4.29},asphalt)
    box({0,0.709,2.145},{7.85,0.032,0.02},scarlet)
    box({0,0.778,0},{3.82,0.005,0.78},0xff2d502e)
    for lane in 0..=LANES {
        r:=lane_radius(lane)-0.0385
        edge:=lane==0 || lane==LANES
        n:=104 if edge else 38
        step:=lap_length(r)/f32(n)
        for j in 0..<n {
            p,_,q:=locate(r,step*(f32(j)+0.5))
            p.y=0.779
            if edge {
                instance(&boxes,p,{step+0.002,0.015,0.027},scarlet if j%2==0 else snow,q)
            } else {
                instance(&boxes,p,{step*0.28,0.003,0.004},0xff898782,q)
            }
        }
    }
    for i in 0..<34 {
        for j in 0..<3 {
            box({1.15+0.045*f32(j),0.777,0.458+0.045*f32(i)},{0.045,0.002,0.045},snow if (i+j)%2==0 else DARK)
        }
    }
    for i in 0..<5 {
        x:=f32(i-2)*0.78
        rod({x,0.78,0},{x,1.25,0},0.021,STEEL)
        box({x,1.27,0},{0.38,0.057,0.114},DARK)
        box({x,1.27,0.058},{0.342,0.031,0.008},snow)
        box({x,1.27,-0.058},{0.342,0.031,0.008},snow)
    }
    for z in ([2]f32{0.406,2.035}) {box({1.196,0.946,z},{0.043,0.345,0.043},DARK)}
    box({1.196,1.119,1.22},{0.104,0.128,1.69},DARK)
    for i in 0..<10 {
        box({1.14,1.12,0.54+f32(i)*0.15},{0.024,0.065,0.088},0xff65fc3d)
        box({1.25,1.12,0.54+f32(i)*0.15},{0.024,0.065,0.088},0xff65fc3d)
    }
    for &c,i in cars {
        roots[i]={pos=c.pos,rot=c.q,scale={1,1,1},tint=c.color}
        if selected==i {
            part(&c,0,0.12,0,{0.01,0.09,0.01},amber)
            part(&c,0,0.165,0,{0.086,0.024,0.04},amber)
        }
    }
    extent:=lane_radius(LANES-1)+0.085
    return rt.group_roots(ring,rt.game_mesh(.Prototype),roots[:],0.085,
        {centre={0,AXLE,0},half={STRAIGHT/2+extent,0.04,extent}})
}
