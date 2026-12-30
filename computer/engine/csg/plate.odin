// Tessellate an axial drawing in machine coordinates (0.1 mm). Split the
// profiles at crossings first. Each visible edge bounds two planar faces
// and exactly one wall, even where a drill opens into a pocket.
package csg

import "core:math"
import la "core:math/linalg"
import "core:slice"

Recess :: struct {
	center, half: [2]f64,
	radius, depth: f64,
}

Plate_Face :: struct { p, n: [4]Point }

@(private)
Rim :: struct {
	a, b: [2]f64,
	na, nb: [2]f64,
}
@(private)
Outline :: struct {
	edges: []Rim,
	depth: f64,
}

// Bound both the change of tangent (15 degrees) and the sagitta
// (0.03 mm) before encoder rounding. Share it with the CAM path.
arc_steps :: proc(radius_mm, radians: f64, sagitta_mm: f64 = 0.03, max_turn: f64 = math.PI/12) -> int {
	if radius_mm <= 0 || radians == 0 { return 0 }
	step := min(max_turn, 2*math.acos(max(0,1-sagitta_mm/radius_mm)))
	return int(math.ceil(abs(radians)/step))
}

@(private)
outline :: proc(c: Recess) -> Outline {
	r := clamp(c.radius, 0, min(c.half.x, c.half.y))
	n := arc_steps(r*0.1,math.PI/2)
	edges := make([dynamic]Rim, 0, 4*(n+1))
	corners := [4][2]f64{{1,1},{-1,1},{-1,-1},{1,-1}}
	for corner, k in corners {
		dir := [2]f64{corner.x,0} if k%2 == 0 else [2]f64{0,corner.y}
		perp := [2]f64{-dir.y,dir.x}
		center := c.center + corner*(c.half-r)
		start := center + dir*r
		prev := c.center + corners[(k+3)%4]*(c.half-r) + dir*r
		if prev != start { append(&edges, Rim{prev,start,dir,dir}) }
		normal := dir
		for i in 1..=n {
			angle := math.PI*0.5*f64(i)/f64(n)
			next := perp if i == n else dir*math.cos(angle)+perp*math.sin(angle)
			end := center+next*r
			append(&edges, Rim{start,end,normal,next})
			start,normal = end,next
		}
	}
	return {edges[:],c.depth}
}

@(private)
det2 :: proc(a,b: [2]f64) -> f64 { return a.x*b.y-a.y*b.x }

@(private)
covers :: proc(loop: Outline, p: [2]f64) -> bool {
	for edge in loop.edges {
		if det2(edge.b-edge.a,p-edge.a) < 0 { return false }
	}
	return true
}

@(private)
height_at :: proc(loops: []Outline, p: [2]f64) -> f64 {
	if !covers(loops[0],p) { return loops[0].depth }
	z := f64(0)
	for cut in loops[1:] {
		if cut.depth > z && covers(cut,p) { z = cut.depth }
	}
	return min(z,loops[0].depth)
}

@(private)
at_depth :: proc(p: [2]f64, d: f64) -> Point { return {p.x,p.y,-d} }

@(private)
strip :: proc(faces: ^[dynamic]Plate_Face, a,b,c,d,na,nb: Point) {
	append(faces,Plate_Face{{a,b,c,d},{na,nb,nb,na}})
}

@(private)
wall :: proc(faces: ^[dynamic]Plate_Face, edge: Rim, lhs,rhs,bevel: f64) {
	left,right := lhs,rhs
	a,b := edge.a,edge.b
	u,v := edge.na,edge.nb
	if bevel > 0 {
		// The stock outline describes the inset at both planar caps.
		x,y := a+u*bevel,b+v*bevel
		for sign in ([2]f64{1,-1}) {
			z := f64(0) if sign > 0 else right
			strip(faces,at_depth(a,z),at_depth(b,z),at_depth(y,z+sign*bevel),at_depth(x,z+sign*bevel),
			      la.normalize(Point{u.x,u.y,sign}),la.normalize(Point{v.x,v.y,sign}))
		}
		a,b = x,y
		left,right = bevel,right-bevel
	}
	if left > right { u,v = -u,-v }
	strip(faces,at_depth(a,left),at_depth(b,left),at_depth(b,right),at_depth(a,right),
	      {u.x,u.y,0},{v.x,v.y,0})
}

@(private)
Boundary :: struct { a,b: [2]f64, z: f64 }

