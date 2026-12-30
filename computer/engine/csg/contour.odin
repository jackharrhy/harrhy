package csg

import "core:math"
import la "core:math/linalg"

Dual :: struct {
    p: [3]f32,
    n: [3]i8,
    finish: u8,
    using tag: bit_field u32 {
        cell: u32 | 31,
        cut: bool | 1,
    },
}
#assert(size_of(Dual) == 20)

Surface :: struct {
    cells: []u32, // 1-based indices into the dense vertex list
    vertices: []Dual,
    edges: [][3]Crossing, // optional, one triple per active vertex
    count: int,
    pending: bool,
}

@(private)
Hermite :: struct { p,n: [3]f32 }

// Solve around the mean intersection. Discard null directions so the
// unconstrained axes of a flat face stay at its centre.
@(private)
solve :: proc(planes: []Hermite, mass,pitch: [3]f32) -> [3]f32 {
    a: [3][3]f64
    b: [3]f64
    for h in planes {
        n := cast([3]f64)h.n
        b += n*la.dot(n,cast([3]f64)(h.p-mass))
        for v,i in n { a[i] += n*v }
    }
    axes := [3][3]f64{{1,0,0},{0,1,0},{0,0,1}}
    for _ in 0..<8 {
        done := true
        for i in 0..<3 {
            j := (i+1)%3
            if abs(a[i][j]) < 1e-9 { continue }
            done = false
            tau := (a[j][j]-a[i][i])/(2*a[i][j])
            t := 1/(abs(tau)+math.sqrt(1+tau*tau))
            if tau < 0 { t = -t }
            c := 1/math.sqrt(1+t*t)
            s := t*c
            a[i][i] -= t*a[i][j]
            a[j][j] += t*a[i][j]
            a[i][j],a[j][i] = 0,0
            k := (j+1)%3
            x,y := a[i][k],a[j][k]
            a[i][k],a[k][i] = c*x-s*y,c*x-s*y
            a[j][k],a[k][j] = s*x+c*y,s*x+c*y
            u,v := axes[i],axes[j]
            axes[i],axes[j] = c*u-s*v,s*u+c*v
        }
        if done { break }
    }
    offset: [3]f64
    // Almost parallel tangents on a bore do not define a crease. Keep
    // their weak direction near the mean instead of chasing a remote apex.
    for axis,i in axes {
        if a[i][i] > 0.025*f64(len(planes)) { offset += axis*(la.dot(axis,b)/a[i][i]) }
    }
    q := mass+cast([3]f32)offset
    for h,k in pitch { q[k] = clamp(q[k],0,h) }
    return q
}

@(private)
extract :: proc(s: ^Field, m: ^Surface, pos: [3]int, id: int, topology: bool) -> (Dual,bool) {
    step := s.stride
    corners := [8]int{0,1,step.y,step.y+1,step.z,step.z+1,step.z+step.y,step.z+step.y+1}
    mask: u32
    for v,i in corners { if s.nodes[id+v].d < 0 { mask |= 1<<uint(i) } }
    if mask == 0 || mask == 255 { return {},false }
    // An active cell always produces a nonzero normal. Leave it zero
    // until the next geometry reader needs a position and a normal.
    if topology { return Dual{tag={cell=u32(id)}},true }
    origin := at_node(s,pos)
    pitch := s.pitch
    for line,k in s.lines {
        if len(line) != 0 { pitch[k] = line[pos[k]+1]-line[pos[k]] }
    }
    planes: [12]Hermite
    mass,normal: [3]f32
    count := 0
    milled := false
    for k in 0..<3 {
        bit := 1<<uint(k)
        for v,j in corners {
            if j&bit != 0 { continue }
            a,b := s.nodes[id+v],s.nodes[id+v+step[k]]
            if (a.d < 0) == (b.d < 0) { continue }
            p := [3]f32{f32(j&1),f32(j>>1&1),f32(j>>2)}
            t := a.d/(a.d-b.d)
            sign := f32(1) if a.d < 0 else f32(-1)
            n: [3]f32
            n[k] = sign
            if time,gradient,ok := measured(s,m,id+v,k,sign,origin[k],pitch[k]); ok {
                t,n = time,gradient
                milled ||= m.edges[m.cells[id+v]-1][k].distance != 0
            } else if a.cut || b.cut {
                // One endpoint may describe a different plane, e.g. a
                // pocket wall next to a flat floor. Use the tangent from
                // the void side to recover the actual edge crossing.
                outer,inner := b,a
                if sign < 0 { outer,inner = a,b }
                g := cast([3]f32)outer.n/127
                h := cast([3]f32)inner.n/127
                projection := g[k]*sign
                if projection > 0.015 {
                    n = g
                    if la.dot(g,h) > 0.76 && inner.cut == outer.cut {
                        fraction := outer.d/(outer.d-inner.d)
                        n = la.normalize(g+(h-g)*fraction)
                    } else {
                        run := outer.d/(projection*pitch[k])
                        if run <= 1 { t = 1-run if sign > 0 else run }
                    }
                } else if h[k]*sign > 0.015 {
                    n = h
                    run := -inner.d/(h[k]*sign*pitch[k])
                    if run <= 1 { t = run if sign > 0 else 1-run }
                }
                milled ||= outer.cut
            }
            p[k] = t
            p *= pitch
            planes[count] = {p,n}
            count += 1
            mass += p
            normal += n
        }
    }
    mass /= f32(count)
    q := solve(planes[:count],mass,pitch)
    if s.refined { q = round_wall(planes[:count],q,pitch) }
    p := origin+q
    if la.dot(normal,normal) < 1e-5 { normal = planes[0].n }
    packed := cast([3]i8)(normal*(127/math.sqrt(la.dot(normal,normal))))
    return {p,packed,255,{cell=u32(id),cut=milled}},true
}

