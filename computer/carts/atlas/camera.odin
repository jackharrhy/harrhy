package atlas

import "core:math"

Point :: [2]f64
View :: [5]f64
Camera :: struct {
    pos, anchor, velocity, offset: Point,
    zoom, goal: f64,
    drag: enum {None, Press, Pan, Corner},
    start, last: Point,
    idle: f64,
}

pixels :: proc(z:f64)->f64 {return 256*math.pow(f64(2),z)}
project :: proc(lat,lon:f64)->Point {
    return {(lon+180)/360,(1-math.asinh(math.tan(lat*math.PI/180))/math.PI)/2}
}
latitude :: proc(v:f64)->f64 {return math.atan(math.sinh(math.PI*(1-2*v)))*180/math.PI}
longitude :: proc(u:f64)->f64 {return (u-math.floor(u))*360-180}
metres :: proc(c:Camera)->f64 {return 40075016.686*math.cos(latitude(c.pos.y)*math.PI/180)/pixels(c.zoom)}

zoom_by :: proc(c:^Camera, delta:f64, anchor:Point) {
    c.velocity,c.offset={},{}
    c.anchor=anchor
    c.goal=clamp(c.goal+delta,2,19)
}
press :: proc(c:^Camera,p:Point,span:f64) {
    c.velocity,c.offset={},{}
    c.goal=c.zoom
    c.start,c.last=p,p
    c.drag=.Press
    if abs(abs(p.x)-span/2)<15 && abs(abs(p.y)-span/2)<15 {c.drag=.Corner}
}
move :: proc(c:^Camera,p:Point,release:bool,size:^f64) {
    if c.drag==.None {return}
    dist:=p-c.start
    if c.drag==.Press && dist.x*dist.x+dist.y*dist.y>16 {c.drag=.Pan}
    switch c.drag {
    case .Pan:
        d:=c.last-p
        if d.x!=0 || d.y!=0 {
            c.pos+=d/pixels(c.zoom)
            speed:=d/clamp(c.idle,1.0/120,0.08)
            c.velocity=c.velocity*0.55+0.45*Point{clamp(speed.x,-1800,1800),clamp(speed.y,-1800,1800)}
            c.last,c.idle=p,0
        }
    case .Corner:
        size^=max(16,4*math.round(max(abs(p.x),abs(p.y))*metres(c^)/2))
    case .Press:
        if release {c.offset=p}
    case .None:
    }
    if release {c.drag=.None}
}
advance :: proc(c:^Camera,dt:f64)->bool {
    old_z,old_p:=c.zoom,c.pos
    c.idle+=dt
    if c.drag!=.None {
        if c.idle>0.065 {c.velocity={}}
    }else{
        if c.zoom!=c.goal {
            c.zoom+=(c.goal-c.zoom)*(1-math.exp(-18*dt))
            if abs(c.goal-c.zoom)<0.0005 {c.zoom=c.goal}
            c.pos+=c.anchor*(1/pixels(old_z)-1/pixels(c.zoom))
        }
        coast,ease:=math.exp(-10*dt),math.exp(-18*dt)
        c.pos+=(c.velocity*((1-coast)/10)+c.offset*(1-ease))/pixels(c.zoom)
        c.velocity*=coast
        c.offset*=ease
        for i in 0..<2 {
            if abs(c.velocity[i])<2 {c.velocity[i]=0}
            if abs(c.offset[i])<0.05 {c.offset[i]=0}
        }
    }
    c.pos.y=clamp(c.pos.y,project(84,0).y,project(-80,0).y)
    return old_z!=c.zoom || old_p!=c.pos
}

// Fetch a margin beyond the viewport. Move retained vector paths every
// frame, refreshing data only near its boundary or across a detail level.
coverage :: proc(c:Camera,w,h:f64)->View {
    z:=math.floor(c.zoom)
    ratio:=math.pow(f64(2),z-c.zoom)
    return {c.pos.x,c.pos.y,z,math.ceil(w*ratio)+320,math.ceil(h*ratio)+320}
}
covers :: proc(v:View,c:Camera,w,h:f64)->bool {
    if v[3]==0 || c.zoom<v[2]-0.2 || c.zoom>=v[2]+1.1 {return false}
    scale:=pixels(v[2])
    r:=scale/pixels(c.zoom)
    return abs(v[0]-c.pos.x)*scale+w*r/2+64<=v[3]/2 &&
           abs(v[1]-c.pos.y)*scale+h*r/2+64<=v[4]/2
}
