// The regular field is the interactive preview. Keep the actual actuator
// strokes too. A finished cell can then be sampled between its eight nodes
// even if its corners never changed sign.
package csg

import "core:math"
import la "core:math/linalg"

Stroke :: struct {
    start: [3]f32,
    tool: Sweep,
    spacing: f32,
}

@(private)
retain_sweep :: proc(s: ^Field,a,b: [3]f32,w: Sweep) -> bool {
    if len(s.history) == 0 && !s.lost { return false }
    half := cast([3]f32)s.size*0.5
    for x,k in half.xy {
        if min(a[k],b[k]) >= x+w.r || max(a[k],b[k]) <= -x-w.r { return false }
    }
    if w.tool == .Sphere && (min(a.z,b.z) >= w.r || max(a.z,b.z) <= -2*half.z-w.r) { return false }
    // A stationary spindle and repeated encoder reports add no new volume.
    if s.used > 0 {
        last := s.history[s.used-1]
        if w.r == last.tool.r && w.tool == last.tool.tool &&
           ((last.start+last.tool.delta == a && a == b) || (last.start == a && last.tool.delta == w.delta)) {
            return false
        }
    }
    // Above the half diagonal, a vertical cutter always reaches a node
    // in the XY plane. Below it even a full through-cut can be invisible.
    reach := la.length(s.pitch.xy)*0.5
    spacing: f32
    if w.tool == .Sphere || w.r <= reach {
        // For radius R and a short chord L, sagitta is about L²/(8R).
        // Target 0.25 encoder units (0.025 mm), also bounding tiny tools by radius.
        spacing = min(w.r*0.45,math.sqrt(2*w.r))
        if w.tool == .Flat && w.delta.z == 0 && la.length(w.delta) > 2*w.r { spacing = w.r*0.85 }
    }
    // A wide skim still crosses the vertical edges even if it removes
    // no nodes. trace_edges already measures its depth on the preview.
    s.detail ||= spacing > 0
    if w.tool == .Flat && min(a.z,b.z) < 0 && -min(a.z,b.z) < s.pitch.z*0.5 {
        // If the job needs an octree, sample the shoulders of this skim
        // too. Depth comes from the crossing solve, independent of pitch.
        spacing = min(w.r*0.45,max(s.pitch.x,s.pitch.y,s.pitch.z)*0.25)
    }
    if s.used == len(s.history) { s.lost = true; return false }
    s.history[s.used] = {a,w,spacing}
    s.used += 1
    return spacing > 0
}

@(private)
composite :: proc(s: ^Field, p: [3]f32, strokes: []Stroke) -> (f32,[3]f32) {
    half := cast([3]f32)s.size*0.5
    q := p+[3]f32{0,0,half.z}
    k := 0
    d := abs(q.x)-half.x
    for i in 1..<3 {
        v := abs(q[i])-half[i]
        if v > d { k,d = i,v }
    }
    n: [3]f32
    n[k] = 1 if q[k] > 0 else -1
    for &stroke in strokes {
        h,g := evaluate(&stroke.tool,p-stroke.start)
        if -h > d { d,n = -h,-g }
    }
    return d,n
}

// The base cell address is its lower node index. Only split cells own
// children. The disjoint sets connect material across coarse/fine faces.
Octant :: struct {
    child: u32,
    parent: u32,
    vertex: u16,
    mask: u8,
    label: u32,
    weight,mass: f32,
}

Finished :: struct {
    vertices: []Dual,
    faces: [][4]u16,
    pieces,main: u32,
    cells: int,
}

@(private)
Tree :: struct {
    field: ^Field,
    cells: []Octant,
    vertices: []Dual,
    faces: [][4]u16,
    used,n,f: int,
    scale: f32,
}

// Integer addresses make coarse/fine neighbours independent of floating
// point rounding. The deepest subdivision is below one encoder step for
// the entire signed 16-bit travel range.
@(private)
UNIT :: 1<<16

