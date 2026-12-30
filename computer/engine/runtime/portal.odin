// Project each virtual corridor onto its own aperture. Real walls still
// occlude the view and the tunnel never intersects the adjacent room.
package simulation

import cfg "direct:cart/config"

import "core:math/linalg"
import "computer:draw"

import "engine:archive"

PULSE_IMAGE :: 1+u32(archive.Resource.Pulse)
RAILS :: 7
ROW_BYTES :: RAILS*36+(RAILS-1)*24

Portal_View :: struct {
    eye, look, right: Vec,
    size: [2]f32,
    units: f32,
}
Portal_Cache :: struct {
    id: u32,
    view: Portal_View,
    visible, textured: bool,
}
portal: Portal_Cache

Jamb :: struct {
    origin, along, inward, tint: Vec,
    w, h, x, y, z, guide, pixel, shade, visibility: f32,
}
Tunnel :: struct {
    vertices, indices: []u8,
    rows, count: int,
}

// The top row stays white. The bottom modulates the ribs, decoding the
// product of two sRGB samples in the mesh path. All doors share this image.
portal_pulse :: proc(r: draw.Ring, clock: u32) -> bool {
    phase := f32(clock%1875)/1875
    return draw.dispatch(r, cfg.PULSE_PROGRAM, PULSE_IMAGE, 32, 2, args = {phase,0,0,0}) == .None
}

portal_row :: proc(mesh: ^Tunnel, j: ^Jamb, t, rib: f32) -> bool {
    offset := mesh.rows*RAILS*36
    if offset+RAILS*36 > len(mesh.vertices) { return false }
    rest := max(1-t, 0.0001)
    depth := min(36, t*j.z/rest)
    a := 0.13*depth
    fade := 1/(1+a+0.5*a*a)
    visible := j.visibility*min(1, 1.18*fade)
    lip := 1/(1+4.8*depth)
    half := min(j.w*0.125, j.pixel/rest)
    guide := clamp(j.guide, 2*half, j.w-2*half)
    u := [RAILS]f32{0, half, guide-half, guide, guide+half, j.w-half, j.w}
    base := Vec{0.018,0.020,0.025}+Vec{0.05,0.054,0.06}*(fade*j.shade)
    base += j.tint*(0.43*lip*lip)
    line := Vec{0.20,0.21,0.22}+j.tint*0.80
    q := j.origin+j.inward*clamp(j.y*t, 0, j.h)
    for x, i in u {
        rail: f32 = i == 0 || i == 6 ? 0.96 : (i == 3 ? 0.30 : 0)
        lit := max(rail,rib)*fade
        p := q+j.along*clamp(x+(j.x-x)*t, 0, j.w)
        v := raw_data(mesh.vertices[offset+36*i:])
        for component, k in p { put_word(v, 4*u32(k), transmute(u32)component) }
        put_word(v, 12, 0)
        put_word(v, 16, 0)
        put_word(v, 20, transmute(u32)f32(1))
        put_word(v, 24, transmute(u32)(depth*(0.85/(2*PI))))
        put_word(v, 28, transmute(u32)(0.25+0.5*min(1,3*lit)))
        put_word(v, 32, rgb(base+line*(lit*visible)))
    }
    if t != 0 {
        strip := [6]u32{0, 1, RAILS, 1, RAILS+1, RAILS}
        for i in 0..<RAILS-1 {
            first := u32((mesh.rows-1)*RAILS+i)
            for index in strip {
                put_word(raw_data(mesh.indices), 4*u32(mesh.count), first+index)
                mesh.count += 1
            }
        }
    }
    mesh.rows += 1
    return true
}

portal_side :: proc(mesh: ^Tunnel, j: ^Jamb) -> bool {
    if j.y <= 0.0001 { return true }
    stop := f32(1)
    if j.x < 0 { stop = j.w/(j.w-j.x) }
    if j.x > j.w { stop = j.w/j.x }
    stop = min(stop, j.h/j.y)
    dt := min(stop*0.4, 1.65*j.pixel/j.y)
    if !portal_row(mesh,j,0,0.88) || !portal_row(mesh,j,dt,0) { return false }
    last := dt
    for d := f32(1.2); d < 36; d += 1.2 {
        t := d/(j.z+d)
        if t+dt >= stop || t-dt <= last { break }
        if !portal_row(mesh,j,t-dt,0) || !portal_row(mesh,j,t,0.88) || !portal_row(mesh,j,t+dt,0) { return false }
        last = t+dt
    }
    return portal_row(mesh, j, stop, 0)
}

