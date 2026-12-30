package valve

import "core:fmt"
import la "core:math/linalg"
import "core:slice"
import "core:strings"
import "../../core/kv3"
import "../csg"
import "../material"
import "../solid"

@(private)
Plane :: struct {
	a, b, c: Point,
	n: Point,
	dist: f64,
}

// Pick a well-conditioned triple. Clipping can leave collinear vertices
// on a face. Valve 220 uses (c-a) x (b-a) for its outward normal.
@(private)
plane :: proc(face: []f64, offset: Point, scale: f64) -> (p: Plane, ok: bool) {
	points := slice.reinterpret([]Point,face[5:])
	if len(points) < 3 { return }
	n := Point{face[1],face[2],face[3]}
	p.n,p.dist = n,face[4]
	a,b,c := points[0],points[0],points[0]
	for v in points[1:] {
		if la.length2(v-a) > la.length2(b-a) { b = v }
	}
	best: f64
	for v in points[1:] {
		d := la.dot(n,la.cross(v-a,b-a))
		if abs(d) > abs(best) { c,best = v,d }
	}
	if abs(best) < 1e-12 { return }
	if best < 0 { b,c = c,b }
	p.a = external(a+offset,scale)
	p.b = external(b+offset,scale)
	p.c = external(c+offset,scale)
	return p,true
}

@(private)
axes :: proc(n: Point) -> (Point,Point) {
	x,y,z := abs(n.x),abs(n.y),abs(n.z)
	if z >= x && z >= y { return {1,0,0},{0,-1,0} }
	if x >= y { return {0,1,0},{0,0,-1} }
	return {1,0,0},{0,0,-1}
}

@(private)
write_cell :: proc(out: ^strings.Builder, d: kv3.Document, cell: []f64, offset: Point, scale: f64) -> bool {
	planes: [dynamic]Plane
	for faces := cell[7:]; len(faces)>0; {
		p,ok := plane(csg.next(&faces),offset,scale)
		if !ok { continue }
		// A convex hull may triangulate a single supporting plane.
		duplicate := false
		for other in planes {
			if la.dot(p.n,other.n) > 1-1e-9 && abs(p.dist-other.dist) < 1e-6 {
				duplicate = true
				break
			}
		}
		if !duplicate { append(&planes,p) }
	}
	if len(planes) < 4 { return false }
	strings.write_string(out,"{\n")
	names := material.FACES
	for p in planes {
		id,_ := material.face_material(d,names[material.side(d,p.n)])
		if id == "" || strings.contains_any(id," \t\r\n{}\"") { id = "concrete" }
		for v in ([3]Point{p.a,p.b,p.c}) {
			fmt.sbprintf(out,"( %.6f %.6f %.6f ) ",v.x,v.y,v.z)
		}
		u,v := axes(p.n.zxy)
		fmt.sbprintf(out,"%s [ %.0f %.0f %.0f 0 ] [ %.0f %.0f %.0f 0 ] 0 1 1\n",
		             id,u.x,u.y,u.z,v.x,v.y,v.z)
	}
	strings.write_string(out,"}\n")
	return true
}

@(private)
write_cells :: proc(out: ^strings.Builder, doc: kv3.Document, shape: ^solid.Shape, offset: Point, scale: f64) -> (count: int) {
	for rest := shape.cells; len(rest)>0; {
		if write_cell(out,doc,csg.next(&rest),offset,scale) { count += 1 }
	}
	return
}