@(private)
oct_corner :: proc(i: int) -> [3]int {
    return {i&1,(i>>1)&1,(i>>2)&1}
}

@(private)
position :: proc(s: ^Field, p: [3]int) -> [3]f32 {
    base := p/UNIT
    origin := at_node(s,base)
    step := s.pitch
    for line,k in s.lines {
        if len(line) > 0 && base[k]+1 < len(line) { step[k] = line[base[k]+1]-origin[k] }
    }
    return origin+step*(cast([3]f32)(p%UNIT)/UNIT)
}

// Evaluate Hermite samples on the actual tool envelope. Bisection always
// starts in material and exits into air, including stock/cutter creases.
@(private)
fine_vertex :: proc(t: ^Tree,origin,extent: [3]f32,mask: u8,local: []Stroke) -> Dual {
    planes: [12]Hermite
    count := 0
    sum,normal: [3]f32
    for axis in 0..<3 {
        bit := 1<<uint(axis)
        for j in 0..<8 {
            if j&bit != 0 || (mask>>uint(j) ~ mask>>uint(j+bit))&1 == 0 { continue }
            p := cast([3]f32)oct_corner(j)*extent
            lo,hi := f32(0),extent[axis]
            if mask>>uint(j)&1 == 0 { lo,hi = hi,lo }
            n: [3]f32
            for _ in 0..<11 {
                p[axis] = (lo+hi)*0.5
                d,g := composite(t.field,origin+p,local)
                if d < 0 { lo = p[axis] } else { hi = p[axis] }
                n = g
            }
            p[axis] = (lo+hi)*0.5
            planes[count] = {p,n}
            count += 1
            sum += p
            normal += n
        }
    }
    center := sum/f32(count)
    q := solve(planes[:count],center,extent)
    // Balance the tangent intersection and chord offset in the measured
    // normal direction, including walls which do not follow a stock axis.
    if la.dot(normal,normal) < 1e-6 { normal = planes[0].n }
    normal = la.normalize(normal)
    smooth := true
    for h in planes[:count] { smooth &&= la.dot(normal,h.n) > 0.85 }
    if smooth {
        d,g := composite(t.field,origin+q,local)
        for x,k in q { q[k] = clamp(x-d*g[k],0,extent[k]) }
    }
    return {origin+q,cast([3]i8)(127*normal),255,{cut=true}}
}

@(private)
ambiguous_cell :: proc(s: ^Field,base: [3]int,width: int,mask: u8,local: []Stroke) -> bool {
    // Four transitions on the same face would give the dual edge four
    // incident polygons. Both cells see the same checkerboard and split.
    for axis in 0..<3 {
        bit := 1<<uint(axis)
        u := 1<<uint((axis+1)%3)
        v := 1<<uint((axis+2)%3)
        for side in 0..<2 {
            face := mask>>uint(side*bit)
            a := face&1
            if a == (face>>uint(u+v))&1 && a != (face>>uint(u))&1 && a != (face>>uint(v))&1 { return true }
        }
        // A finer neighbour can see two crossings of a tangent edge
        // even when its endpoints agree. Test the shared midpoint.
        if width == 1 { continue }
        for k in 0..<8 {
            if k&bit != 0 || (mask>>uint(k))&1 == 0 || (mask>>uint(k+bit))&1 == 0 { continue }
            p := base+oct_corner(k)*width
            p[axis] += width/2
            d,_ := composite(s,position(s,p),local)
            if d >= 0 { return true }
        }
    }
    return false
}

