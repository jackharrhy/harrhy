package solid

import "core:slice"
import "core:math"
import "../../core/kv3"
import "../csg"
import "../source"

@(private)
less :: proc(a,b: Point) -> bool {
	for v,i in a { if v != b[i] { return v < b[i] } }
	return false
}

// Clipping and shadow queries need closed prisms. Suppress interior sides
// on the visible skin only. Winding and start corner can differ on a seam.
exterior :: proc(cells: []f64) -> []f64 {
	counts := make(map[string]int)
	keys: [dynamic]string
	for rest := cells; len(rest) > 0; {
		for faces := csg.next(&rest)[7:]; len(faces) > 0; {
			// Adjacent cells clip the same edge in opposite directions. Compare
			// at clipping precision without snapping the actual mesh or planes.
			values := slice.clone(slice.reinterpret([]Point,csg.next(&faces)[5:]))
			for &point in values {
				for &x in point {
					x = math.round(x/csg.EPS)
					if x == 0 { x = 0 } // Canonicalize negative zero for the byte key.
				}
			}
			slice.sort_by(values,less)
			key := string(slice.reinterpret([]byte,values))
			counts[key] += 1
			append(&keys,key)
		}
	}
	out := make([]f64,len(cells))
	n,k := 0,0
	for rest := cells; len(rest) > 0; {
		cell := csg.next(&rest)
		at := n
		n += copy(out[n:],cell[:7])
		for faces := cell[7:]; len(faces) > 0; {
			f := csg.next(&faces)
			if counts[keys[k]] == 1 { n += copy(out[n:],f) }
			k += 1
		}
		if n == at+7 { n = at }
		else { out[at] = f64(n-at) }
	}
	return out[:n]
}

smooth_limit :: proc(d: kv3.Document) -> f64 {
	angle := clamp(f32(source.number(d,"smooth_angle",40)),0,180)
	if angle <= 0.05 { return 2 }
	if abs(angle-40) <= 0.05 { angle = 40 }
	return f64(math.cos(angle*(math.PI/180))-1e-5)
}

skin :: proc(doc: kv3.Document, cells: []f64) -> ([]f64, []Point) {
	kind := kv3.text(doc,0,"kind")
	visible := exterior(cells) if kind == "text" || kind == "arch" else cells
	limit := smooth_limit(doc)
	if limit > 1 || len(visible) == 0 { return visible,nil }
	work := make([]f64,3*len(visible))
	n := csg.smooth(visible,limit,work)
	assert(n >= 0 && n <= len(visible))
	return visible,slice.reinterpret([]Point,work[:n])
}
