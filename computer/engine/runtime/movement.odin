// One command advances local movement and replay by the same 100 Hz tick.
// World geometry is borrowed. A query walks resident triangles first and
// lazily expands only the overlapping terrain and sweep cells.
package simulation

import layout "engine:layout"

import cfg "direct:cart/config"

import "core:math"
import "core:math/linalg"

DT :: f32(0.01)
PI :: f32(3.14159265359)
HALF_PI :: PI * 0.5
Vec :: layout.Vec
Body :: layout.Body
Face :: struct {
    a, b, c, n, lo, hi: Vec,
    inactive: b32,
}
Move_Cmd :: struct {
    yaw, pitch, forward, right, flight_speed: f32,
    jump, duck, fly: b32,
}
Hit :: struct {
    p, normal: Vec,
    t: f32,
}

// Shared by the camera, bot steering, collision and the game. Keep each
// coefficient in f32 so a long replay uses the same angles on every target.
wrap :: proc(angle: f32) -> f32 {
    x := angle
    for x > PI { x -= 2*PI }
    for x < -PI { x += 2*PI }
    return x
}

sine :: proc(angle: f32) -> f32 {
    x := wrap(angle)
    if x > HALF_PI  { x = PI-x }
    if x < -HALF_PI { x = -PI-x }
    y := x*x
    return x * (1 - y * (0.166666667 - y * (0.008333333 -
                y * (0.000198413 - y * 0.000002756))))
}

facing :: proc(yaw: f32) -> Vec {
    return {-sine(yaw), 0, -sine(yaw + HALF_PI)}
}

dot :: linalg.dot
sqrt :: math.sqrt

length :: proc "contextless" (v: Vec) -> f32 { return sqrt(dot(v, v)) }
normal :: proc "contextless" (v: Vec) -> Vec { return v * (1 / max(0.000001, length(v))) }

nearest :: proc "contextless" (p, a, b: Vec) -> Vec {
    ab := b-a
    return p - (a + ab*clamp(dot(p-a, ab) / max(dot(ab, ab), 0.000001), 0, 1))
}

nearest_edge :: proc "contextless" (p: Vec, f: ^Face) -> Vec {
    a, b, c := nearest(p, f.a, f.b), nearest(p, f.b, f.c), nearest(p, f.c, f.a)
    if dot(b,b) < dot(a,a) { a = b }
    return dot(c,c) < dot(a,a) ? c : a
}

outside :: proc "contextless" (f: ^Face, p: Vec, tolerance := f32(0.00001)) -> bool {
    return dot(linalg.cross(f.b-f.a, p-f.a), f.n) < -tolerance ||
           dot(linalg.cross(f.c-f.b, p-f.b), f.n) < -tolerance ||
           dot(linalg.cross(f.a-f.c, p-f.c), f.n) < -tolerance
}

// The delta carries the range. A miss lands at its endpoint.
trace :: proc(scene: ^Scene, start, delta: Vec, hit: ^Hit, piece: ^^Part = nil, any_hit := false) -> bool {
    if piece != nil { piece^ = nil }
    end := start + delta
    lo, hi: Vec
    for i in 0..<3 {
        lo[i], hi[i] = min(start[i], end[i]), max(start[i], end[i])
    }
    hit^ = {end, normal(start-end), 1}
    found := false
    q := movement_query(scene, start, end, 0)
    q.ray_start, q.ray_delta = start, delta
    for batch in next_batch(&q) {
        for &f in batch {
            if f.inactive || lo.x > f.hi.x || lo.z > f.hi.z || hi.x < f.lo.x ||
               hi.z < f.lo.z || lo.y > f.hi.y || hi.y < f.lo.y { continue }
            denom := dot(delta, f.n)
            if denom >= -0.000001 { continue }
            t := dot(f.a-start, f.n) / denom
            if t < 0 || t > hit.t { continue }
            p := start + delta*t
            if outside(&f, p, 1e-8 if q.pieces.current != nil else 1e-5) { continue }
            hit^ = {p, f.n, t}
            if piece != nil { piece^ = q.pieces.current }
            if any_hit { return true }
            found = true
        }
    }
    return found
}

// Large triangles can lose the entire contact gap when the projections
// of two long edges cancel. Round once, after projecting onto the normal.
plane_gap :: proc(p: Vec, f: ^Face) -> f32 {
    gap: f64
    for i in 0..<3 { gap += (f64(p[i])-f64(f.a[i]))*f64(f.n[i]) }
    return f32(gap)
}

