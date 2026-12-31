package material

Tile_Kind :: enum { Albedo, Data }

// Integrate the exact area of each texel in a destination cell. In the
// common grid a source pixel spans side units, a cell spans w by h units.
resize_tile :: proc(src: []byte, w,h: int, dst: []byte, side: int, kind: Tile_Kind) -> bool {
	if side<=0 || w<=0 || h<=0 || w>len(src)/4/h || side>len(dst)/4/side { return false }
	if w==side && h==side {
		copy(dst[:4*w*h],src)
		return true
	}
	linear: [256]f64
	if kind==.Albedo { linear=linear_table() }
	area := f64(w)*f64(h)
	for y in 0..<side {
		y0,y1 := i64(y)*i64(h),i64(y+1)*i64(h)
		for x in 0..<side {
			x0,x1 := i64(x)*i64(w),i64(x+1)*i64(w)
			sum, covered: [3]f64
			alpha: f64
			s := i64(side)
			for v in y0/s..=(y1-1)/s {
				dy := min(y1,(v+1)*s)-max(y0,v*s)
				for u in x0/s..=(x1-1)/s {
					dx := min(x1,(u+1)*s)-max(x0,u*s)
					a := f64(dx*dy)
					i := 4*(int(v)*w+int(u))
					weight := a*f64(src[i+3])
					alpha += weight
					for c in 0..<3 {
						b := src[i+c]
						if kind==.Albedo {
							covered[c] += linear[b]*weight
							sum[c] += linear[b]*a
						} else { sum[c] += f64(b)*a }
					}
				}
			}
			at := 4*(y*side+x)
			for c in 0..<3 {
				if kind==.Albedo {
					dst[at+c] = to_srgb(covered[c]/alpha if alpha>0 else sum[c]/area)
				} else { dst[at+c] = byte(sum[c]/area+0.5) }
			}
			dst[at+3] = byte(alpha/area+0.5)
		}
	}
	return true
}
