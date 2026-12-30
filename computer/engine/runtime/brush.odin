// Editor tools and paint picking share one YXZ brush transform.
package simulation

import "core:math/linalg"

rotate_brush :: proc(point, degrees: Vec, undo: bool) -> Vec {
    if degrees == (Vec{}) { return point }
    r: Vec
    for angle, i in degrees { r[i] = clamp(angle, -36000, 36000)*(PI/180) }
    v := point
    sx, cx := sine(r.x), sine(r.x+HALF_PI)
    sy, cy := sine(r.y), sine(r.y+HALF_PI)
    sz, cz := sine(r.z), sine(r.z+HALF_PI)
    if undo {
        v = {cy*v.x-sy*v.z, v.y, sy*v.x+cy*v.z}
        v = {v.x, cx*v.y+sx*v.z, cx*v.z-sx*v.y}
        return {cz*v.x+sz*v.y, cz*v.y-sz*v.x, v.z}
    }
    v = {cz*v.x-sz*v.y, sz*v.x+cz*v.y, v.z}
    v = {v.x, cx*v.y-sx*v.z, sx*v.y+cx*v.z}
    return {cy*v.x+sy*v.z, v.y, cy*v.z-sy*v.x}
}

paint_anchor :: proc(out: ^Vec, scene: ^Scene, hit, lo, hi, rotation: ^Vec, box: bool) {
    size := hi^-lo^
    center := lo^+size*0.5
    local := rotate_brush(hit^-center, rotation^, true)
    for x, i in local { out[i] = x > 0 ? 1 : 0 }
    if box { return }

    // A clipped or curved brush can have vertices away from its corners.
    // Pick the nearest contact inside the brush's local bounds.
    distance := f32(1e30)
    q := query(scene, hit^, hit^, 0)
    for batch in next_batch(&q) {
        for &f in batch {
            if f.inactive { continue }
            corners := [3]Vec{f.a, f.b, f.c}
            for corner in corners {
                delta := corner-hit^
                d := linalg.dot(delta, delta)
                if d >= distance { continue }
                p := rotate_brush(corner-center, rotation^, true)/size + Vec{0.5, 0.5, 0.5}
                if min(p.x, p.y, p.z) < -0.001 || max(p.x, p.y, p.z) > 1.001 { continue }
                distance, out^ = d, p
            }
        }
    }
}
