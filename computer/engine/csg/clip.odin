// Cells are internal work spans. A cell has a length and two bounds,
// then faces with a length, plane and triples of ordered coordinates.
package csg

import la "core:math/linalg"
import "core:slice"

Point :: [3]f64
Plane :: [4]f64
EPS :: 1e-7

// A short bank can be retried. A malformed span cannot.
SHORT :: -1
INVALID :: -2

next :: proc(rest: ^[]f64) -> []f64 {
	n := int(rest^[0])
	part := rest^[:n]
	rest^ = rest^[n:]
	return part
}

valid :: proc(src: []f64) -> bool {
	for cells := src; len(cells) > 0; {
		n := cells[0]
		if !(n >= 21 && n <= f64(len(cells))) || n != f64(int(n)) { return false }
		for faces := next(&cells)[7:]; len(faces) > 0; {
			m := faces[0]
			if !(m >= 14 && m <= f64(len(faces))) || m != f64(int(m)) || (int(m)-5)%3 != 0 { return false }
			faces = faces[int(m):]
		}
	}
	return true
}

overlap :: proc(a, b: []f64) -> bool {
	for k in 1..=3 {
		if a[k+3] <= b[k]+EPS || b[k+3] <= a[k]+EPS { return false }
	}
	return true
}

// Keep the negative half-space. Accumulate both sides across the faces
// of a solid so tangency alone never creates an extra cap.
polygon :: proc(src: []Point, plane: Plane, dst: []Point, sides: ^u32) -> int {
	if len(src) == 0 { return 0 }
	p := src[len(src)-1]
	a := la.dot(p, plane.xyz)-plane.w
	n := 0
	for q in src {
		b := la.dot(q, plane.xyz)-plane.w
		if b < -EPS { sides^ |= 1 }
		if b > EPS { sides^ |= 2 }
		if (a > EPS && b < -EPS) || (a < -EPS && b > EPS) {
			if n == len(dst) { return SHORT }
			dst[n] = p+(q-p)*(a/(a-b))
			n += 1
		}
		if b <= EPS {
			if n == len(dst) { return SHORT }
			dst[n] = q
			n += 1
		}
		p, a = q, b
	}
	return n
}

@(private)
has_area :: proc(p: []Point) -> bool {
	for i in 2..<len(p) {
		z := la.cross(p[i-1]-p[0], p[i]-p[0])
		if la.dot(z,z) > 1e-28 { return true }
	}
	return false
}

// Sort a convex cap by half-plane and orientation, without atan2.
@(private)
order :: proc(p: []Point, normal: Point) {
	if len(p) < 3 { return }
	axis: Point
	axis[int(abs(normal.x) >= 0.9)] = 1
	u := la.cross(normal, axis)
	v := la.cross(normal, u)
	c: Point
	for x in p { c += x }
	c /= f64(len(p))
	for i in 1..<len(p) {
		t := p[i]
		ax, ay := la.dot(t-c,u), la.dot(t-c,v)
		ha := ay < 0 || (ay == 0 && ax >= 0)
		j := i
		for j > 0 {
			b := p[j-1]-c
			bx, by := la.dot(b,u), la.dot(b,v)
			hb := by < 0 || (by == 0 && bx >= 0)
			if (!ha if ha != hb else ax*by <= bx*ay) { break }
			p[j] = p[j-1]
			j -= 1
		}
		p[j] = t
	}
}

clip :: proc(src: []f64, plane: Plane, dst: []f64) -> int {
	w := 7
	if len(dst) < w { return SHORT }
	sides: u32
	for faces := src[7:]; len(faces) > 0; {
		face := next(&faces)
		if len(dst)-w < 5 { return SHORT }
		points := slice.reinterpret([]Point,dst[w+5:])
		n := polygon(slice.reinterpret([]Point,face[5:]),plane,points,&sides)
		if n < 0 { return n }
		if has_area(points[:n]) {
			copy(dst[w+1:w+5], face[1:5])
			dst[w] = f64(5+3*n)
			w += 5+3*n
		}
	}
	if sides&1 == 0 { return 0 }
	if sides&2 == 0 {
		if len(src) > len(dst) { return SHORT }
		return copy(dst,src)
	}
	if w == 7 { return 0 }
	if len(dst)-w < 5 { return SHORT }
	cap_points := slice.reinterpret([]Point,dst[w+5:])
	lo := Point{dst[12],dst[13],dst[14]}
	hi := lo
	count := 0
	for faces := dst[7:w]; len(faces) > 0; {
		for p in slice.reinterpret([]Point,next(&faces)[5:]) {
			for x,k in p {
				if x < lo[k] { lo[k] = x }
				if x > hi[k] { hi[k] = x }
			}
			if abs(la.dot(p,plane.xyz)-plane.w) > EPS { continue }
			found := false
			for q in cap_points[:count] {
				if la.dot(p-q,p-q) < EPS*EPS { found = true; break }
			}
			if found { continue }
			if count == len(cap_points) { return SHORT }
			cap_points[count] = p
			count += 1
		}
	}
	copy(dst[1:4],lo[:])
	copy(dst[4:7],hi[:])
	order(cap_points[:count],plane.xyz)
	if has_area(cap_points[:count]) {
		dst[w] = f64(5+3*count)
		for x,k in plane { dst[w+1+k] = x }
		w += 5+3*count
	}
	dst[0] = f64(w)
	return w
}

// Test intersection before emitting any outside portions. A near miss
// must preserve the original cell, including face and vertex ordering.
@(private)
difference :: proc(cell, cut, dst: []f64, scratch: [2][]f64) -> int {
	if overlap(cell,cut) {
		passes: for pass in 0..<2 {
			rest, bank, w := cell, 0, 0
			for faces := cut[7:]; len(faces) > 0; {
				plane := slice.reinterpret([]Plane,next(&faces)[1:5])[0]
				if pass == 1 {
					n := clip(rest,-plane,dst[w:])
					if n < 0 { return n }
					w += n
				}
				n := clip(rest,plane,scratch[bank])
				if n < 0 { return n }
				if n == 0 { break passes }
				rest, bank = scratch[bank][:n], 1-bank
			}
			if pass == 1 { return w }
		}
	}
	if len(dst) < len(cell) { return SHORT }
	return copy(dst,cell)
}

// Four equal banks. The first receives the result, freeing the remaining
// three for crease normals without allocating anything per edit.
compile :: proc(cells, cuts, work: []f64) -> int {
	if !valid(cells) || !valid(cuts) { return INVALID }
	size := len(work)/4
	if len(cells) > size { return SHORT }
	a, b := work[:size], work[size:2*size]
	tmp := [2][]f64{work[2*size:3*size],work[3*size:4*size]}
	count := copy(a,cells)
	for remaining := cuts; len(remaining) > 0 && count > 0; {
		cut := next(&remaining)
		w := 0
		for rest := a[:count]; len(rest) > 0; {
			n := difference(next(&rest),cut,b[w:],tmp)
			if n < 0 { return n }
			w += n
		}
		a, b, count = b, a, w
	}
	if raw_data(a) != raw_data(work) { copy(work,a[:count]) }
	return count
}