// Return the closing speed before restitution so impact sounds follow the
// normal velocity. Only the lower hemisphere gets a 5 cm support probe.
contact :: proc(body: ^Body, f: ^Face, y, radius, restitution: f32, support: bool) -> f32 {
    p := body.p
    p.y += y
    down: f32 = support && y == radius && f.n.y >= cfg.MOVE_FLOOR_NORMAL && body.v.y <= 2 ? 0.05 : 0
    if p.y + radius <= f.lo.y || p.y - radius - down >= f.hi.y { return 0 }
    axis := f.n
    dist := plane_gap(p,f)
    if dist < -0.0001 || dist >= radius + down*axis.y { return 0 }
    if outside(f, p) {
        if support && axis.y >= cfg.MOVE_FLOOR_NORMAL {
            // At a convex ridge the normal projection can miss both faces.
            // Support the foot vertically without kicking it along a seam.
            if y != radius { return 0 }
            dist /= axis.y
            if dist >= radius + down || outside(f, p-Vec{0,dist,0}) { return 0 }
            axis = {0,1,0}
        } else {
            edge := nearest_edge(p, f)
            dist = length(edge)
            if dist >= radius || dist < 0.00001 { return 0 }
            axis = normal(edge)
        }
    }
    if dist >= radius {
        if body.v.y == 0 { body.p.y -= (dist-radius)/axis.y }
        body.ground = true
        return 0
    }
    // Vertical landings and standing corrections on walkable ground must
    // not turn gravity into a downhill input. Moving bodies still slide.
    if support && y == radius && axis.y >= cfg.MOVE_FLOOR_NORMAL && body.v.x == 0 && body.v.z == 0 && body.v.y <= 0 {
        body.p.y += (radius-dist)/axis.y
        body.v.y = 0
        body.ground = true
        return 0
    }
    body.p += axis * (radius-dist)
    speed := dot(body.v, axis)
    if speed < 0 {
        response := restitution > 0 && speed < -1.1 ? 1+restitution : 1
        body.v += axis * (-speed*response)
    }
    if axis.y >= cfg.MOVE_FLOOR_NORMAL { body.ground = true }
    return max(0, -speed)
}

// Sweep the same rounded player hull used by contact recovery. The earliest
// hit on a triangle can be on its face, an edge cylinder, or an endpoint.
entry_time :: proc(offset, delta: Vec, limit: f32) -> f32 {
    a, b := dot(delta,delta), dot(offset,delta)
    // Match the face sweep tolerance. A tangential slide can round into
    // the same shared edge and exhaust all four planes without advancing.
    if b >= -cfg.MOVE_RADIUS*0.000001 || a < 1e-14 { return -1 }
    c := dot(offset,offset) - cfg.MOVE_RADIUS*cfg.MOVE_RADIUS
    disc := b*b-a*c
    if disc <= 0 || c < -0.00001 { return -1 }
    t := max(0,c)/(-b+sqrt(disc))
    return t if t < limit else -1
}

sweep_sphere :: proc(p,d: Vec, f: ^Face, hit: ^Hit) {
    dist, speed := plane_gap(p,f), dot(d,f.n)
    if dist < -0.00001 || dist+min(0,speed*hit.t) > cfg.MOVE_RADIUS { return }
    if speed < -0.000001 && dist >= cfg.MOVE_RADIUS-0.00001 {
        t := max(0,(cfg.MOVE_RADIUS-dist)/speed)
        if t <= hit.t && !outside(f,p+d*t) {
            hit.t, hit.normal = t,f.n
            return
        }
    }
    // A sphere tangent to a plane cannot strike its triangle edges.
    if dist >= cfg.MOVE_RADIUS-0.000001 && speed >= 0 { return }
    a := f.c
    for b in ([3]Vec{f.a,f.b,f.c}) {
        edge, offset := b-a,p-a
        if t := entry_time(offset,d,hit.t); t >= 0 {
            hit.t, hit.normal = t,normal(offset+d*t)
        }
        if n := dot(edge,edge); n > 1e-12 {
            u,v := dot(offset,edge)/n,dot(d,edge)/n
            t := entry_time(offset-edge*u,d-edge*v,hit.t)
            if t >= 0 && u+t*v > 0 && u+t*v < 1 {
                hit.t, hit.normal = t,normal(offset+d*t-edge*(u+t*v))
            }
        }
        a = b
    }
}

