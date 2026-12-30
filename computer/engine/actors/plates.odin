package actors

import "core:math"
import le "core:encoding/endian"
import "../mesh"
import la "core:math/linalg"
import "../csg"
import "../archive"
import "../props"

// Merge only rectangular, coplanar faces. Curved bores keep the exact
// intersection positions. Work in the machine frame until the last step.
@(private)
Flat :: struct {
    lo,hi: [3]f32,
    axis: int,
    positive,merged: bool,
}

@(private)
emit_plate :: proc(dst: ^props.Batch, seat: archive.Mount, p: [4][3]f32, paint: Point, depth: f32) {
    pts: [4]Point
    for v,k in p {
        pts[k] = Point(seat.origin+seat.basis[0]*v.x+seat.basis[1]*v.z+seat.basis[2]*v.y)
    }
    n := la.cross(pts[3]-pts[1],pts[2]-pts[0])
    if la.dot(n,n) < 1e-20 { return }
    normal := props.unit(n)
    vertices := props.quad(dst,pts,normal,paint*f64(csg.metal_gain(cast([3]f32)normal)))
    for a,i in p {
        mesh.put_stock_uv(vertices[36*i+24:],a)
        vertices[36*i+35] = mesh.stock_depth(a.z,depth)
    }
}


@(private)
plates :: proc(dst: ^props.Batch, m: csg.Finished, seat: archive.Mount, paint: Point, depth: f32) {
    rects := make([dynamic]Flat,0,len(m.vertices))
    defer delete(rects)
    // One vertex per normal fan. Only coplanar rectangles bypass the fan
    // builder below, so a flat deck cannot bend around a drilled hole.
    Fan :: struct { p,sum: [3]f32, next: u32 }
    first := u32(len(dst.vertices)/36)
    fans := make([dynamic]Fan,0,len(m.vertices))
    defer delete(fans)
    index := make([]u32,len(m.vertices))
    defer delete(index)
    for q in m.faces {
        p: [4][3]f32
        for j,k in q {
            p[k] = m.vertices[j].p
            // Adjacent planes have independently solved floating point
            // coordinates. Compare to one micron in the factory drawing.
            for &d in p[k] { d = math.round(d*100)/100 }
        }
        corners := p
        flat := false
        for k in 0..<3 {
            if p[0][k] != p[1][k] || p[0][k] != p[2][k] || p[0][k] != p[3][k] { continue }
            x,y := (k+1)%3,(k+2)%3
            if p[0][x] == p[2][x] || p[0][y] == p[2][y] { continue }
            if p[0][x] == p[1][x] { p = {p[1],p[2],p[3],p[0]} }
            if p[0][x] != p[3][x] || p[1][x] != p[2][x] || p[0][y] != p[1][y] || p[2][y] != p[3][y] { continue }
            f := Flat{axis=k,positive=(p[2][x] > p[0][x]) == (p[2][y] > p[0][y])}
            for j in 0..<3 { f.lo[j],f.hi[j] = min(p[0][j],p[2][j]),max(p[0][j],p[2][j]) }
            append(&rects,f)
            flat = true
            break
        }
        if flat { continue }
        area := la.cross(corners[1]-corners[3],corners[2]-corners[0])
        if la.dot(area,area) < 1e-12 { continue }
        unit := la.normalize(area)
        ids: [4]u32
        for k,j in q {
            id := index[k]
            for id != 0 && !csg.same_fan(fans[id-1].sum,unit) { id = fans[id-1].next }
            if id == 0 {
                append(&fans,Fan{corners[j],{},index[k]})
                id = u32(len(fans))
                index[k] = id
            }
            fans[id-1].sum += area
            ids[j] = first+id-1
        }
        for j in ([6]int{0,2,1,0,3,2}) {
            ind: [4]byte
            le.put_u32(ind[:],.Little,ids[j])
            append(&dst.indices,..ind[:])
        }
    }
    for fan in fans {
        p,n := fan.p,fan.sum
        xyz := seat.origin+seat.basis[0]*p.x+seat.basis[1]*p.z+seat.basis[2]*p.y
        normal := la.normalize(seat.basis[0]*n.x+seat.basis[1]*n.z+seat.basis[2]*n.y)
        gain := f64(csg.metal_gain(normal))
        raw: [36]byte
        mesh.put_point(raw[:],Point(xyz))
        mesh.put_point(raw[12:],Point(normal))
        mesh.put_stock_uv(raw[24:],p)
        for value,c in paint { raw[32+c] = byte(clamp(value*gain*255,0,255)) }
        raw[35] = mesh.stock_depth(p.z,depth)
        append(&dst.vertices,..raw[:])
    }
    for axis in 0..<3 {
        previous: map[Flat]int
        defer delete(previous)
        for &f,i in rects {
            if f.axis == axis || f.merged { continue }
            key := f
            key.hi[axis] = key.lo[axis]
            slot := i
            if j,found := previous[key]; found {
                rects[j].hi[axis] = f.hi[axis]
                f.merged,slot = true,j
            }
            key.lo[axis],key.hi[axis] = f.hi[axis],f.hi[axis]
            previous[key] = slot
        }
    }
    for r in rects {
        if r.merged { continue }
        x,y := (r.axis+1)%3,(r.axis+2)%3
        if !r.positive { x,y = y,x }
        p := [4][3]f32{r.lo,r.lo,r.hi,r.lo}
        p[1][x],p[3][y] = r.hi[x],r.hi[y]
        emit_plate(dst,seat,p,paint,depth)
    }
}
