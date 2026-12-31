package simulation

import cfg "direct:cart/config"

import "engine:mapedit"
import "core:math/linalg"

studio_forward :: proc() -> Vec {
    flat := sine(studio.tilt+HALF_PI)
    return {-sine(studio.yaw)*flat, sine(studio.tilt), -sine(studio.yaw+HALF_PI)*flat}
}

studio_right :: proc() -> Vec {
    return {sine(studio.yaw+HALF_PI), 0, -sine(studio.yaw)}
}

mouse_ray :: proc(v: ^Editor_State) -> Vec {
    d, right := studio_forward(), studio_right()
    if v.focal <= 0 { return d }
    dx := (studio.x-v.width*0.5)/v.focal
    dy := (v.height*0.5-studio.y)/v.focal
    return normal(d + right*dx + linalg.cross(right,d)*dy)
}

snapped :: proc(p: Vec) -> (result: Vec) {
    for x, i in p {
        t := clamp(x/studio.grid, -10000000, 10000000)
        result[i] = f32(i32(t+(t < 0 ? -0.5 : 0.5)))*studio.grid
    }
    return
}

on_plane :: proc(v: ^Editor_State) -> Vec {
    ray := mouse_ray(v)
    t := ray.y != 0 ? (studio.plane-studio.eye.y)/ray.y : -1
    p := snapped(studio.eye+ray*(t > 0 ? t : 5))
    p.y = studio.plane
    return p
}

Pick :: struct {
    id: u32,
    at, surface: Vec,
    side: string,
}

pick_item :: proc(v: ^Editor_State, surfaces: bool) -> (pick: Pick) {
    ray := mouse_ray(v)
    nearest := f32(1800)
    n, rotation: Vec
    for &obj in doc.index.brushes {
        if surfaces && (obj.kind=="light" || obj.kind=="spawn" || obj.subtract) { continue }
        if !obj.box { continue }
        lo,hi:=obj.lo,obj.hi
        center := lo+(hi-lo)*0.5
        rot := obj.rot
        origin := center + rotate_brush(studio.eye-center, rot, true)
        direction := rotate_brush(ray, rot, true)
        t := trace_bounds(lo-origin, hi-origin, direction, nearest)
        if t<nearest && obj.kind=="convex" {
            hit,plane,valid:=prism_hit(obj.points,origin,direction,nearest)
            if valid {
                if hit>0.015 && hit<nearest {
                    nearest,rotation,n,pick.id=hit,rot,plane,obj.id
                }
                continue
            }
        }
        if !(t > 0.015 && t < nearest) { continue }
        nearest, rotation = t, rot
        pick.id = obj.id
        p := origin+direction*t
        switch {
        case abs(p.x-lo.x) < 0.002: n = {-1,0,0}
        case abs(p.x-hi.x) < 0.002: n = {1,0,0}
        case abs(p.y-lo.y) < 0.002: n = {0,-1,0}
        case abs(p.y-hi.y) < 0.002: n = {0,1,0}
        case: n = {0,0,direction.z > 0 ? -1 : 1}
        }
    }
    dominant:=n
    if abs(n.z)>abs(n.x) {dominant.x=0}
    switch {
    case dominant.x < 0: pick.side = "-x"
    case dominant.x > 0: pick.side = "+x"
    case n.y < 0: pick.side = "-y"
    case n.y > 0: pick.side = "+y"
    case n.z < 0: pick.side = "-z"
    case: pick.side = "+z"
    }
    pick.surface = studio.eye+ray*(pick.id != 0 ? nearest : 5)
    pick.at = snapped(pick.surface + rotate_brush(n, rotation, false)*studio.size*0.5)
    return
}

selected_points :: proc() -> []Vec {
    b := mapedit.find(doc.index,doc.selected)
    return b.points if b!=nil else nil
}

point_pick :: proc(v: ^Editor_State) -> int {
    ray := mouse_ray(v)
    best,distance:=0,f32(1)
    for p,index in selected_points() {
        delta:=p-studio.eye
        t := dot(delta, ray)
        if t <= 0.01 { continue }
        d := length(delta-ray*t)/t
        if d < distance { best, distance = index+1, d }
    }
    return best
}

// Keep a stroke on its first terrain, including when a row strip ends.
terrain_point :: proc(v: ^Editor_State) -> (best: ^Height_Field, point: Vec) {
    ray := mouse_ray(v)
    end := f32(1800)
    scene := live_scene()
    for &g in scene.land[:scene.fields] {
        if g.id == 0 || (studio.count != 0 && doc.selected != g.id) { continue }
        hit: Hit
        field := Scene{land=cast([^]Height_Field)&g, fields=1}
        if trace(&field, studio.eye, ray*end, &hit) {
            end *= hit.t
            best, point = &g, hit.p
        }
    }
    return
}

