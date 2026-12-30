package scatter

import "core:math"
import "core:math/bits"

// Match Godot RandomPCG, including f32 interpolation and the second
// word drawn for every nonzero exponent.
Stream :: distinct u64
INC :: (1442695040888963407 << 1) | 1

stream :: proc(seed: i64) -> Stream {
	s := Stream(u64(seed)+INC)
	next(&s)
	return s
}

next :: proc(s: ^Stream) -> u32 {
	n := u64(s^)
	s^ = Stream(n*6364136223846793005+INC)
	return bits.rotate_left32(u32(((n>>18)~n)>>27), -int(n>>59))
}

uniform :: proc(s: ^Stream, lo,hi: f64) -> f64 {
	exp := next(s)
	if exp == 0 { return f64(f32(lo)) }
	factor := (95-u32(bits.leading_zeros(exp)))<<23
	unit := f32(next(s)|0x80000001)*transmute(f32)factor
	return f64(unit*(f32(hi)-f32(lo))+f32(lo))
}

noise :: proc(x,z,seed: i64) -> f64 {
	n := (x*374761393+z*668265263+seed*1442695041)&0x7fffffff
	n = ((n~(n>>13))*1274126177)&0x7fffffff
	return f64(n~(n>>16))/2147483647
}

cluster :: proc(x,z: f64, seed: i64) -> f64 {
	ease :: proc(t: f64) -> f64 { return t*t*(3-2*t) }
	i, j := i64(math.floor(x)), i64(math.floor(z))
	u, v := ease(x-math.floor(x)), ease(z-math.floor(z))
	a := noise(i,j,seed)*(1-u)+noise(i+1,j,seed)*u
	b := noise(i,j+1,seed)*(1-u)+noise(i+1,j+1,seed)*u
	return a*(1-v)+b*v
}