@(private)
subdivide :: proc(t: ^Tree,id: int,base: [3]int,width: int,local: []Stroke) -> bool {
    cell := &t.cells[id]
    cell^ = Octant{parent=u32(id)}
    origin := position(t.field,base)
    extent := position(t.field,base+width)-origin
    mid := origin+extent*0.5
    radius := la.length(extent)*0.5
    split := false
    stock,_ := composite(t.field,mid,nil)
    if stock > radius { return true }
    for &stroke in local {
        d,_ := evaluate(&stroke.tool,mid-stroke.start)
        if d < -radius { return true }
        spacing := stroke.spacing*t.scale
        // A lip combines the stock face and curved wall in one cell.
        // Give that intersection one more level without refining the shaft.
        if stroke.tool.tool == .Sphere && abs(stock) <= la.length(t.field.pitch) { spacing *= 0.5 }
        if spacing > 0 && d <= radius && max(extent.x,extent.y,extent.z) > spacing {
            split = true
        }
    }
    if !split || width == 1 {
        for k in 0..<8 {
            p := position(t.field,base+oct_corner(k)*width)
            d,_ := composite(t.field,p,local)
            h := f32(width)/UNIT
            if d < 0 { cell.mask |= 1<<uint(k); cell.weight += h*h*h/8 }
        }
        if cell.mask != 0 && ambiguous_cell(t.field,base,width,cell.mask,local) {
            if width == 1 { return false }
            split = true
        }
    }
    if split && width > 1 {
        first := t.used
        if first+8 > len(t.cells) { return false }
        t.used += 8
        cell.child = u32(first)
        return true
    }
    if cell.mask != 0 && cell.mask != 255 {
        if t.n >= min(65535,len(t.vertices)) { return false }
        t.vertices[t.n] = fine_vertex(t,origin,extent,cell.mask,local)
        t.n += 1
        cell.vertex = u16(t.n)
    }
    return true
}

// Return the leaf containing the unit subcell at p. The stock halo keeps
// all sign-changing edges and their four incident cells inside the field.
@(private)
locate :: proc(t: ^Tree,p: [3]int) -> (int,int) {
    root := p/UNIT
    id := root.x+root.y*t.field.stride.y+root.z*t.field.stride.z
    h := UNIT
    for t.cells[id].child != 0 {
        h /= 2
        k := (p/h)%2
        id = int(t.cells[id].child)+k.x+2*k.y+4*k.z
    }
    return id,h
}

@(private)
leader :: proc(t: ^Tree,id: int) -> int {
    i := id
    for int(t.cells[i].parent) != i {
        t.cells[i].parent = t.cells[t.cells[i].parent].parent
        i = int(t.cells[i].parent)
    }
    return i
}

@(private)
join_material :: proc(t: ^Tree,id: int,base: [3]int,width: int) {
    mask := t.cells[id].mask
    if mask == 0 { return }
    for axis in 0..<3 {
        // A shared negative corner is evidence of contact across a face.
        // Let the smaller neighbour supply corner samples at a transition.
        for sign in 0..<2 {
            bit := 1<<uint(axis)
            for j in 0..<8 {
                if j&bit != sign*bit || mask>>uint(j)&1 == 0 { continue }
                p := base+oct_corner(j)*(width-1)
                p[axis] += 2*sign-1
                other,h := locate(t,p)
                if h >= width && t.cells[other].mask != 0 {
                    a,b := leader(t,id),leader(t,other)
                    if a != b { t.cells[max(a,b)].parent = u32(min(a,b)) }
                }
                break
            }
        }
    }
}

// Only the first incident leaf at the finest resolution emits an edge.
// Two quadrants can belong to one larger cell. Collapse that pair into
// one corner to bridge the transition without a crack or a T junction.
@(private)
connect :: proc(t: ^Tree,id: int,base: [3]int,width: int) -> bool {
    c := t.cells[id]

    join_material(t,id,base,width)
    if c.vertex == 0 { return true }
    for axis in 0..<3 {
        bit := 1<<uint(axis)
        u,w := (axis+1)%3,(axis+2)%3
        edges: for j in 0..<8 {
            if j&bit != 0 || (c.mask>>uint(j) ~ c.mask>>uint(j+bit))&1 == 0 { continue }
            p := base+oct_corner(j)*width
            p[axis] += width/2
            q: [4]u16
            owner,n := -1,0
            for quadrant in 0..<4 {
                other,h := locate(t,p)
                if h < width { continue edges }
                if h == width && owner < 0 { owner = other }
                v := t.cells[other].vertex
                if n == 0 || q[n-1] != v { q[n] = v; n += 1 }
                if quadrant%2 == 0 { p[u] += quadrant-1 } else { p[w] += quadrant-2 }
            }
            if owner != id { continue }
            if q[n-1] == q[0] { n -= 1 }
            if n < 3 || t.f == len(t.faces) { return false }
            for v in q[:n] { if v == 0 { return false } }
            if c.mask>>uint(j)&1 == 0 { q[1],q[n-1] = q[n-1],q[1] }
            if n == 3 { q[3] = q[2] }
            t.faces[t.f] = q-1
            t.f += 1
        }
    }
    return true
}

