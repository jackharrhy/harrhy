// Build directly into the compiler's cell stream. One record carries its
// bounds and ordered faces through clipping, shadows and mesh generation.
package solid

import "core:math"
import la "core:math/linalg"
import "core:slice"
import "../csg"
import "../props"
import "../source"

Point :: csg.Point
Plane :: csg.Plane
EPS :: csg.EPS

plane :: proc(n, p: Point) -> Plane { return {n.x,n.y,n.z,la.dot(n,p)} }
normal :: proc(f: Plane) -> Point { return {f.x,f.y,f.z} }
distance :: proc(f: Plane, p: Point) -> f64 { return la.dot(normal(f),p)-f.w }

area :: proc(p: []Point) -> bool {
	for i in 2..<len(p) {
		n := la.cross(p[i-1]-p[0],p[i]-p[0])
		if la.dot(n,n) > EPS*EPS*EPS*EPS { return true }
	}
	return false
}

Writer :: struct {
	words: [dynamic]f64,
	start: int,
}

begin :: proc(w: ^Writer) {
	w.start = len(w.words)
	resize(&w.words,w.start+7)
}

face :: proc(w: ^Writer, f: Plane, p: []Point) {
	append(&w.words,f64(5+3*len(p)))
	append(&w.words,f.x,f.y,f.z,f.w)
	append(&w.words,..slice.reinterpret([]f64,p))
}

finish :: proc(w: ^Writer) {
	cell := w.words[w.start:]
	if len(cell) == 7 { resize(&w.words,w.start); return }
	cell[0] = f64(len(cell))
	bound(cell)
}

bound :: proc(cell: []f64) {
	lo,hi := Point(math.inf_f64(1)),Point(math.inf_f64(-1))
	for rest := cell[7:]; len(rest) > 0; {
		p := slice.reinterpret([]Point,csg.next(&rest)[5:])
		for v in p {
			for x,i in v { lo[i],hi[i] = min(lo[i],x),max(hi[i],x) }
		}
	}
	copy(cell[1:4],lo[:])
	copy(cell[4:7],hi[:])
}

rotate :: proc(cells: []f64, center, angles: Point) {
	if angles == {} { return }
	for rest := cells; len(rest) > 0; {
		cell := csg.next(&rest)
		for faces := cell[7:]; len(faces) > 0; {
			f := csg.next(&faces)
			p := slice.reinterpret([]Point,f[5:])
			for &v in p { v = center+source.rotate(v-center,angles) }
			n := source.rotate({f[1],f[2],f[3]},angles)
			f[1],f[2],f[3],f[4] = n.x,n.y,n.z,la.dot(n,p[0])
		}
		bound(cell)
	}
}

box :: proc(w: ^Writer, lo, hi: Point) {
	begin(w)
	for axis,k in props.Axes {
		for sign in ([2]f64{-1,1}) {
			n := axis*sign
			p := props.box_face(lo,hi,n,k)
			face(w,plane(n,p[0]),p[:])
		}
	}
	finish(w)
}

// Retain exact f64 geometry through the boolean kernel. A short bank asks
// for more work space and never changes the source or the output format.
subtract :: proc(cells, cuts: []f64) -> ([]f64,string) {
	if len(cuts) == 0 || len(cells) == 0 { return cells,"" }
	for capacity := clamp(2*len(cells),1024,0x0fff_ffff); capacity <= 0x0fff_ffff; capacity *= 2 {
		work,err := make([]f64,4*capacity)
		if err != nil { return nil,"CSG scratch allocation failed" }
		used := csg.compile(cells,cuts,work)
		if used >= 0 { return work[:used],"" }
		delete(work)
		if used != csg.SHORT { return nil,"invalid CSG stream" }
	}
	return nil,"CSG output exceeds compiler address range"
}
