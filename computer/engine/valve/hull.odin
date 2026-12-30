// The format parsers supply one point and normal per side. Intersect
// supporting planes in source units before quantizing world coordinates.
package valve

import "core:math"
import la "core:math/linalg"

Side :: struct {
	point, normal: Point,
	texture: string,
	u_axis, v_axis: [4]f64,
	uv_scale: [2]f64,
}
Equation :: struct {
	index: int,
	normal: Point,
	dist: f64,
}
Hull :: struct {
	points: []Point,
	planes: []Equation,
}

@(private)
inside :: proc(p: Point, planes: []Equation, points: []Point) -> bool {
	for x in p { if math.is_nan(x) || math.is_inf(x) { return false } }
	for v in planes {
		if la.dot(v.normal,p) > v.dist+1e-3 { return false }
	}
	for v in points {
		d := v-p
		if abs(d.x) < 1e-2 && abs(d.y) < 1e-2 && abs(d.z) < 1e-2 { return false }
	}
	return true
}

@(private)
vertices :: proc(planes: []Equation) -> []Point {
	if len(planes) < 4 { return nil }
	points: [dynamic]Point
	for a,i in planes {
		for j in i+1..<len(planes) {
			b := planes[j]
			ab := la.cross(a.normal,b.normal)
			if la.length2(ab) < 1e-14 { continue }
			for c in planes[j+1:] {
				det := la.dot(c.normal,ab)
				if abs(det) < 1e-7 { continue }
				bc := la.cross(b.normal,c.normal)
				ca := la.cross(c.normal,a.normal)
				v := (a.dist*bc+b.dist*ca+c.dist*ab)/det
				if inside(v,planes,points[:]) { append(&points,v) }
			}
		}
	}
	return points[:]
}

intersect :: proc(sides: []Side) -> Hull {
	planes := make([dynamic]Equation,0,len(sides))
	for side,i in sides {
		length := la.length(side.normal)
		if length < 1e-10 { continue }
		n := side.normal/length
		append(&planes,Equation{i,n,la.dot(n,side.point)})
	}
	points := vertices(planes[:])
	if len(points) < 4 {
		// Older writers disagree on the winding of a whole brush.
		for &q in planes { q.normal,q.dist = -q.normal,-q.dist }
		points = vertices(planes[:])
	}
	return {points,planes[:]}
}
