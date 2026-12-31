// Local plan coordinates in metres, positive elevation up. A shell is a
// collection of editable solids. The caller owns the triangulation (including
// holes) and supplies it in the same coordinates as the closed boundary rings.
package building

import "core:math"
import "core:slice"

Point :: [2]f64
Position :: [3]f64
Role :: enum { Foundation, Wall, Floor, Roof }
Brush :: struct {
    role: Role,
    level: int,
    // Counterclockwise bottom perimeter followed by the matching top.
    vertices: []Position,
}
Plan :: struct {
    rings: [][]Point,
    triangles: [][3]Point,
    base, grade, top: f64,
    levels: int,
    thickness, slab: f64,
    // Optional mono-pitch roof plane through (anchor, top).
    anchor, slope: Point,
    canopy: bool,
}

cross :: proc(a,b:Point)->f64 {return a.x*b.y-a.y*b.x}
dot :: proc(a,b:Point)->f64 {return a.x*b.x+a.y*b.y}
unit :: proc(v:Point)->Point {return v/max(1e-12,math.sqrt(dot(v,v)))}
left :: proc(v:Point)->Point {return {-v.y,v.x}}

area :: proc(r:[]Point)->f64 {
    a:f64
    for v,i in r {a+=cross(v,r[(i+1)%len(r)])}
    return a/2
}

// Share a pair of endpoints only if removing that diagonal leaves a convex
// cell. A single convex hull over the entire footprint would fill courtyards.
join :: proc(a,b:[]Point)->[]Point {
    for v,i in a {
        u:=a[(i+1)%len(a)]
        for w,j in b {
            if w!=u || b[(j+1)%len(b)]!=v {continue}
            r:=make([]Point,len(a)+len(b)-2)
            for k in 0..<len(a)-1 {r[k]=a[(i+1+k)%len(a)]}
            for k in 0..<len(b)-1 {r[len(a)-1+k]=b[(j+1+k)%len(b)]}
            for p,k in r {
                if cross(p-r[(k+len(r)-1)%len(r)],r[(k+1)%len(r)]-p)< -1e-9 {
                    delete(r)
                    return nil
                }
            }
            return r
        }
    }
    return nil
}

cells :: proc(tris:[][3]Point)->[dynamic][]Point {
    parts:[dynamic][]Point
    for &tri in tris {
        if abs(area(tri[:]))<1e-7 {continue}
        ring:=slice.clone(tri[:])
        if area(ring)<0 {slice.reverse(ring)}
        for i:=0;i<len(parts); {
            merged:=join(parts[i],ring)
            if merged==nil {i+=1;continue}
            delete(parts[i])
            delete(ring)
            ordered_remove(&parts,i)
            ring=merged
            i=0
        }
        append(&parts,ring)
    }
    return parts
}

solid :: proc(out:^[dynamic]Brush, role:Role, level:int, r:[]Point, lo,hi:f64, p:^Plan, low_pitch,high_pitch:bool) {
    v:=make([]Position,len(r)*2)
    for pt,i in r {
        rise:=dot(pt-p.anchor,p.slope)
        a:=lo+(low_pitch?rise:0)
        b:=hi+(high_pitch?rise:0)
        if b<=a {delete(v);return}
        v[i]={pt.x,pt.y,a}
        v[i+len(r)]={pt.x,pt.y,b}
    }
    append(out,Brush{role,level,v})
}

// Shared inside corners give adjacent walls exactly the same end plane.
// Limit the inset at acute and short returns so the inside edge cannot invert.
walls :: proc(out:^[dynamic]Brush, p:^Plan, ring:[]Point, hole:bool, step:f64) {
    path:[dynamic]Point
    defer delete(path)
    for q in ring {
        if len(path)>0 && dot(q-path[len(path)-1],q-path[len(path)-1])<1e-10 {continue}
        append(&path,q)
    }
    if len(path)>1 && path[0]==path[len(path)-1] {pop(&path)}
    n:=len(path)
    if n<3 {return}
    if (area(path[:])<0)!=hole {slice.reverse(path[:])}
    inner:=make([]Point,n)
    defer delete(inner)
    for q,i in path {
        a,b:=q-path[(i+n-1)%n],path[(i+1)%n]-q
        bisector:=unit(left(unit(a))+left(unit(b)))
        max_inset:=min(3*p.thickness,0.45*math.sqrt(min(dot(a,a),dot(b,b))))
        inner[i]=q+bisector*min(max_inset,p.thickness/max(1e-8,dot(bisector,left(unit(b)))))
    }
    for a,i in path {
        j:=(i+1)%n
        r:=[4]Point{a,path[j],inner[j],inner[i]}
        if area(r[:])<1e-7 {continue}
        for k in 0..<p.levels {
            last:=k==p.levels-1
            solid(out,.Wall,k,r[:],p.grade+f64(k)*step,p.grade+f64(k+1)*step-p.slab,p,false,last)
        }
    }
}

generate :: proc(p:^Plan)->[dynamic]Brush {
    out:[dynamic]Brush
    if p.top<=p.base || p.slab<=0 || p.thickness<=0 || p.levels<1 {return out}
    step:=(p.top-p.grade)/f64(p.levels)
    if !p.canopy && (step<=p.slab || p.grade<p.base) {return out}
    parts:=cells(p.triangles)
    defer delete(parts)
    if len(parts)==0 {return out}
    for r in parts {
        defer delete(r)
        if !p.canopy {
            solid(&out,.Foundation,0,r,p.base,p.grade,p,false,false)
            for i in 1..<p.levels {
                h:=p.grade+step*f64(i)
                solid(&out,.Floor,i,r,h-p.slab,h,p,false,false)
            }
        }
        solid(&out,.Roof,p.levels,r,p.canopy?p.base:p.top-p.slab,p.top,p,true,true)
    }
    if !p.canopy {
        for ring,i in p.rings {walls(&out,p,ring,i!=0,step)}
    }
    return out
}

destroy :: proc(brushes:[dynamic]Brush) {
    for b in brushes {delete(b.vertices)}
    delete(brushes)
}
