// Hammer and Quake are Z-up. A cyclic permutation preserves winding.
package valve

import "core:math"

Point :: [3]f64

units :: proc(scale: f64) -> f64 {
	return scale if abs(scale) > 1e-9 else 32
}

external :: proc(p: Point,scale: f64) -> Point {
	return p.zxy * units(scale)
}

rounded :: proc(x: f64) -> f64 {
	r := math.round(x*10000)/10000
	return 0 if r == 0 else r
}

internal :: proc(p: Point,scale: f64) -> Point {
	v := p.yzx / units(scale)
	return {rounded(v.x),rounded(v.y),rounded(v.z)}
}

yaw :: proc(angle: f64) -> f64 {
	a := angle+180
	return rounded(a-360*math.floor(a/360))
}