paint_target :: proc(pick: Pick) -> (local, world: Vec, ok: bool) {
    obj:=mapedit.find(doc.index,pick.id)
    if obj==nil || !obj.box { return {},studio.eye,false }
    lo,hi:=obj.lo,obj.hi
    size := hi-lo
    if min(size.x, size.y, size.z) <= 0 { return {}, studio.eye, false }
    scene := live_scene()
    rot := obj.rot
    surface := pick.surface
    paint_anchor(&local, &scene, &surface, &lo, &hi, &rot, obj.kind == "box")
    delta := (local-Vec{0.5,0.5,0.5})*size
    return local, lo+size*0.5+rotate_brush(delta, rot, false), true
}

placing_start :: proc() -> bool {
    return studio.shape == "spawn_player" || studio.shape == "spawn_bot"
}

// Aim at collision, so carved surfaces and terrain work like ordinary floors.
start_under_cursor :: proc(v: ^Editor_State) -> (Vec, bool) {
    scene := live_scene()
    ray := mouse_ray(v)
    hit: Hit
    if !trace(&scene,studio.eye,ray*1800,&hit) { return studio.eye+ray*5,false }
    if hit.normal.y < cfg.MOVE_FLOOR_NORMAL { return hit.p,false }
    p := snapped(hit.p)
    up := Vec{0,cfg.MOVE_STEP,0}
    if !trace(&scene,{p.x,hit.p.y+cfg.MOVE_STEP,p.z},-2*up,&hit) || hit.normal.y < cfg.MOVE_FLOOR_NORMAL {
        return p,false
    }
    body := Body{p=hit.p}
    move(&body,0,0,&scene,0)
    return body.p,length(body.p-hit.p) <= cfg.MOVE_STEP
}

studio_frame :: proc(ticks: u32) {
    v := editor()
    if !v.editing || drawer.open || busy() || inspector.open { return }
    if studio.look {
        t := f32(ticks)*0.025
        keys := v.keys
        studio.eye += studio_right()*(t*(f32(keys[7])-f32(keys[4])))
        studio.eye += studio_forward()*(t*(f32(keys[26])-f32(keys[22])))
        studio.eye.y += t*(f32(keys[44])-f32(keys[6]))
        studio.refresh = true
    }
    switch studio.tool {
    case "draw", "clip": studio.ghost = on_plane(&v)
    case "color":
        if studio.scope == 2 && studio.refresh {
            _, studio.ghost, _ = paint_target(pick_item(&v, false))
        }
    case "place":
        if studio.refresh {
            if placing_start() {
                p, ok := start_under_cursor(&v)
                studio.ghost, studio.blocked = p,!ok
            } else { studio.ghost = pick_item(&v, true).at }
        }
    }
}

// An oblique wall's bounds can contain the camera several metres outside
// the actual wall. Clip against paired perimeter planes for convex extrusions.
// Unstructured vertex clouds retain the editor's existing bounds fallback.
prism_hit :: proc(points:[]Vec, eye,ray:Vec, limit:f32) -> (distance:f32, axis:Vec, recognized:bool) {
    if len(points)<6 || len(points)%2!=0 {return}
    half:=len(points)/2
    base,top:=points[0],points[half]
    near,far:=f32(0),limit
    outward:Vec
    for i in 0..<half {
        a,u:=points[i],points[i+half]
        if a.x!=u.x || a.z!=u.z || a.y!=base.y || u.y!=top.y || u.y<=a.y {return}
        b:=points[(i+1)%half]
        after:=points[(i+2)%half]
        edge:=b-a
        // The bottom ring winds around +Y. Check orientation before
        // trusting user-edited points as a convex extrusion.
        n:=normal(Vec{-edge.z,0,edge.x})
        if dot(n,after-a)>0.0001 {return}
        prism_plane(eye,ray,a,n,&near,&far,&outward)
    }
    prism_plane(eye,ray,base,{0,-1,0},&near,&far,&outward)
    prism_plane(eye,ray,top,{0,1,0},&near,&far,&outward)
    return near if near<=far else limit,outward,true
}

prism_plane :: proc(eye,ray,p,n:Vec, near,far:^f32, axis:^Vec) {
    origin,direction:=dot(n,p-eye),dot(n,ray)
    if abs(direction)<0.000001 {
        if origin<0 {far^= -1}
    } else if direction<0 {
        if t:=origin/direction; t>near^ {near^,axis^=t,n}
    } else {
        far^=min(far^,origin/direction)
    }
}
