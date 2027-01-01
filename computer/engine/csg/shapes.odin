package csg

import la "core:math/linalg"
import "core:math"
import "core:slice"

@(private)
close_face :: proc(face: []f64, mid: Point) -> bool {
	p := slice.reinterpret([]Point,face[5:])
	n := la.cross(p[1]-p[0], p[2]-p[0])
	d := la.length(n)
	if !(d > 0) { return false }
	n /= -d if la.dot(n,p[0]-mid) < 0 else d
	face[0], face[4] = f64(len(face)), la.dot(n,p[0])
	copy(face[1:4],n[:])
	return true
}

// Trig libraries can differ by an ulp. Keep 40 fractional bits of the
// direction before constructing planes that feed repeated half-space cuts.
direction_component :: proc(x: f64) -> f64 {
	scale :: 1 << 40
	v := math.round(x*scale)
	return 0 if v == 0 else v/scale
}

// A sine-spaced triangular lattice on each octant of the ellipsoid.
sphere :: proc(center, size: Point, n: int, dst: []f64) -> int {
	if n < 2 || n > 12 { return 0 }
	words := 7+14*8*n*n
	if words > len(dst) { return 0 }
	dst[0] = f64(words)
	for x,k in size { dst[1+k], dst[4+k] = center[k]-0.5*x, center[k]+0.5*x }
	arc: [13]f64
	for i in 0..=n { arc[i] = direction_component(math.sin((math.PI/2)*f64(i)/f64(n))) }
	at := 7
	for oct in 0..<8 {
		r: Point
		for x,k in size { r[k] = (-0.5 if oct&(1<<uint(k)) != 0 else 0.5)*x }
		for i in 0..<n {
			for j in 0..<n-i {
				for half in 0..<min(2,n-i-j) {
					f := dst[at:][:14]
					p := slice.reinterpret([]Point,f[5:])
					for ij,k in ([3][2]int{{i+half,j+half},{i+1,j},{i,j+1}}) {
						v := Point{arc[ij.x],arc[ij.y],arc[n-ij.x-ij.y]}
						p[k] = center+v/la.length(v)*r
					}
					if !close_face(f,center) { return 0 }
					at += 14
				}
			}
		}
	}
	return words
}

// A tip replaces the top ring for a cone. Arches use one ring per section.
extrude :: proc(ring: []Point, axis: int, top: f64, tip: ^Point, dst: []f64) -> int {
	n := len(ring)
	if n < 3 || n > 0xffffff || axis < 0 || axis > 2 || !(top > ring[0][axis]) { return 0 }
	caps := 1 if tip != nil else 2
	span, side := 5+3*n, 14 if tip != nil else 17
	words := 7+span*caps+side*n
	if words > len(dst) { return 0 }
	mid: Point
	dst[0] = f64(words)
	for x,k in ring[0] { dst[k+1], dst[k+4] = x,x }
	for p in ring {
		mid += p
		for x,k in p {
			dst[k+1] = min(dst[k+1],x)
			dst[k+4] = max(dst[k+4],x)
		}
	}
	mid /= f64(n)
	dst[4+axis] = top
	at := 7
	for i in 0..<caps {
		f := dst[at:][:span]
		f[0], f[1], f[2], f[3] = f64(span), 0, 0, 0
		f[axis+1] = -1 if i == 0 else 1
		f[4] = -ring[0][axis] if i == 0 else top
		for &v,k in slice.reinterpret([]Point,f[5:]) {
			v = ring[k] if i == 0 else ring[n-1-k]
			if i > 0 { v[axis] = top }
		}
		at += span
	}
	for x,i in ring {
		f := dst[at:][:side]
		p := slice.reinterpret([]Point,f[5:])
		p[0], p[1] = x, ring[(i+1)%n]
		p[2] = tip^ if tip != nil else p[1]
		p[2][axis] = top
		if tip == nil { p[3] = x; p[3][axis] = top }
		if !close_face(f,mid) { return 0 }
		at += side
	}
	return words
}
