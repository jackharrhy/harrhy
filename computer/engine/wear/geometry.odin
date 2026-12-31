// Derive wear sources from the triangles left after CSG. A chart boundary,
// an atlas split or a triangle diagonal is never a wear source on its own.
package wear

import "core:math/linalg"
import "core:slice"

Vec :: [3]f32
Key :: [2]u32 // brush and finish
Triangle :: struct {
    p: [3]Vec,
    n, lo, hi: Vec,
    key: Key,
}
Feature :: enum { Edge, Contact, Foot }
Seam :: struct {
    key: Key,
    a, delta: Vec,
    inverse: f32,
    kind: Feature,
    packed: u32,
}
EPS :: 0.0005

triangle :: proc(p: [3]Vec, n: Vec, key: Key) -> Triangle {
    lo,hi:=p[0],p[0]
    for i in 0..<3 {
        lo[i]=min(lo[i],p[1][i],p[2][i])
        hi[i]=max(hi[i],p[1][i],p[2][i])
    }
    return {p,n,lo,hi,key}
}

// Intersect a triangle with the other face's plane. Project both intervals
// onto the same line so partial edges and T junctions work too.
section :: proc(t, other: ^Triangle, axis: Vec) -> (lo, hi: f32, positive: bool) {
    lo, hi = max(f32), -max(f32)
    d: [3]f32
    for p,i in t.p {
        h := linalg.dot(p-other.p[0],other.n)
        d[i] = h if abs(h)>EPS else 0
        positive = positive || d[i]>0
    }
    for a,i in t.p {
        j := (i+1)%3
        p := a
        if d[i]!=0 {
            if d[i]*d[j]>=0 { continue }
            p += (t.p[j]-a)*(d[i]/(d[i]-d[j]))
        }
        x := linalg.dot(p-other.p[0],axis)
        lo,hi = min(lo,x),max(hi,x)
    }
    return
}

junction :: proc(a,b: ^Triangle) -> (start,end: Vec, contact,ok: bool) {
    if a.lo.x>b.hi.x+EPS || b.lo.x>a.hi.x+EPS ||
       a.lo.y>b.hi.y+EPS || b.lo.y>a.hi.y+EPS ||
       a.lo.z>b.hi.z+EPS || b.lo.z>a.hi.z+EPS { return }
    // Treat a sequence of shallow bevels as one continuous surface.
    if abs(linalg.dot(a.n,b.n))>0.8660254 { return }
    axis := linalg.normalize(linalg.cross(a.n,b.n))
    u,v,front_a := section(a,b,axis)
    if v-u<=EPS { return }
    x,y,front_b := section(b,a,axis)
    offset := linalg.dot(a.p[0]-b.p[0],axis)
    lo,hi := max(u,x+offset),min(v,y+offset)
    if hi-lo<=EPS { return }
    across := linalg.cross(axis,b.n)
    origin := b.p[0]+across*(linalg.dot(a.p[0]-b.p[0],a.n)/linalg.dot(across,a.n))
    return origin+axis*lo,origin+axis*hi,front_a || front_b,true
}

before :: proc(a,b: Triangle) -> bool { return a.lo.x<b.lo.x }

// Count first, then write into the caller's scratch arena.
collect :: proc(tris: []Triangle, out: []Seam) -> int {
    if out==nil { slice.sort_by(tris,before) }
    return collect_range(tris,0,len(tris),out)
}

// Each candidate pair belongs to its first triangle in sweep order.
collect_range :: proc(tris: []Triangle, first,last:int, out: []Seam) -> int {
    count := 0
    for i in first..<last {
        a := &tris[i]
        for &b in tris[i+1:] {
            if b.lo.x>a.hi.x+EPS { break }
            if a.key=={} && b.key=={} { continue }
            p,q,contact,ok := junction(a,&b)
            if !ok { continue }
            for face,j in ([2]^Triangle{a,&b}) {
                if face.key=={} { continue }
                if count<len(out) {
                    other := &b if j==0 else a
                    kind: Feature = .Edge
                    if contact {
                        kind = .Contact
                        if other.n.y>0.8660254 && abs(face.n.y)<0.8660254 { kind = .Foot }
                    }
                    out[count] = {face.key,p,q-p,1/linalg.dot(q-p,q-p),kind,0}
                }
                count+=1
            }
        }
    }
    return count
}

distance_sq :: #force_inline proc(s: ^Seam, p: Vec) -> f32 {
    v:=p-s.a
    diff:=v-s.delta*clamp(linalg.dot(v,s.delta)*s.inverse,0,1)
    return linalg.dot(diff,diff)
}
