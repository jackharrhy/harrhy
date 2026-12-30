package assets

import le "core:encoding/endian"
import "core:math"
import "core:math/linalg"

Triangle :: struct {
	v0, v1, v2: [3]f32,
	surface_flags: u32,
}

@(private)
short :: proc(data: []byte, at: int) -> int {
	v, _ := le.get_u16(data[at:], .Little)
	return int(v)
}

@(private)
scalar :: proc(data: []byte, at: int) -> f32 {
	return transmute(f32)u32(get(data, at))
}

@(private)
finite :: proc(value: f32) -> bool {
	return !math.is_nan(value) && !math.is_inf(value)
}

@(private)
oriented :: proc(data: []byte) -> [3]f32 {
	return {scalar(data, 0), scalar(data, 8), -scalar(data, 4)}
}

// Quake BSP v29. Check all ranges and bound the output before allocating.
// Walk each polygon as a fan with a single previous vertex, including seams
// where the face traverses an edge backwards.
bsp29 :: proc(raw: []byte) -> (tris: []Triangle, err: string) {
	if len(raw) > MAX_FILE || len(raw) < 124 || get(raw, 0) != 29 { return nil, "expected BSP v29" }
	stride := [15]int{1, 20, 1, 12, 1, 24, 40, 20, 1, 8, 28, 2, 4, 4, 64}
	lumps: [15][]byte
	for step, i in stride {
		at, n := get(raw, 4+i*8), get(raw, 8+i*8)
		if n%step != 0 || n > len(raw)-at { return nil, "invalid BSP lump" }
		lumps[i] = raw[at:at+n]
	}
	planes, vertices, faces, edges, refs := lumps[1], lumps[3], lumps[7], lumps[12], lumps[13]
	if len(vertices)/12 > 65536 || len(faces)/20 > 65536 || max(len(edges), len(refs))/4 > 1<<20 {
		return nil, "BSP limits"
	}
	for i := 0; i < len(vertices); i += 4 {
		if !finite(scalar(vertices, i)) { return nil, "nonfinite BSP vertex" }
	}
	for i := 0; i < len(edges); i += 2 {
		if short(edges, i) >= len(vertices)/12 { return nil, "invalid BSP vertex index" }
	}
	for i := 0; i < len(refs); i += 4 {
		e := int(i32(get(refs, i)))
		if e == 0 || abs(e) >= len(edges)/4 { return nil, "invalid BSP surfedge" }
	}
	count := 0
	for i := 0; i < len(faces); i += 20 {
		first, n := get(faces, i+4), short(faces, i+8)
		if n < 3 || n > 1024 || n > len(refs)/4-first || count+n-2 > 524288 {
			return nil, "invalid or excessive BSP fan"
		}
		count += n-2
	}
	result := make([]Triangle, count)
	defer if err != "" { delete(result) }
	pos := 0
	for i := 0; i < len(faces); i += 20 {
		plane, side := short(faces, i)*20, short(faces, i+2)
		if plane+20 > len(planes) || side > 1 || !finite(scalar(planes, plane+12)) {
			return nil, "invalid BSP plane or side"
		}
		normal := oriented(planes[plane:])
		first, n := get(faces, i+4), short(faces, i+8)
		start, next := 0, 0
		origin, prev: [3]f32
		for j in 0..<n {
			se := int(i32(get(refs, (first+j)*4)))
			at := abs(se)*4
			a, b := short(edges, at), short(edges, at+2)
			if se < 0 { a, b = b, a }
			if j == 0 { start = a } else if a != next { return nil, "broken BSP edge loop" }
			next = b
			v := oriented(vertices[a*12:]) * f32(1.0/32.0)
			if j == 0 { origin = v }
			if j >= 2 {
				dot := linalg.dot(linalg.cross(prev-origin, v-origin), normal)
				if !finite(dot) || dot == 0 { return nil, "invalid BSP triangle normal" }
				left, right := prev, v
				if (dot < 0) != (side == 1) { left, right = right, left }
				result[pos] = {origin, left, right, 0}
				pos += 1
			}
			prev = v
		}
		if next != start { return nil, "broken BSP edge loop" }
	}
	return result, ""
}