// Mark roots using each cutter's extent. A swept sphere can traverse a
// whole billet diagonally. Only its narrow surface band needs descendants.
@(private)
mark_roots :: proc(t: ^Tree,stroke: ^Stroke) -> int {
    s := t.field
    if stroke.spacing <= 0 { return 1 }
    a,b := stroke.start,stroke.start+stroke.tool.delta
    lo,hi: [3]int
    for _,k in s.pitch {
        r := stroke.tool.r
        lo[k] = max(0,int(math.floor(grid_index(s,k,min(a[k],b[k])-r)))-1)
        hi[k] = min(s.dim[k]-1,int(math.ceil(grid_index(s,k,max(a[k],b[k])+r)))+1)
    }
    if stroke.tool.tool != .Sphere { hi.z = s.dim.z-1 }
    for z in lo.z..<hi.z {
        for y in lo.y..<hi.y {
            for x in lo.x..<hi.x {
                i := [3]int{x,y,z}
                l,h := at_node(s,i),at_node(s,i+1)
                d,_ := evaluate(&stroke.tool,(l+h)*0.5-a)
                if abs(d) <= la.length(h-l)*0.5 {
                    t.cells[x+y*s.stride.y+z*s.stride.z].mask = 1
                }
            }
        }
    }
    return max(1,hi.x-lo.x)*max(1,hi.y-lo.y)*max(1,hi.z-lo.z)
}

// The synchronous compiler drains the same walk that the game advances
// over several frames. Only the final phase publishes part labels.
Walk :: struct {
    tree: Tree,
    surface: ^Surface,
    local: []Stroke,
    count, cursor,top: int,
    phase: enum { Mark, Sample, Connect, Label, Check },
    // Depth first, seven pending siblings per subdivision.
    stack: [1+7*16]struct { id: int, base: [3]int, width: int },
    result: Finished,
    largest: f32,
}

begin_walk :: proc(job: ^Walk,s: ^Field,m: ^Surface,cells: []Octant,local: []Stroke,
                   vertices: []Dual,faces: [][4]u16,scale: f32 = 1) -> bool {
    if s.lost || !s.detail || !s.refined || len(cells) < len(s.nodes) || len(local) < s.used || scale < 1 { return false }
    if !update(s,m) { return false }
    job^ = Walk{tree=Tree{s,cells,vertices,faces,len(s.nodes),0,0,scale},surface=m,local=local}
    for &c in cells[:len(s.nodes)] { c = {} }
    return true
}

@(private)
base_cell :: proc(job: ^Walk,id: int) -> bool {
    t,m := &job.tree,job.surface
    s,c := t.field,&t.cells[id]
    c.parent = u32(id)
    if slot := m.cells[id]; slot != 0 {
        if t.n >= min(65535,len(t.vertices)) { return false }
        t.vertices[t.n] = m.vertices[slot-1]
        t.n += 1
        c.vertex = u16(t.n)
        for j in 0..<8 {
            p := oct_corner(j)
            if s.nodes[id+p.x+p.y*s.stride.y+p.z*s.stride.z].d < 0 { c.mask |= 1<<uint(j); c.weight += 0.125 }
        }
    } else if s.nodes[id].d < 0 { c.mask,c.weight = 255,1 }
    return true
}

Progress :: enum { More, Done, Short }

