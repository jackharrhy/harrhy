// The mill works in encoder units. XY is the bed, Z=0 is the top.
// One halo on each side keeps the entire closed surface inside the grid.
package csg

import "core:math"
import la "core:math/linalg"

Profile :: enum { Flat, Ball, Drill, Sphere, Chamfer }

Sample :: struct {
    d: f32,
    n: [3]i8,
    cut: bool,
}

Field :: struct {
    size, dim, stride: [3]int,
    first, pitch: [3]f32,
    lines: [2][]f32, // Optional factory XY sample coordinates, including the halo.
    refined, fresh: bool,
    removed_volume: f64,
    nodes: []Sample,
    lo, hi: [3]int,
    removed: int,
    // Caller-owned history for exact queries and local refinement at release.
    history: []Stroke,
    used: int,
    detail, lost: bool,
}

field :: proc(storage: []Sample, size: [3]int, radius: f32) -> Field {
    if min(size.x,size.y,size.z) <= 0 || radius <= 0 || len(storage) < 216 { return {} }
    s := Field{size=size}
    extent := cast([3]f32)size
    h := max(radius/2, max(extent.x,extent.y,extent.z)/f32(len(storage)))
    for {
        for v,k in extent { s.dim[k] = max(2,int(math.ceil(v/h)))+4 }
        if f64(s.dim.x)*f64(s.dim.y)*f64(s.dim.z) <= f64(len(storage)) { break }
        h *= 1.05
    }
    s.stride = {1,s.dim.x,s.dim.x*s.dim.y}
    s.pitch = extent/cast([3]f32)(s.dim-4)
    s.first = -extent*[3]f32{0.5,0.5,1}-1.5*s.pitch
    s.nodes = storage[:s.stride.z*s.dim.z]
    blank(&s)
    return s
}

@(private)
at_node :: proc(s: ^Field,i: [3]int) -> [3]f32 {
    p := s.first+cast([3]f32)i*s.pitch
    for line,k in s.lines {
        if len(line) != 0 { p[k] = line[i[k]] }
    }
    return p
}

// The inverse map is also used for cutter bounds and inspection.
@(private)
grid_index :: proc(s: ^Field,k: int,x: f32) -> f32 {
    if k == 2 || len(s.lines[k]) == 0 { return (x-s.first[k])/s.pitch[k] }
    line := s.lines[k]
    lo,hi := 0,len(line)-1
    for hi-lo > 1 {
        mid := (lo+hi)/2
        if line[mid] <= x { lo = mid } else { hi = mid }
    }
    return f32(lo)+(x-line[lo])/(line[hi]-line[lo])
}

blank :: proc(s: ^Field) {
    s.refined,s.fresh = false,true
    s.used,s.detail,s.lost = 0,false,false
    half := cast([3]f32)s.size*0.5
    s.removed,s.removed_volume = 0,0
    s.lo,s.hi = {},s.dim-1
    for z in 0..<s.dim.z {
        for y in 0..<s.dim.y {
            for x in 0..<s.dim.x {
                p := at_node(s,{x,y,z})+[3]f32{0,0,half.z}
                v := [3]f32{abs(p.x),abs(p.y),abs(p.z)}-half
                k := 0
                if v.y > v.x { k = 1 }
                if v.z > v[k] { k = 2 }
                a := &s.nodes[x+y*s.dim.x+z*s.stride.z]
                a^ = Sample{d=v[k]}
                a.n[k] = 127 if p[k] > 0 else -127
            }
        }
    }
}

// The signed distance and gradient must describe the same tool surface.
// Drill uses a 118 degree included angle, chamfer a 45 degree flank.
@(private)
cutter :: proc(p: [3]f32, r: f32, tool: Profile) -> (f32,[3]f32) {
    if tool == .Sphere || tool == .Ball && p.z < r {
        q := p
        if tool == .Ball { q.z -= r }
        d := math.sqrt(la.dot(q,q))
        return d-r,q/max(d,1e-6)
    }
    radial := math.sqrt(p.x*p.x+p.y*p.y)
    side := [3]f32{p.x,p.y,0}/max(radial,1e-6)
    d := radial-r
    down := [3]f32{0,0,-1}
    switch tool {
    case .Flat:
        if -p.z > d { return -p.z,down }
    case .Drill:
        slope := radial*0.515038-p.z*0.857167
        if slope > d { return slope,side*0.515038+down*0.857167 }
    case .Chamfer:
        slope := (radial-min(2,r*0.15)-p.z)*0.707107
        if -p.z >= max(d,slope) { return -p.z,down }
        if slope > d { return slope,(side+down)*0.707107 }
    case .Ball,.Sphere:
    }
    return d,side
}

