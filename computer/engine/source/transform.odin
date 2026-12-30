package source

import "core:math"

rotate :: proc(p, angles: [3]f64) -> [3]f64 {
	r := angles*(math.PI/180)
	sx, cx := math.sin(r.x), math.cos(r.x)
	sy, cy := math.sin(r.y), math.cos(r.y)
	sz, cz := math.sin(r.z), math.cos(r.z)
	x, y := cz*p.x-sz*p.y, sz*p.x+cz*p.y
	yy, z := cx*y-sx*p.z, sx*y+cx*p.z
	return {cy*x+sy*z, yy, cy*z-sy*x}
}