// Charge the expensive iterations (tool tests, crossing solves and leaf
// neighbours) separately from the nearly free uniform interior cells.
advance :: proc(job: ^Walk,work: int) -> Progress {
    t := &job.tree
    s := t.field
    left := work
    for left > 0 {
        switch job.phase {
        case .Mark:
            if job.cursor == s.used { job.phase,job.cursor = .Sample,0; continue }
            left -= mark_roots(t,&s.history[job.cursor])*4
            job.cursor += 1
        case .Sample,.Connect:
            if job.top == 0 {
                if job.cursor == len(s.nodes) {
                    job.phase = .Connect if job.phase == .Sample else .Label
                    job.cursor = 0
                    continue
                }
                id := job.cursor
                job.cursor += 1
                left -= 1
                index := [3]int{id%s.dim.x,(id/s.dim.x)%s.dim.y,id/s.stride.z}
                if index.x+1 == s.dim.x || index.y+1 == s.dim.y || index.z+1 == s.dim.z { continue }
                if job.phase == .Sample {
                    if t.cells[id].mask == 0 {
                        if !base_cell(job,id) { return .Short }
                        continue
                    }
                    l,h := at_node(s,index),at_node(s,index+1)
                    center,reach := (l+h)*0.5,la.length(h-l)*0.5
                    job.count = 0
                    for &stroke in s.history[:s.used] {
                        d,_ := evaluate(&stroke.tool,center-stroke.start)
                        if d <= reach { job.local[job.count] = stroke; job.count += 1 }
                    }
                    left -= s.used
                }
                job.stack[0] = {id,index*UNIT,UNIT}
                job.top = 1
            }
            job.top -= 1
            node := job.stack[job.top]
            c := &t.cells[node.id]
            if job.phase == .Sample {
                if !subdivide(t,node.id,node.base,node.width,job.local[:job.count]) { return .Short }
                left -= (1+job.count)*(80 if c.vertex != 0 else 10)
            } else if c.child == 0 {
                if !connect(t,node.id,node.base,node.width) { return .Short }
                left -= 24 if c.vertex != 0 else 5
            }
            if c.child != 0 {
                half := node.width/2
                for k in 0..<8 {
                    job.stack[job.top] = {int(c.child)+k,node.base+oct_corner(k)*half,half}
                    job.top += 1
                }
            }
        case .Label:
            // Count material in base-cell units. A finely sampled chip
            // cannot become the main workpiece merely by vertex count.
            result := &job.result
            if job.cursor == t.used {
                if t.f == 0 { return .Short }
                job.phase,job.cursor = .Check,0
                continue
            }
            i := job.cursor
            job.cursor += 1
            left -= 1
            c := &t.cells[i]
            if c.child != 0 || c.mask == 0 { continue }
            root := &t.cells[leader(t,i)]
            if root.label == 0 { result.pieces += 1; root.label = result.pieces }
            root.mass += c.weight
            if root.mass > job.largest { result.main,job.largest = root.label,root.mass }
            if c.vertex != 0 { t.vertices[c.vertex-1].cell = root.label }
        case .Check:
            // Each part gets its own vertex remap. A face spanning two
            // labels would refer to unrelated vertices after separation.
            if job.cursor == t.f {
                job.result.vertices,job.result.faces,job.result.cells = t.vertices[:t.n],t.faces[:t.f],t.used
                return .Done
            }
            q := t.faces[job.cursor]
            for v in q[1:] {
                if t.vertices[v].cell != t.vertices[q[0]].cell { return .Short }
            }
            job.cursor += 1
            left -= 1
        }
    }
    return .More
}

adaptive :: proc(s: ^Field,m: ^Surface,cells: []Octant,local: []Stroke,vertices: []Dual,faces: [][4]u16) -> (Finished,bool) {
    walk: Walk
    if !begin_walk(&walk,s,m,cells,local,vertices,faces) { return {},false }
    for {
        switch advance(&walk,65536) {
        case .More:
        case .Short: return {},false
        case .Done: return walk.result,true
        }
    }
}