sweep_player :: proc(scene: ^Scene, p,d: Vec, height: f32) -> Hit {
    hit := Hit{t=1}
    lo,hi: Vec
    for i in 0..<3 { lo[i],hi[i] = min(p[i],p[i]+d[i]),max(p[i],p[i]+d[i]) }
    hi.y += height
    q := movement_query(scene,lo,hi,cfg.MOVE_RADIUS)
    q.pieces.settled_only = true
    lo.x -= cfg.MOVE_RADIUS; lo.z -= cfg.MOVE_RADIUS
    hi.x += cfg.MOVE_RADIUS; hi.z += cfg.MOVE_RADIUS
    for batch in next_batch(&q) {
        for &f in batch {
            if f.inactive || lo.x > f.hi.x || lo.y > f.hi.y || lo.z > f.hi.z ||
               hi.x < f.lo.x || hi.y < f.lo.y || hi.z < f.lo.z { continue }
            for y in ([3]f32{cfg.MOVE_RADIUS,height*0.5,height-cfg.MOVE_RADIUS}) {
                sweep_sphere(p+Vec{0,y,0},d,&f,&hit)
            }
        }
    }
    return hit
}

// One plane permits sliding, two permit travel along their crease.
// A third independent blocking plane leaves no remaining direction.
slide_player :: proc(body: ^Body, scene: ^Scene, height, dt: f32) {
    remaining := dt
    planes: [4]Vec
    count := 0
    for _ in 0..<len(planes) {
        d := body.v*remaining
        if dot(d,d) < 1e-14 { return }
        hit := sweep_player(scene,body.p,d,height)
        body.p += d*hit.t
        if hit.t >= 1 { return }
        remaining *= 1-hit.t
        if hit.normal.y >= cfg.MOVE_FLOOR_NORMAL { body.ground = true }
        if hit.t > 0.00001 { count = 0 }
        planes[count] = hit.normal
        count += 1
        initial := body.v
        v := initial-hit.normal*dot(initial,hit.normal)
        for prior in planes[:count-1] {
            if dot(v,prior) >= -0.00001 { continue }
            axis := normal(linalg.cross(prior,hit.normal))
            v = axis*dot(axis,initial)
            for other in planes[:count] {
                if dot(v,other) < -0.00001 { v = {}; break }
            }
            break
        }
        body.v = v
    }
}

move :: proc(body: ^Body, sphere, restitution: f32, scene: ^Scene, dt: f32) -> f32 {
    radius := sphere > 0 ? sphere : cfg.MOVE_RADIUS
    height := body.duck ? cfg.MOVE_DUCK : cfg.MOVE_STAND
    body.ground = false
    if sphere > 0 { body.p += body.v * dt } else { slide_player(body,scene,height,dt) }
    impact: f32
    q := movement_query(scene, body.p, body.p+Vec{0,0 if sphere > 0 else height,0}, radius, body)
    // Loose chips in flight cannot push a person like an immovable wall.
    q.pieces.settled_only = sphere == 0
    for batch in next_batch(&q) {
        for &f in batch {
            if f.inactive || body.p.x < f.lo.x-radius || body.p.x > f.hi.x+radius ||
               body.p.z < f.lo.z-radius || body.p.z > f.hi.z+radius { continue }
            if sphere > 0 {
                impact = max(impact, contact(body, &f, 0, radius, restitution, false))
            } else {
                contact(body, &f, radius, radius, 0, true)
                contact(body, &f, height*0.5, radius, 0, true)
                contact(body, &f, height-radius, radius, 0, true)
            }
        }
    }
    return impact
}

tread_height :: proc(foot: Vec, f: ^Face) -> f32 {
    p := foot
    p.y += cfg.MOVE_RADIUS
    d := (dot(p-f.a, f.n) - cfg.MOVE_RADIUS)/f.n.y
    p.y -= d
    if !outside(f, p) { return foot.y-d }
    edge := nearest_edge(p, f)
    dist := cfg.MOVE_RADIUS*cfg.MOVE_RADIUS - edge.x*edge.x - edge.z*edge.z
    return dist > 0 ? p.y-edge.y+sqrt(dist)-cfg.MOVE_RADIUS : foot.y-cfg.MOVE_STEP-1
}