// Changed nodes invalidate up to eight incident cells. Swap-delete dead
// vertices and repair the reverse lookup before emitting any indices.
update :: proc(s: ^Field, m: ^Surface, topology := false) -> bool {
    if len(m.cells) < len(s.nodes) || u64(len(s.nodes)) > 1<<31 { return false }
    if len(m.edges) > 0 && len(m.edges) < len(m.vertices) { return false }
    if s.fresh && len(m.edges) > 0 {
        for &e in m.edges[:m.count] { e = {} }
        s.fresh = false
    }
    for z in s.lo.z..<s.hi.z {
        for y in s.lo.y..<s.hi.y {
            for x in s.lo.x..<s.hi.x {
                id := x+y*s.dim.x+z*s.stride.z
                v,active := extract(s,m,{x,y,z},id,topology)
                slot := int(m.cells[id])-1
                if active {
                    if slot < 0 {
                        if m.count == len(m.vertices) { return false }
                        slot = m.count
                        if len(m.edges) > 0 { m.edges[slot] = {} }
                        m.count += 1
                        m.cells[id] = u32(m.count)
                    }
                    m.vertices[slot] = v
                } else if slot >= 0 {
                    m.count -= 1
                    last := m.vertices[m.count]
                    if len(m.edges) > 0 { m.edges[slot] = m.edges[m.count] }
                    m.vertices[slot],m.cells[last.cell] = last,u32(slot+1)
                    m.cells[id] = 0
                }
            }
        }
    }
    s.lo,s.hi = s.dim,{}
    if topology {
        m.pending = true
    } else if m.pending {
        for &v in m.vertices[:m.count] {
            if v.n != {} { continue }
            id := int(v.cell)
            at := [3]int{id%s.dim.x,id/s.dim.x%s.dim.y,id/s.stride.z}
            resolved,ok := extract(s,m,at,id,false)
            if !ok { return false }
            v = resolved
        }
        m.pending = false
    }
    return true
}

// Each changing primal edge has one dual quad. Split along the smoother
// diagonal. Output winding is in right handed machine coordinates.
quads :: proc(s: ^Field,m: ^Surface,v: Dual, material: ^[3]int = nil) -> ([3][4]u32,int) {
    out: [3][4]u32
    n := 0
    i := int(v.cell)
    inside := s.nodes[i].d < 0
    for step,k in s.stride {
        if inside == (s.nodes[i+step].d < 0) { continue }
        u,w := s.stride[(k+1)%3],s.stride[(k+2)%3]
        if !inside { u,w = w,u }
        q := [4]u32{m.cells[i],m.cells[i-u],m.cells[i-u-w],m.cells[i-w]}-1
        verts := m.vertices
        a := cast([3]i32)verts[q[0]].n-cast([3]i32)verts[q[2]].n
        b := cast([3]i32)verts[q[1]].n-cast([3]i32)verts[q[3]].n
        if a.x*a.x+a.y*a.y+a.z*a.z > b.x*b.x+b.y*b.y+b.z*b.z { q = {q[1],q[2],q[3],q[0]} }
        if material != nil { material[n] = i if inside else i+step }
        out[n] = q
        n += 1
    }
    return out,n
}
