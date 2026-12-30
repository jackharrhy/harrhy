package csg

import la "core:math/linalg"
import "core:slice"
import "core:math"

// Round to render precision before matching corners at 0.1 mm.
@(private)
key :: proc(p: Point) -> Point {
	grid: Point
	for x,k in p {
		if abs(x) >= 214748 { grid[k] = x*10000; continue }
		v := f64(f32(x))*10000
		grid[k] = f64(i32(v-0.5 if v < 0 else v+0.5))
	}
	return grid
}

@(private)
bucket :: proc(grid: Point, size: int) -> int {
	h: u32
	for x in grid {
		word := u32(i32(x)) if abs(x) < 2147483647 else 0
		h = (h ~ word)*16777619
	}
	return int(h%u32(size))
}

// One link per original corner. The link lives in the same three words
// as the position in the input bank. Offset zero is never a corner.
smooth :: proc(cells: []f64, limit: f64, work: []f64) -> int {
	size := len(cells)
	if size == 0 || limit > 1 { return 0 }
	if size > len(work)/3 || !valid(cells) { return SHORT }
	normals := slice.reinterpret([]Point,work[:size])
	links, heads := work[size:2*size], work[2*size:3*size]
	for &head in heads { head = 0 }
	for i := 0; i < size; i += int(cells[i]) {
		for j := i+7; j < i+int(cells[i]); j += int(cells[j]) {
			p := slice.reinterpret([]Point,cells[j+5:j+int(cells[j])])
			for v,index in p {
				k := j+5+3*index
				slot := bucket(key(v),size)
				links[k], links[k+1], links[k+2] = heads[slot], f64(j), 0
				heads[slot] = f64(k)
				// Weight the actual corner. Splitting a planar face into
				// fragments must not give it extra influence at a seam.
				u := p[(index+len(p)-1)%len(p)]-v
				w := p[(index+1)%len(p)]-v
				if la.dot(u,u)>EPS*EPS && la.dot(w,w)>EPS*EPS {
					links[k+2] = math.atan2(la.length(la.cross(u,w)),la.dot(u,w))
				}
			}
		}
	}
	at := 0
	for rest := cells; len(rest) > 0; {
		for faces := next(&rest)[7:]; len(faces) > 0; {
			face := next(&faces)
			n := Point{face[1],face[2],face[3]}
			for v in slice.reinterpret([]Point,face[5:]) {
				grid := key(v)
				bend := false
				sum: Point
				for t := int(heads[bucket(grid,size)]); t != 0; t = int(links[t]) {
					j := int(links[t+1])
					other := Point{cells[j+1],cells[j+2],cells[j+3]}
					dot := la.dot(n,other)
					if dot < limit || key({cells[t],cells[t+1],cells[t+2]}) != grid { continue }
					bend = bend || (dot < 1-1e-12 && links[t+2] > 0)
					sum += other*links[t+2]
				}
				length := la.length(sum) if bend else 0
				normals[at] = sum/length if length > EPS else n
				at += 1
			}
		}
	}
	return 3*at
}
