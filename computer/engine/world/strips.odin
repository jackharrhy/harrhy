// Only uploads split. Collision, road projection and editor picking all see
// the same complete grid, including the shared row between adjacent strips.
package world

import "../archive"

SLOTS :: archive.STRIP_BUDGET
VERTICES :: 65536
INDICES :: 196608
ATLAS :: archive.LAYER_SURFACE
SKIRT :: 0x0200_0000
SWEEP :: 0x0400_0000
DRAPE :: 0x0600_0000
GRID :: 0x0800_0000

Strip :: struct {
	field, first, rows, columns: u32,
}
Part :: struct {
	tile, owner: u32,
	strip: Strip,
}

upload :: proc(vertices, indices: int) -> int {
	return (20+36*vertices+4*indices+15) &~ 15
}

strip_size :: proc(s: Strip) -> int {
	x, z := int(s.columns), int(s.rows)
	return upload((x+1)*(z+1), 6*x*z)
}

// Leave a quarter of the index packet for camera-centred refinement.
// One extra vertex row and 32 bytes reserved for the board heartbeat.
strip_rows :: proc(x, frame: int) -> int {
	if x < 1 || x >= VERTICES || frame <= 32 { return 0 }
	cols := x+1
	budget := ((frame-32) &~ 15)-20-36*cols
	return max(0, min(budget/(36*cols+24*x), VERTICES/cols-1, (INDICES*3/4)/(6*x)))
}

// Preserve each original owner for remapping the source's ranges. Split the
// largest eligible strip first, breaking ties in reverse submission order.
subdivide :: proc(parts: []Part, count, spare, frame: int) -> int {
	n := count
	for n < min(len(parts), count+spare) {
		best, size := -1, frame/8
		for p, i in parts[:n] {
			if p.strip.rows < 2 { continue }
			bytes := strip_size(p.strip)
			if bytes > frame/8 && bytes >= size { best, size = i, bytes }
		}
		if best < 0 { break }
		for i := n; i > best; i -= 1 { parts[i] = parts[i-1] }
		half := parts[best].strip.rows/2
		parts[best].strip.rows = half
		parts[best+1].strip.first += half
		parts[best+1].strip.rows -= half
		n += 1
	}
	return n
}