@(private)
Sweep :: struct {
    delta, direction: [3]f32,
    inv, r: f32,
    tool: Profile,
    steps: int,
}

// A ball nose is the union of a ball swept in XYZ and the cylindrical
// shank swept in XY. Project onto both for a continuous inclined feed.
@(private)
evaluate :: proc(w: ^Sweep, p: [3]f32) -> (f32,[3]f32) {
    t := clamp(la.dot(w.direction,p)*w.inv,0,1)
    if w.tool != .Sphere && w.direction.xy == {} && w.delta.z < 0 { t = 1 }
    d,n := cutter(p-t*w.delta,w.r,w.tool)
    if w.steps > 0 && w.tool == .Ball {
        center := p-[3]f32{0,0,w.r}
        h := clamp(la.dot(center,w.delta)/la.dot(w.delta,w.delta),0,1)
        dist,g := cutter(center-h*w.delta,w.r,.Sphere)
        if dist < d { return dist,g }
    } else if w.steps > 0 {
        for j in 0..=w.steps {
            h,g := cutter(p-w.delta*(f32(j)/f32(w.steps)),w.r,w.tool)
            if h < d { d,n = h,g }
        }
    }
    return d,n
}

cut :: proc(s: ^Field, a,b: [3]f32, r: f32, tool := Profile.Flat, surface: ^Surface = nil, defer_vertices := false) -> bool {
    if len(s.nodes) == 0 || r <= 0 || min(a.z,b.z) >= 0 && tool != .Sphere { return false }
    lo,hi: [3]int
    for _,k in s.pitch {
        reach := r if k < 2 || tool == .Sphere else f32(0)
        lo[k] = max(0,int(math.floor(grid_index(s,k,min(a[k],b[k])-reach)))-1)
        hi[k] = min(s.dim[k],int(math.ceil(grid_index(s,k,max(a[k],b[k])+reach)))+2)
    }
    if tool != .Sphere { hi.z = s.dim.z }
    delta := b-a
    direction := delta
    if tool != .Sphere { direction.z = 0 }
    inv := 1/max(la.dot(direction,direction),1e-8)
    slope := tool != .Sphere && delta.z != 0 && (delta.x != 0 || delta.y != 0)
    steps := max(1,int(math.ceil(2*abs(delta.z)/s.pitch.z))) if slope else 0
    w := Sweep{delta,direction,inv,r,tool,steps}
    recorded := retain_sweep(s,a,b,w)
    changed := false
    for z in lo.z..<hi.z {
        for y in lo.y..<hi.y {
            for x in lo.x..<hi.x {
                i := [3]int{x,y,z}
                node := &s.nodes[x+y*s.dim.x+z*s.stride.z]
                p := at_node(s,i)-a
                d,n := evaluate(&w,p)
                if -d <= node.d { continue }
                if node.d < 0 && d <= 0 {
                    s.removed += 1
                    cell := s.pitch
                    for line,k in s.lines {
                        if len(line) > 0 { cell[k] = (line[i[k]+1]-line[i[k]-1])*0.5 }
                    }
                    s.removed_volume += f64(cell.x*cell.y*cell.z)
                }
                node^ = Sample{d= -d,n=cast([3]i8)(-127*n),cut=true}
                for v,k in i {
                    s.lo[k] = min(s.lo[k],max(0,v-1))
                    s.hi[k] = max(s.hi[k],min(s.dim[k]-1,v+1))
                }
                changed = true
            }
        }
    }
    if surface != nil && len(surface.edges) != 0 && update(s,surface,defer_vertices && !s.refined) {
        trace_edges(s,surface,&w,a,lo,hi)
    }
    return changed || recorded
}
