// The room clock owns distance. Editing another brush keeps a follower's
// phase, even when that edit changes the number or order of actors.
package simulation

import cfg "direct:cart/config"

import "core:math"

read_path :: proc(src: ^[]u8) -> bool {
    left := u32(len(src^))
    data := raw_data(src^)
    if left < 4 { return false }
    n := word_at(data)
    if n < 2 || n > (left-4)/16 { return false }
    last: f32
    for i in 0..<n {
        p := data[4+16*i:]
        for j in 0..<4 {
            if word_at(p,4*u32(j)) & 0x7f800000 == 0x7f800000 { return false }
        }
        d := float_at(p,12)
        if (i == 0 && d != 0) || d < last { return false }
        last = d
    }
    if last <= 0.01 { return false }
    src^ = src^[4+16*n:]
    return true
}

// The path baker uses bilinear heights for scenery. Physical contact and
// the sculpt cursor use field_surface's triangle interpolation instead.
floor_sample :: proc(scene: ^Scene, p: Vec) -> f32 {
    best, found := p.y, false
    for i in 0..<scene.fields {
        g := &scene.land[i]
        lo, hi := field_point(g, 0, 0), field_point(g, g.nx, g.nz)
        if !(p.x >= lo.x && p.x <= hi.x && p.z >= lo.z && p.z <= hi.z) { continue }
        x := (p.x-lo.x)/(hi.x-lo.x)*f32(g.nx)
        z := (p.z-lo.z)/(hi.z-lo.z)*f32(g.nz)
        col, row := min(u32(x), g.nx-1), min(u32(z), g.nz-1)
        x -= f32(col)
        z -= f32(row)
        a := field_height(g,col,row)*(1-x) + field_height(g,col+1,row)*x
        b := field_height(g,col,row+1)*(1-x) + field_height(g,col+1,row+1)*x
        y := a+(b-a)*z
        if !found || y > best { best = y }
        found = true
    }
    return best
}

path_rotate :: proc(p, right: Vec) -> Vec {
    return {right.x*p.x-right.z*p.z, p.y, right.z*p.x+right.x*p.z}
}

path_pose :: proc(a: ^Actor, scene: ^Scene, tick: u32) {
    RECORD_BYTES :: 100
    points := a.track[RECORD_BYTES+4:]
    lo, hi := u32(0), word_at(a.track, RECORD_BYTES)-1
    back := a.flags & 1 != 0
    bounce := a.flags & 2 != 0
    total := f64(float_at(points, 16*hi+12))
    period := bounce ? 2*total : total
    raw := f64(tick)*f64(a.rate)/100.0 + f64(a.axis.x)
    d := raw - math.floor(raw/period)*period
    if bounce {
        if d > total {
            d = period-d
            back = !back
        }
    } else if back {
        d = total-d
    }
    fade := f64(a.low)
    a.hidden = fade > 0 && (d < fade || d > total-fade)
    if word_at(a.track,8) & 1 != 0 && d >= total { d = 0 }
    for lo+1 < hi {
        mid := lo+(hi-lo)/2
        if f64(float_at(points,16*mid+12)) <= d { lo = mid } else { hi = mid }
    }
    p := points[16*lo:]
    pos, start := vec_at(p), float_at(p,12)
    delta := max(0.00001, float_at(p,28)-start)
    dir := vec_at(p,16)-pos
    pos += dir*clamp(f32(d-f64(start))/delta, 0, 1)
    dir = normal(dir)
    side := Vec{-dir.z, 0, dir.x}
    side = dot(side,side) < 0.000001 ? Vec{1,0,0} : normal(side)
    pos += side*a.axis.y
    if a.flags & 8 != 0 { pos.y = floor_sample(scene, pos) }
    pos.y += a.axis.z
    a.t, a.offset = f32(d), pos
    a.right = {1,0,0}
    if a.flags & 4 != 0 { a.right = back ? -side : side }
}

follow :: proc(a: ^Actor, scene: ^Scene, table: ^Contact_Table, tick: u32, rider: ^Body) {
    foot: Vec
    carry := false
    if rider != nil && rider.ground {
        for i in a.first..<a.first+a.count {
            f := &scene.faces[i]
            if f.inactive || f.n.y < cfg.MOVE_FLOOR_NORMAL { continue }
            gap := rider.p.y-tread_height(rider.p, f)
            if gap >= -0.001 && gap <= 0.05 {
                foot = path_rotate(rider.p-a.offset, {a.right.x, 0, -a.right.z})
                carry = true
                break
            }
        }
    }
    path_pose(a, scene, tick)
    if carry { rider.p = a.offset+path_rotate(foot, a.right) }
    for i in a.first..<a.first+a.count {
        f := &scene.faces[i]
        f.a = a.offset+path_rotate(contact_point(table, i, 0), a.right)
        f.b = a.offset+path_rotate(contact_point(table, i, 1), a.right)
        f.c = a.offset+path_rotate(contact_point(table, i, 2), a.right)
        f.n = path_rotate(contact_point(table, i, 3), a.right)
        face_bounds(f)
    }
    refit_contacts(scene.faces,a.first,a.count)
}
