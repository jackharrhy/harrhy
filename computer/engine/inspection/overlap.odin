// Exact tests on carved convex cells. Only the inspection scratch allocator
// is touched here. Reset it after checking one piece, regardless of map size.
package inspection

import "core:math"
import la "core:math/linalg"
import "core:slice"
import "../csg"
import "../solid"

Point :: solid.Point
Plane :: solid.Plane
EPS :: solid.EPS
Piece :: struct {
	at: int,
	cell: []f64,
	bounds: solid.Bounds,
}
Polygon :: []Point

@(private)
unpack :: proc(rest: ^[]f64) -> (Plane,Polygon) {
	f := csg.next(rest)
	return {f[1],f[2],f[3],f[4]},slice.reinterpret([]Point,f[5:])
}

@(private)
common :: proc(a,b: []f64) -> []f64 {
	if !csg.overlap(a,b) { return nil }
	out := a
	for faces := b[7:]; len(faces) > 0; {
		f,_ := unpack(&faces)
		words := make([]f64,4*len(out),context.temp_allocator)
		n := csg.clip(out,f,words)
		if n <= 0 { return nil }
		out = words[:n]
	}
	return out
}

@(private)
sides :: proc(points: Polygon, f: Plane) -> (lo,hi: f64) {
	lo,hi = math.inf_f64(1),math.inf_f64(-1)
	for p in points {
		x := solid.distance(f,p)
		lo,hi = min(x,lo),max(x,hi)
	}
	return
}

@(private)
span :: proc(cell: []f64, f: Plane) -> (lo,hi: f64) {
	lo,hi = math.inf_f64(1),math.inf_f64(-1)
	for faces := cell[7:]; len(faces) > 0; {
		_,poly := unpack(&faces)
		a,b := sides(poly,f)
		lo,hi = min(a,lo),max(b,hi)
	}
	return
}

@(private)
conflicts :: proc(a,b: []f64) -> bool {
	cell := common(a,b)
	if len(cell) == 0 { return false }
	// Flush joints have opposite normals. A shared outer plane fights
	// even when the overlap is shallower than the structural tolerance.
	for fa := a[7:]; len(fa) > 0; {
		f,_ := unpack(&fa)
		for fb := b[7:]; len(fb) > 0; {
			g,_ := unpack(&fb)
			if la.dot(f.xyz,g.xyz) <= 1-EPS*EPS || abs(f.w-g.w) >= EPS { continue }
			for faces := cell[7:]; len(faces) > 0; {
				_,p := unpack(&faces)
				lo,hi := sides(p,f)
				if lo >= -EPS && hi <= EPS { return true }
			}
		}
	}
	for src in ([2][]f64{a,b}) {
		for faces := src[7:]; len(faces) > 0; {
			f,_ := unpack(&faces)
			lo,hi := span(cell,f)
			if hi-lo <= 0.002+EPS { return false }
		}
	}
	return true
}

@(private)
clip :: proc(poly: Polygon, f: Plane) -> Polygon {
	if len(poly) == 0 { return nil }
	dst := make([]Point,len(poly)*2,context.temp_allocator)
	mask: u32
	n := csg.polygon(poly,f,dst,&mask)
	return dst[:n]
}

@(private)
peel :: proc(src: []Polygon,planes: []Plane) -> []Polygon {
	parts := make([dynamic]Polygon,0,len(src),context.temp_allocator)
	for face in src {
		p := face
		for f in planes {
			if _,hi := sides(p,f); hi <= EPS { continue }
			if outside := clip(p,-f); solid.area(outside) { append(&parts,outside) }
			p = clip(p,f)
			if !solid.area(p) { break }
		}
	}
	return parts[:]
}

@(private)
footprint :: proc(poly: Polygon) -> []Plane {
	center: Point
	for v in poly { center += v }
	center /= f64(len(poly))
	out := make([]Plane,len(poly),context.temp_allocator)
	for a,i in poly {
		n := la.cross(poly[(i+1)%len(poly)]-a,Point{0,1,0})
		f := solid.plane(n/max(math.sqrt(la.dot(n,n)),EPS),a)
		out[i] = -f if solid.distance(f,center) > 0 else f
	}
	return out
}

// Subtract on the exact face. Offsetting the plane leaves slivers at
// angled joints and produces false positives at the foot of a ramp.
@(private)
exposed :: proc(pieces: []Piece, index: int, f: Plane, p: Polygon) -> []Polygon {
	parts := make([]Polygon,1,context.temp_allocator)
	parts[0] = p
	a := pieces[index].bounds
	neighbors: for &other,j in pieces {
		if j == index || len(other.cell) == 7+int(other.cell[7]) { continue }
		b := other.bounds
		for k in 0..<3 {
			if a[1][k] < b[0][k]-EPS || a[0][k] > b[1][k]+EPS { continue neighbors }
		}
		if _,hi := span(other.cell,f); hi <= EPS { continue }
		planes := make([dynamic]Plane,0,6,context.temp_allocator)
		for faces := other.cell[7:]; len(faces) > 0; {
			g,_ := unpack(&faces)
			if lo,_ := sides(p,g); lo > EPS { continue neighbors }
			append(&planes,g)
		}
		parts = peel(parts,planes[:])
		if len(parts) == 0 { break }
	}
	return parts
}