portal_face :: proc(mesh: ^Tunnel, src: [^]u8, view: ^Portal_View) -> bool {
    corners: [4]Vec
    up := linalg.cross(view.right, view.look)
    // A doorway can surround the entire viewport. Cull only when all
    // four corners are outside the same plane.
    outside_mask := 31
    for &p, i in corners {
        p = vec_at(src, 36*u32(i))
        delta := p-view.eye
        x, y, z := dot(delta,view.right), dot(delta,up), dot(delta,view.look)
        w, h := z*view.units*view.size.x*0.5, z*view.units*view.size.y*0.5
        outside_mask &= int(z <= 0) | int(x < -w)<<1 | int(x > w)<<2 | int(y < -h)<<3 | int(y > h)<<4
    }
    j: Jamb
    delta := view.eye-(corners[0]+(corners[2]-corners[0])*0.5)
    j.z = dot(delta, vec_at(src,12))
    if j.z <= 0.001 || outside_mask != 0 { return true }
    j.pixel = max(0.001, length(delta)*view.units)
    j.visibility = clamp(j.z/(0.12*length(delta)),0,1)
    j.visibility *= j.visibility*(3-2*j.visibility)
    j.tint = {f32(src[32])/255, f32(src[33])/255, f32(src[34])/255}
    for p, i in corners {
        j.shade = i == 0 ? 0.56 : (i == 2 ? 1.14 : 0.90)
        j.origin = p
        along, inward := corners[(i+1)%4]-p, corners[(i+3)%4]-p
        j.w, j.h = length(along), length(inward)
        j.along, j.inward = normal(along), normal(inward)
        j.x, j.y = dot(view.eye-p,j.along), dot(view.eye-p,j.inward)
        j.guide = i == 1 ? 1.82 : (i == 3 ? j.w-1.82 : j.w*0.5)
        if !portal_side(mesh,&j) { return false }
    }
    return true
}

project_doors :: proc(r: draw.Ring, src, scratch: []u8, view: ^Portal_View) -> bool {
    if len(src) < 12 || len(scratch) < 12 { return false }
    id, n := word_at(raw_data(src)), word_at(raw_data(src), 4)
    if n%4 != 0 || n > u32((len(src)-12)/36) { return false }
    // Split scratch at the largest possible vertex range. Pack the used
    // indices behind the last vertex only once, after all sides are known.
    split := 12+(len(scratch)-12)/ROW_BYTES*RAILS*36
    mesh := Tunnel{vertices=scratch[12:split], indices=scratch[split:]}
    next := Portal_Cache{id=id, view=view^, textured=true}
    for i in 0..<n/4 {
        if !portal_face(&mesh,raw_data(src[12+144*i:]),view) {
            // A dense room still has its original aperture mesh.
            if draw.submit(r, .Mesh, src) != .None { return false }
            next.visible, next.textured = true, false
            portal = next
            return true
        }
    }
    if mesh.rows != 0 {
        end := 12+mesh.rows*RAILS*36
        copy(scratch[end:], mesh.indices[:4*mesh.count])
        dst := raw_data(scratch)
        put_word(dst, 0, id)
        put_word(dst, 4, u32(mesh.rows*RAILS))
        put_word(dst, 8, u32(mesh.count))
        if draw.submit(r, .Mesh, scratch[:end+4*mesh.count]) != .None { return false }
        next.visible = true
    }
    portal = next
    return true
}

draw_portals :: proc(r: draw.Ring, src, scratch: []u8, dirty: bool, cam: ^draw.Camera, size: [2]f32, clock: u32) -> bool {
    a := cam.fov_deg*PI/360
    look := facing(cam.yaw)*sine(cam.pitch+HALF_PI)
    look.y = sine(cam.pitch)
    view := Portal_View{cam.pos, look, {sine(cam.yaw+HALF_PI),0,-sine(cam.yaw)}, size,
                        2*sine(a)/(max(size.y,1)*sine(a+HALF_PI))}
    if dirty || portal.id != word_at(raw_data(src)) || portal.view != view {
        if !project_doors(r,src,scratch,&view) { return false }
    }
    if !portal.visible { return true }
    if !portal.textured { return draw_one(r, portal.id, 0, {}, 1, draw.instance({})) }
    return portal_pulse(r,clock) && draw_one(r, portal.id, PULSE_IMAGE, {.Linear, .Repeat}, 1, draw.instance({}))
}
