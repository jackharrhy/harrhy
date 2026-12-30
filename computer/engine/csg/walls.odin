// Reconstruct closed cylindrical walls after material separation. All
// distances are in encoder counts (0.1 mm). Use the actual cutter hits,
// independent of the program, tool number and stock orientation in game.
package csg

import "core:math"
import la "core:math/linalg"

Wall_Link :: struct {
    sample: u32, // starting node of a measured edge
    next, first: u16,
    steps, axis, edge: u8,
    state: enum u8 { Fresh, Blocked, Visited, Start },
}

// Each axial dual quad contributes an edge on each of its two rings.
// Adjacent layers share an edge. A fork cannot define a single wall.
@(private)
link_wall :: proc(links: []Wall_Link, a,b: u16, sample,axis,k: int) {
    e := &links[a]
    if e.steps != 0 { return } // Already part of a closed ring on another axis.
    if e.sample != 0 && e.next != b { e.state = .Blocked; return }
    e.sample,e.next,e.axis,e.edge = u32(sample),b,u8(axis),u8(k)
}

@(private)
wall_links :: proc(s: ^Field, m: ^Surface, v: []Dual, faces: [][4]u16, links: []Wall_Link,axis: int) {
    u,w := (axis+1)%3,(axis+2)%3
    for q in faces {
        low,high := int(v[q[0]].cell),int(v[q[0]].cell)
        for i in q {
            cell := int(v[i].cell)
            low,high = min(low,cell),max(high,cell)
        }
        k,along := u,w
        if high-low == s.stride[axis]+s.stride[u] { k,along = w,u }
        else if high-low != s.stride[axis]+s.stride[w] { continue }
        hit := m.edges[m.cells[high]-1][k]
        if hit.distance == 0 || hit.tangent[(axis-k+2)%3] != 0 { continue }
        for index,j in q {
            a := index
            b := q[(j+1)%4]
            if abs(int(v[a].cell)-int(v[b].cell)) == s.stride[along] {
                if max(v[a].cell,v[b].cell) != u32(high) { a,b = b,a }
                link_wall(links,a,b,high,axis,k)
            }
        }
    }
}

@(private)
section :: proc(p: [3]f32,axis: u8) -> [2]f32 {
    return {p[(axis+1)%3],p[(axis+2)%3]}
}

@(private)
wall_hit :: proc(s: ^Field,m: ^Surface,e: Wall_Link) -> ([2]f32,[2]f32) {
    id,k := int(e.sample),int(e.edge)
    xy := id%s.stride.z
    idx := [3]int{xy%s.stride.y,xy/s.stride.y,id/s.stride.z}
    p := at_node(s,idx)
    step := s.pitch[k]
    if k < 2 && len(s.lines[k]) != 0 { step = s.lines[k][idx[k]+1]-p[k] }
    sign := f32(1) if s.nodes[id].d < 0 else f32(-1)
    t,n,_ := measured(s,m,id,k,sign,p[k],step)
    p[k] += t*step
    return section(p,e.axis),section(n,e.axis)
}

@(private)
Circle :: struct { center: [2]f32, r: f32 }

// Fit around the centroid. Require one turn, inward cutter normals,
// and measured wall positions within one encoder count. A polygon, a
// through slot or the boundary of a detached island is not a bore.
@(private)
wall_circle :: proc(s: ^Field,m: ^Surface,v: []Dual,links: []Wall_Link,start: u16) -> (Circle,bool) {
    mean: [2]f64
    count := 0
    i := start
    for {
        e := &links[i]
        if e.state != .Fresh || e.sample == 0 { return {},false }
        e.state = .Visited
        p,_ := wall_hit(s,m,e^)
        mean += cast([2]f64)p
        count += 1
        i = e.next
        if i == start { break }
    }
    if count < 6 { return {},false }
    mean /= f64(count)
    xx,xy,yy := 0.0,0.0,0.0
    rhs: [2]f64
    for _ in 0..<count {
        p,_ := wall_hit(s,m,links[i])
        d := cast([2]f64)p-mean
        xx += d.x*d.x
        xy += d.x*d.y
        yy += d.y*d.y
        rhs += d*la.dot(d,d)
        i = links[i].next
    }
    det := xx*yy-xy*xy
    if det < 1e-8 { return {},false }
    shift := [2]f64{yy*rhs.x-xy*rhs.y,xx*rhs.y-xy*rhs.x}/(2*det)
    c := Circle{cast([2]f32)(mean+shift),f32(math.sqrt((xx+yy)/f64(count)+la.dot(shift,shift)))}
    sweep: f32
    for _ in 0..<count {
        e := &links[i]
        p,n := wall_hit(s,m,e^)
        radius := la.length(p-c.center)
        if abs(radius-c.r) > min(1,c.r*0.025) || la.dot(c.center-p,n) < radius*0.96 { return {},false }
        a,b := section(v[i].p,e.axis)-c.center,section(v[e.next].p,e.axis)-c.center
        angle := math.atan2(a.x*b.y-a.y*b.x,la.dot(a,b))
        if abs(angle) > math.PI/2 || angle*sweep < 0 || abs(la.length(a)-c.r) > 1 { return {},false }
        sweep += angle
        i = e.next
    }
    return c,abs(abs(sweep)-math.TAU) < 0.001
}

@(private)
Span :: struct { a,b,first: u16, steps: int }

@(private)
span :: proc(links: []Wall_Link,a,b: u16) -> Span {
    for i in ([2]u16{a,b}) {
        e := links[i]
        if e.steps > 1 && e.next == (b if i == a else a) {
            return {i,e.next,e.first,int(e.steps)}
        }
    }
    return {a,b,0,1}
}