travel_sq :: proc "contextless" (a, b: Vec) -> f32 {
    d := a - b
    return d.x*d.x + d.z*d.z
}

// Compare the normal slide with a second path from the same takeoff.
// Try the raised path only after losing horizontal travel.
walk :: proc(body: ^Body, scene: ^Scene) {
    up := body^
    wanted := body.p + body.v*DT
    horizontal := travel_sq(wanted, body.p)
    floor := body.p.y
    move(body, 0, 0, scene, DT)
    if !up.ground || travel_sq(body.p, up.p)+0.000001 >= horizontal { return }

    head := up.p
    head.y += (up.duck ? cfg.MOVE_DUCK : cfg.MOVE_STAND) - 0.001
    roof: Hit
    trace(scene, head, {0, cfg.MOVE_STEP, 0}, &roof)
    up.p.y += roof.t*cfg.MOVE_STEP
    move(&up, 0, 0, scene, 0)
    if up.p.y <= floor+0.0001 || travel_sq(up.p, wanted) > horizontal+0.000001 { return }
    move(&up, 0, 0, scene, DT)
    if travel_sq(up.p, wanted)+0.000001 >= travel_sq(body.p, wanted) { return }

    support := floor
    q := movement_query(scene, up.p, up.p, cfg.MOVE_RADIUS, &up)
    q.pieces.settled_only = true
    for batch in next_batch(&q) {
        for &f in batch {
            if f.inactive || f.n.y < cfg.MOVE_FLOOR_NORMAL || f.hi.y < support || f.lo.y > up.p.y ||
               up.p.x < f.lo.x-cfg.MOVE_RADIUS || up.p.x > f.hi.x+cfg.MOVE_RADIUS ||
               up.p.z < f.lo.z-cfg.MOVE_RADIUS || up.p.z > f.hi.z+cfg.MOVE_RADIUS { continue }
            y := tread_height(up.p, &f)
            if y > support && y <= up.p.y+0.0001 && y <= floor+cfg.MOVE_STEP { support = y }
        }
    }
    if support <= floor+0.0001 { return }
    up.p.y, up.v.y, up.ground = support, 0, true
    body^ = up
}

movement_step :: proc(b: ^Body, cmd: Move_Cmd, scene: ^Scene) {
    forward := facing(cmd.yaw)
    right := Vec{-forward.z, 0, forward.x}
    if cmd.fly {
        forward *= sine(cmd.pitch+HALF_PI)
        forward.y = sine(cmd.pitch)
    }
    dir := forward*cmd.forward + right*cmd.right
    if cmd.fly {
        dir.y += f32(i32(cmd.jump) - i32(cmd.duck))
        b.p += normal(dir) * (cmd.flight_speed*DT)
        b.v, b.ground, b.duck = {}, false, false
        return
    }

    wish := min(1, length(dir)) * cfg.MOVE_SPEED
    dir = normal(dir)
    if cmd.duck {
        b.duck = true
    } else if b.duck {
        upright := Body{p = b.p, ground = b.ground}
        move(&upright, 0, 0, scene, DT)
        if length(upright.p-b.p) < 0.0005 { b.duck = false }
    }
    if b.ground && b.duck { wish *= cfg.MOVE_CROUCH }
    if !b.ground { b.v.y -= cfg.MOVE_GRAVITY * 0.5 * DT }
    if b.ground && cmd.jump { b.v.y, b.ground = cfg.MOVE_JUMP, false }
    if b.ground {
        speed := sqrt(b.v.x*b.v.x + b.v.z*b.v.z)
        if speed > 0 {
            k := max(0, 1 - cfg.MOVE_FRICTION * DT * max(cfg.MOVE_STOP, speed) / speed)
            b.v.x *= k
            b.v.z *= k
        }
    }
    want := (b.ground ? wish : min(wish, cfg.MOVE_WISH_CAP)) - dot(b.v, dir)
    accel := (b.ground ? cfg.MOVE_GROUND_ACCEL : cfg.MOVE_AIR_ACCEL) * wish * DT
    if want > 0 { b.v += dir * min(want, accel) }
    if b.ground { b.v.y = 0 }
    walk(b, scene)
    if b.ground && b.v.y <= 2 {
        b.v.y = max(0, b.v.y)
    } else {
        b.ground = false
        b.v.y -= cfg.MOVE_GRAVITY * 0.5 * DT
    }
}
