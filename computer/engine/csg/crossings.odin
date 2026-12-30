package csg

import "core:math"
import la "core:math/linalg"

// Nearest crossing from the surviving end of a grid edge. Subtraction
// can only move it toward the material. The grid axis and sign supply
// the third normal component. Zero means no measured cutter crossing.
Crossing :: struct {
    distance: u16,
    tangent: [2]i8,
}
#assert(size_of(Crossing) == 4)

// Two tangents intersect outside a circular wall, the chord lies inside.
// Their midpoint recovers the arc to second order. Apply the correction
// along the wall normal only. A level lip or pocket floor keeps its Z.
@(private)
round_wall :: proc(planes: []Hermite, q,pitch: [3]f32) -> [3]f32 {
    n,center: [2]f32
    count := 0
    for h in planes {
        if abs(h.n.z) > 0.999 { continue }
        if abs(h.n.z) > 0.001 { return q }
        if count > 0 && la.dot(n,h.n.xy) < 0.68*f32(count) { return q }
        center += h.p.xy
        n += h.n.xy
        count += 1
    }
    if count < 2 { return q }
    shift := la.dot(center/f32(count)-q.xy,n)/(2*la.dot(n,n))
    x := q.xy+n*shift
    return {clamp(x.x,0,pitch.x),clamp(x.y,0,pitch.y),q.z}
}

// Keep the intersection of the actual swept tool with the edge. This is
// independent of which cutter happens to be nearest to either endpoint.
@(private)
trace_edges :: proc(s: ^Field, m: ^Surface, w: ^Sweep, a: [3]f32, lo,hi: [3]int) {
    for z in lo.z..<hi.z {
        for y in lo.y..<hi.y {
            for x in lo.x..<hi.x {
                id := x+y*s.stride.y+z*s.stride.z
                if s.nodes[id].d < 0 { continue }
                i := [3]int{x,y,z}
                // Most of the cutter's bounding box is empty space above
                // the bed. Only evaluate the tool at a material boundary.
                p: [3]f32
                checked := false
                axes: for stride,k in s.stride {
                    for sign in ([2]int{-1,1}) {
                        if i[k]+sign < 0 || i[k]+sign >= s.dim[k] || s.nodes[id+sign*stride].d >= 0 { continue }
                        slot := m.cells[min(id,id+sign*stride)]
                        if slot == 0 { continue }
                        if !checked {
                            p = at_node(s,i)-a
                            d,_ := evaluate(w,p)
                            if d > 0 { break axes }
                            checked = true
                        }
                        edge := &m.edges[slot-1][k]
                        next := i
                        next[k] += sign
                        material := at_node(s,next)
                        start := material-a
                        ray := p-start
                        // An edge can meet both the blank and a tool.
                        // Never move an outer face past the stock envelope.
                        limit := f32(1)
                        if edge.distance != 0 { limit = f32(edge.distance-1)/65534 }
                        if i[k] == 1 || i[k] == s.dim[k]-2 {
                            face := f32(s.size[k])*0.5 if k != 2 else f32(0)
                            if sign > 0 { face -= f32(s.size[k]) }
                            limit = min(limit,(face-material[k])/ray[k])
                        }
                        h,n := evaluate(w,start+ray*limit)
                        if h > 0 { continue }
                        l := f32(0)
                        // 1/1024 cell precision, independent of feed length.
                        for _ in 0..<10 {
                            mid := (l+limit)*0.5
                            dist,g := evaluate(w,start+ray*mid)
                            if dist > 0 { l = mid } else { limit,n = mid,g }
                        }
                        if n[k]*f32(sign) <= 0 { continue }
                        edge.distance = 1+u16(math.round(limit*65534))
                        edge.tangent = {i8(math.round(-127*n[(k+1)%3])),i8(math.round(-127*n[(k+2)%3]))}
                    }
                }
            }
        }
    }
}

@(private)
measured :: proc(s: ^Field,m: ^Surface,id,k: int,sign: f32,at,pitch: f32) -> (f32,[3]f32,bool) {
    if !s.refined || len(m.edges) == 0 || m.cells[id] == 0 { return 0,{},false }
    hit := m.edges[m.cells[id]-1][k]
    n: [3]f32
    if hit.distance == 0 {
        // Uncut blank. A nearby tool can dominate one node's distance
        // while stopping short of the face.
        face := (f32(s.size[k])*sign*0.5) if k != 2 else (f32(0) if sign > 0 else -f32(s.size[k]))
        t := (face-at)/pitch
        if t < 0 || t > 1 { return 0,{},false }
        n[k] = sign
        return t,n,true
    }
    uv := cast([2]f32)hit.tangent/127
    n[(k+1)%3],n[(k+2)%3] = uv.x,uv.y
    n[k] = sign*math.sqrt(max(0,1-uv.x*uv.x-uv.y*uv.y))
    f := f32(hit.distance-1)/65534
    return f if sign > 0 else 1-f,n,true
}

// Rebuild once at job completion. The resulting vertices feed rendering,
// separation, hole inspection and contact, including after pickup.
refine :: proc(s: ^Field) {
    s.refined = true
    s.lo,s.hi = {},s.dim-1
}