// Within a band the boundaries cannot cross. Pair them by parity so
// islands, open slots and holes share the same cap triangulation.
@(private)
fill :: proc(faces: ^[dynamic]Plate_Face, edges: []Boundary, bottom: f64) {
	z := edges[0].z
	normal := Point{0,0,-1} if z == bottom else Point{0,0,1}
	rows := make([dynamic]f64,0,2*len(edges))
	defer delete(rows)
	for e in edges { append(&rows,e.a.y,e.b.y) }
	slice.sort(rows[:])
	Span :: struct { a,b: Point, mid: f64 }
	spans := make([dynamic]Span,0,len(edges))
	defer delete(spans)
	for hi,i in rows[1:] {
		lo := rows[i]
		if hi-lo < EPS { continue }
		clear(&spans)
		y := (lo+hi)/2
		for e in edges {
			if (e.a.y < y) == (e.b.y < y) { continue }
			dx := (e.b.x-e.a.x)/(e.b.y-e.a.y)
			a := e.a.x+dx*(lo-e.a.y)
			b := e.a.x+dx*(hi-e.a.y)
			append(&spans,Span{{a,lo,-z},{b,hi,-z},(a+b)/2})
		}
		slice.sort_by(spans[:],proc(a,b: Span)->bool { return a.mid < b.mid })
		for k := 1; k < len(spans); k += 2 {
			a,b := spans[k-1],spans[k]
			if b.mid-a.mid > EPS { strip(faces,a.a,b.a,b.b,a.b,normal,normal) }
		}
	}
}

plate :: proc(size: Point, radius,bevel: f64, cuts: []Recess) -> [dynamic]Plate_Face {
	half := size.xy/2
	corner := clamp(radius,0,min(half.x,half.y))
	chamfer := clamp(bevel,0,min(corner*0.99,size.z*0.49))
	// An opening that crosses the outer rim needs a square termination.
	for c in cuts {
		q := [2]f64{abs(c.center.x),abs(c.center.y)}+c.half-half+corner
		if math.sqrt(max(0,q.x)*max(0,q.x)+max(0,q.y)*max(0,q.y)) >= corner-chamfer {
			chamfer = 0
		}
	}
	loops := make([]Outline,len(cuts)+1)
	defer delete(loops)
	defer { for loop in loops { delete(loop.edges) } }
	loops[0] = outline({{},half-chamfer,corner-chamfer,size.z})
	for c,i in cuts { loops[i+1] = outline(c) }
	faces: [dynamic]Plate_Face
	bounds: [dynamic]Boundary
	defer delete(bounds)
	ts: [dynamic]f64
	defer delete(ts)
	for loop,i in loops {
		for e in loop.edges {
			clear(&ts)
			append(&ts,0,1)
			d := e.b-e.a
			// Include collinear overlaps. The earlier profile owns their wall.
			for other,j in loops {
				if i == j { continue }
				for f in other.edges {
					v,q := f.b-f.a,f.a-e.a
					h := det2(d,v)
					if abs(h) < EPS {
						if abs(det2(q,d)) < EPS {
							for p in ([2][2]f64{q,q+v}) { append(&ts,clamp(la.dot(p,d)/la.dot(d,d),0,1)) }
						}
						continue
					}
					t,u := det2(q,v)/h,det2(q,d)/h
					if t > 0 && t < 1 && u >= -EPS && u <= 1+EPS { append(&ts,t) }
				}
			}
			slice.sort(ts[:])
			out := la.normalize([2]f64{d.y,-d.x})*1e-5
			segments: for hi,j in ts[1:] {
				lo := ts[j]
				if hi-lo < EPS { continue }
				p := e.a+d*((lo+hi)*0.5)
				left,right := height_at(loops,p-out),height_at(loops,p+out)
				if left == right { continue }
				for earlier in loops[:i] {
					if covers(earlier,p-out) != covers(earlier,p+out) { continue segments }
				}
				a,b := e.a+d*lo,e.a+d*hi
				na,nb := la.normalize(e.na+(e.nb-e.na)*lo),la.normalize(e.na+(e.nb-e.na)*hi)
				wall(&faces,{a,b,na,nb},left,right,chamfer if i == 0 else 0)
				if abs(a.y-b.y) > EPS { append(&bounds,Boundary{a,b,left},Boundary{a,b,right}) }
			}
		}
	}
	slice.sort_by(bounds[:],proc(a,b: Boundary)->bool { return a.z < b.z })
	for start := 0; start < len(bounds); {
		end := start+1
		for end < len(bounds) && bounds[start].z == bounds[end].z { end += 1 }
		fill(&faces,bounds[start:end],size.z)
		start = end
	}
	return faces
}
