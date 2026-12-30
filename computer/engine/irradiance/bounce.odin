package irradiance

import "core:math"
import la "core:math/linalg"
import "core:slice"

// Find the first entering face of a convex solid. Interior tree nodes
// carry no planes. Broad phase and ray clipping share the shadow packet.
@(private)
first_wall :: proc(p,d: Point, reach: f64, nodes: []f64) -> (distance: f64, normal: Point) {
    distance = reach
    for i := 0; i < len(nodes); {
        box := nodes[i:]
        end, count := int(box[6]), int(box[7])
        lo, hi := f64(0), distance
        face: Point
        hit := true
        for x, k in d {
            if abs(x) < 1e-9 {
                if p[k] <= box[k]+1e-6 || p[k] >= box[k+3]-1e-6 { hit = false; break }
                continue
            }
            t1, t2 := (box[k]-p[k])/x, (box[k+3]-p[k])/x
            n1 := Point{}
            n1[k] = -1
            if t1 > t2 { t1, t2 = t2, t1; n1[k] = 1 }
            if t1 > lo { lo, face = t1, n1 }
            hi = min(hi, t2)
            if lo >= hi { hit = false; break }
        }
        if !hit { i = end; continue }
        if end != i+8+4*count { i += 8; continue }
        i = end
        for plane in slice.reinterpret([]Plane,box[8:8+4*count]) {
            slope := la.dot(plane.xyz,d)
            gap := plane.w-la.dot(plane.xyz,p)
            if abs(slope) < 1e-9 {
                if gap <= 1e-6 { hi = 0; break }
            } else if slope < 0 {
                if gap/slope > lo { lo, face = gap/slope, plane.xyz }
            } else {
                hi = min(hi,gap/slope)
            }
            if lo >= hi { break }
        }
        if lo > 0 && lo < hi && la.dot(face,face) > 0.5 { distance, normal = lo, face }
    }
    return
}

// Equal solid-angle samples of a point source. Each hit returns a
// cosine lobe. Keep primary indices stable for light relays.
bounce :: proc(lamps: []Light, nodes: []f64, reflectance: f64) -> []Light {
    out: [dynamic]Light
    append(&out, ..lamps)
    for l in lamps {
        if l.range <= 0 || l.energy <= 0 { continue }
        if l.cone > 0 {
            axis := -l.axis
            ref: Point
            ref[int(abs(axis.y) <= 0.9)] = 1
            u := la.normalize(la.cross(axis, ref))
            v := la.cross(axis, u)
            cone_weight := 1.0 - l.cone
            c_mid := 0.5 * (1.0 + l.cone)
            s_mid := math.sqrt(max(0.0, 1.0 - c_mid * c_mid))
            dirs := [5]Point{
                axis,
                axis * c_mid + u * s_mid,
                axis * c_mid - u * s_mid,
                axis * c_mid + v * s_mid,
                axis * c_mid - v * s_mid,
            }
            vpl_range := min(l.range * 1.75, max(l.range, 12.0))
            for d in dirs {
                t, n := first_wall(l.pos, d, l.range, nodes)
                if t >= l.range || t < 0.1 { continue }
                flux := strength(l, -d, t) * t * t * reflectance * (cone_weight * 0.4)
                append(&out, Light{pos=l.pos+t*d+0.025*n, rgb=l.rgb, energy=flux,
                                   range=vpl_range, axis=-n, cone=0, decay=2, shadows=true, vpl=true})
            }
            continue
        }
        vpl_range := min(l.range * 1.75, max(l.range, 10.0))
        // Vertices of an icosahedron, three cyclic permutations.
        for axis in 0..<3 {
            for a in ([2]f64{-1,1}) {
                for b in ([2]f64{-1,1}) {
                    d: Point
                    d[axis], d[(axis+1)%3] = a*0.5257311121, b*0.8506508084
                    t,n := first_wall(l.pos,d,l.range,nodes)
                    if t >= l.range || t < 0.1 { continue }
                    flux := strength(l,-d,t)*t*t*reflectance*(4.0/12.0)
                    append(&out,Light{pos=l.pos+t*d+0.025*n, rgb=l.rgb, energy=flux,
                                     range=vpl_range, axis= -n, cone=0, decay=2, shadows=true, vpl=true})
                }
            }
        }
    }
    return out[:]
}