@(private)
vertex_at :: proc(edge: Span, from: u16, j: int) -> u16 {
    k := j if from == edge.a else edge.steps-j
    if k == 0 { return edge.a }
    if k == edge.steps { return edge.b }
    return edge.first+u16(k-1)
}

// Preflight and emission follow exactly the same splits. Opposite edges
// form strips. At a lip, triangulate the cap to the shared curved rim.
@(private)
stitch :: proc(v: []Dual,faces: [][4]u16,links: []Wall_Link,n,f: int,write: bool) -> (int,int) {
    nv,nf := n,f
    for i in 0..<f {
        q := faces[i]
        edges: [4]Span
        first,total := -1,0
        for a,j in q {
            edges[j] = span(links,a,q[(j+1)%4])
            if edges[j].steps > 1 { first = j }
            total += edges[j].steps
        }
        if first == -1 { continue }
        j := first
        u,w := edges[j],edges[(j+2)%4]
        if total == 2+u.steps+w.steps && u.steps == w.steps {
            if write {
                a,b := q[j],q[(j+3)%4]
                for k in 0..<u.steps {
                    faces[i if k == 0 else nf+k-1] = {
                        vertex_at(u,a,k),vertex_at(u,a,k+1),vertex_at(w,b,k+1),vertex_at(w,b,k),
                    }
                }
            }
            nf += u.steps-1
        } else {
            if write {
                center := Dual{finish=255}
                finish: int
                for a in q {
                    center.p += v[a].p*0.25
                    center.cut ||= v[a].cut
                    finish += int(v[a].finish)
                }
                center.finish = u8(finish/4)
                center.n = v[q[0]].n
                v[nv] = center
                k := i
                for e,l in edges {
                    a := q[l]
                    for t in 0..<e.steps {
                        b,c := vertex_at(e,a,t),vertex_at(e,a,t+1)
                        faces[k] = {u16(nv),b,c,c}
                        k,nf = nf,nf+1
                    }
                }
                nf -= 1
            } else { nf += total-1 }
            nv += 1
        }
    }
    return nv,nf
}

@(private)
plan_rings :: proc(s: ^Field,m: ^Surface,v: []Dual,links: []Wall_Link,first: int) -> int {
    nv := first
    for &e,i in links {
        if e.sample == 0 || e.state != .Fresh { continue }
        circle,ok := wall_circle(s,m,v,links,u16(i))
        if !ok { continue }
        e.state = .Start
        j := u16(i)
        for {
            edge := &links[j]
            a := la.normalize(section(v[j].p,edge.axis)-circle.center)
            b := la.normalize(section(v[edge.next].p,edge.axis)-circle.center)
            // Normalized chord interpolation turns fastest at the midpoint.
            // Bound that rate by 2*tan(angle/2) to keep every arc in tolerance.
            rate := 2*la.length(a-b)/la.length(a+b)
            steps := max(1,arc_steps(f64(circle.r)*0.1,f64(rate),0.0075,math.PI/24))
            if nv+steps-1 > min(len(v),65535) || steps > 255 { return -1 }
            edge.steps,edge.first = u8(steps),u16(nv)
            nv += steps-1
            j = edge.next
            if j == u16(i) { break }
        }
    }
    return nv
}

// The original indexed surface remains valid under storage pressure.
// Only commit after counting both the wall strips and their cap seams.
round_bores :: proc(s: ^Field,m: ^Surface,v: []Dual,faces: [][4]u16,n,f: int,work: []Wall_Link) -> (int,int) {
    if !s.refined || len(m.edges) == 0 || n > min(len(work),65535) { return n,f }
    links := work[:n]
    nv := n
    for axis in ([3]int{2,0,1}) {
        for &e in links { if axis == 2 || e.steps == 0 { e = {} } }
        wall_links(s,m,v[:n],faces[:f],links,axis)
        nv = plan_rings(s,m,v,links,nv)
        if nv < 0 { return n,f }
    }
    if nv == n { return n,f }
    end,last := stitch(v,faces,links,nv,f,false)
    if end > min(len(v),65535) || last > len(faces) { return n,f }
    for &e,i in links {
        if e.state != .Start { continue }
        j := u16(i)
        for {
            links[j].state = .Fresh
            j = links[j].next
            if j == u16(i) { break }
        }
        circle,_ := wall_circle(s,m,v,links,u16(i))
        for {
            edge := links[j]
            a,b := v[j],v[edge.next]
            dir := la.normalize(section(a.p,e.axis)-circle.center)
            target := la.normalize(section(b.p,e.axis)-circle.center)
            x,y,z := (e.axis+1)%3,(e.axis+2)%3,e.axis
            for k in 0..<int(edge.steps) {
                t := f32(k)/f32(edge.steps)
                d := la.normalize(dir+(target-dir)*t)
                point := a
                xy := circle.center+d*circle.r
                point.p[x],point.p[y] = xy.x,xy.y
                point.p[z] = a.p[z]+(b.p[z]-a.p[z])*t
                point.n[x],point.n[y],point.n[z] = i8(-127*d.x),i8(-127*d.y),0
                point.finish = u8(f32(a.finish)+(f32(b.finish)-f32(a.finish))*t)
                v[j if k == 0 else edge.first+u16(k-1)] = point
            }
            j = edge.next
            if j == u16(i) { break }
        }
    }
    return stitch(v,faces,links,nv,f,true)
}
