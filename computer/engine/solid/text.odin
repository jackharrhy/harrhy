package solid

import "core:math"
import la "core:math/linalg"
import "../props"

// The font backend supplies the triangulated mesh. Extrude only its front
// cap so the holes in letters like B and O survive clipping and collision.
Text :: struct {
	positions: []f64,
	indices: []u64,
	stride: int,
	axis: Point,
}

text_cells :: proc(m: ^Text) -> ([]f64,string) {
	if m.stride < 3 || len(m.positions)%m.stride != 0 || len(m.indices)%3 != 0 {
		return nil,"invalid text mesh"
	}
	back,front := math.inf_f64(1),math.inf_f64(-1)
	for i := 0; i < len(m.positions); i += m.stride {
		x := la.dot(Point{m.positions[i],m.positions[i+1],m.positions[i+2]},m.axis)
		back,front = min(back,x),max(front,x)
	}
	w: Writer
	for i := 0; i < len(m.indices); i += 3 {
		top,bottom: [3]Point
		cap := true
		for &p,j in top {
			index := m.indices[i+j]
			if index >= u64(len(m.positions)/m.stride) { return nil,"invalid text index" }
			at := int(index)*m.stride
			p = {m.positions[at],m.positions[at+1],m.positions[at+2]}
			if front-la.dot(p,m.axis) > EPS { cap = false; break }
			bottom[j] = p+m.axis*(back-front)
		}
		if !cap || !area(top[:]) { continue }
		begin(&w)
		face(&w,plane(m.axis,top[0]),top[:])
		reverse := [3]Point{bottom[2],bottom[1],bottom[0]}
		face(&w,plane(-m.axis,bottom[0]),reverse[:])
		for j in 0..<3 {
			k := (j+1)%3
			n := props.unit(la.cross(top[k]-top[j],m.axis))
			side := [4]Point{top[j],bottom[j],bottom[k],top[k]}
			face(&w,plane(n,top[j]),side[:])
		}
		finish(&w)
	}
	if len(w.words) == 0 { return nil,"text has no front cap" }
	return w.words[:],""
}
