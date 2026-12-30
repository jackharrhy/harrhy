// FHM1 stores the survey origin in f64 and a local, row-major f32 grid.
// The serialized origin starts at byte 28. It need not be aligned.
package heightfield

import "core:encoding/endian"
import "core:math"

HEADER_SIZE :: 56
VERSION :: 1

Header :: struct {
	version, cols, rows: u32,
	cell_size, min_x, min_z: f32,
	origin_e, origin_n, origin_h: f64,
	nodata: f32,
}

Grid :: struct {
	header: Header,
	heights: []f32,
}

finite :: proc(x: $T) -> bool {
	return !math.is_nan(x) && !math.is_inf(x)
}

encoded_size :: proc(h: Header) -> (int, bool) {
	if h.version != VERSION || h.cols == 0 || h.rows == 0 ||
	   !finite(h.cell_size) || h.cell_size <= 0 || !finite(h.min_x) || !finite(h.min_z) ||
	   !finite(h.origin_e) || !finite(h.origin_n) || !finite(h.origin_h) {
		return 0, false
	}
	count := u64(h.cols) * u64(h.rows)
	if count > u64((max(int) - HEADER_SIZE) / 4) { return 0, false }
	return HEADER_SIZE + int(count)*4, true
}

read_header :: proc(src: []byte) -> (Header, bool) {
	if len(src) < HEADER_SIZE || string(src[:4]) != "FHM1" { return {}, false }
	h: Header
	h.version, _ = endian.get_u32(src[4:], .Little)
	h.cols, _ = endian.get_u32(src[8:], .Little)
	h.rows, _ = endian.get_u32(src[12:], .Little)
	h.cell_size, _ = endian.get_f32(src[16:], .Little)
	h.min_x, _ = endian.get_f32(src[20:], .Little)
	h.min_z, _ = endian.get_f32(src[24:], .Little)
	h.origin_e, _ = endian.get_f64(src[28:], .Little)
	h.origin_n, _ = endian.get_f64(src[36:], .Little)
	h.origin_h, _ = endian.get_f64(src[44:], .Little)
	h.nodata, _ = endian.get_f32(src[52:], .Little)
	n, ok := encoded_size(h)
	return h, ok && n == len(src)
}

decode :: proc(src: []byte, samples: []f32) -> (Grid, bool) {
	h, ok := read_header(src)
	if !ok || len(samples) != int(h.cols)*int(h.rows) { return {}, false }
	for &y, i in samples { y, _ = endian.get_f32(src[HEADER_SIZE + i*4:], .Little) }
	return {h, samples}, true
}

encode :: proc(dst: []byte, grid: Grid) -> bool {
	h := grid.header
	n, ok := encoded_size(h)
	if !ok || len(dst) != n || len(grid.heights) != int(h.cols)*int(h.rows) { return false }
	copy(dst, "FHM1")
	endian.put_u32(dst[4:], .Little, h.version)
	endian.put_u32(dst[8:], .Little, h.cols)
	endian.put_u32(dst[12:], .Little, h.rows)
	endian.put_f32(dst[16:], .Little, h.cell_size)
	endian.put_f32(dst[20:], .Little, h.min_x)
	endian.put_f32(dst[24:], .Little, h.min_z)
	endian.put_f64(dst[28:], .Little, h.origin_e)
	endian.put_f64(dst[36:], .Little, h.origin_n)
	endian.put_f64(dst[44:], .Little, h.origin_h)
	endian.put_f32(dst[52:], .Little, h.nodata)
	for y, i in grid.heights { endian.put_f32(dst[HEADER_SIZE + i*4:], .Little, y) }
	return true
}

// Duplicate the last sample of a degenerate axis. Zero-weight missing neighbours
// must never poison an exact sample through NaN * 0.
sample :: proc(grid: ^Grid, x, z: f32, extend_edges := false) -> (f32, bool) {
	h := grid.header
	cols, rows := int(h.cols), int(h.rows)
	if cols < 1 || rows < 1 || u64(h.cols)*u64(h.rows) != u64(len(grid.heights)) ||
	   !finite(x) || !finite(z) || !finite(h.cell_size) || h.cell_size <= 0 { return 0, false }
	u, v := (x - h.min_x)/h.cell_size, (z - h.min_z)/h.cell_size
	w, d := f32(cols-1), f32(rows-1)
	if !finite(u) || !finite(v) || (!extend_edges && (u < -1e-4 || v < -1e-4 || u > w+1e-4 || v > d+1e-4)) {
		return 0, false
	}
	u, v = clamp(u, 0, w), clamp(v, 0, d)
	a, b := min(int(u), max(0, cols-2)), min(int(v), max(0, rows-2))
	i, j := b*cols+a, min(b+1, rows-1)*cols+a
	step := min(1, cols-1)
	fx, fz := u - f32(a), v - f32(b)
	y := [4]f32{grid.heights[i], grid.heights[i+step], grid.heights[j], grid.heights[j+step]}
	weights := [4]f32{(1-fx)*(1-fz), fx*(1-fz), (1-fx)*fz, fx*fz}
	for &value, k in y {
		if !finite(value) || abs(value-h.nodata) <= 1e-6 {
			if weights[k] > 1e-6 { return 0, false }
			value = 0
		}
	}
	if rows == 1 { return y[0]+(y[1]-y[0])*fx, true }
	if cols == 1 { return y[0]+(y[2]-y[0])*fz, true }
	return (y[0]*(1-fx) + y[1]*fx)*(1-fz) + (y[2]*(1-fx) + y[3]*fx)*fz, true
}

// Monotone Hermite interpolation preserves survey extrema and level pads.
slope :: proc(a,b: f32) -> f32 {
	if a*b <= 0 { return 0 }
	return 2*a*b/(a+b)
}

curve :: proc(y: [4]f32, t: f32) -> f32 {
	d := y[2]-y[1]
	m := slope(y[1]-y[0],d)
	n := slope(d,y[3]-y[2])
	return y[1]+t*(m+t*(3*d-2*m-n+t*(m+n-2*d)))
}

smooth_sample :: proc(grid: ^Grid, x,z: f32) -> (f32,bool) {
	h := grid.header
	w,d := int(h.cols)-1,int(h.rows)-1
	if w < 2 || d < 2 || h.cell_size <= 0 || len(grid.heights) != (w+1)*(d+1) ||
	   !finite(x) || !finite(z) { return sample(grid,x,z,true) }
	u := clamp((x-h.min_x)/h.cell_size,0,f32(w))
	v := clamp((z-h.min_z)/h.cell_size,0,f32(d))
	rows: [4]f32
	for &row,j in rows {
		y: [4]f32
		for &a,i in y {
			a = grid.heights[clamp(int(v)+j-1,0,d)*(w+1)+clamp(int(u)+i-1,0,w)]
			if !finite(a) || abs(a-h.nodata) <= 1e-6 { return sample(grid,x,z,true) }
		}
		row = curve(y,u-f32(int(u)))
	}
	return curve(rows,v-f32(int(v))),true
}
