package lighting

import "../../core/kv3"
import "../source"

paint_bounds :: proc(doc: kv3.Document) -> (Point, Point, bool) {
	lo, hi, ok := bounds(doc)
	if ok { return lo, hi, true }
	a := kv3.get(doc, 0, "verts")
	if a < 0 || doc[a].kind != .Array { return {}, {}, false }
	for i := a+1; i < doc[a].next; i = doc[i].next {
		p, valid := source.point(doc, i)
		if !valid { continue }
		if !ok { lo, hi, ok = p, p, true }
		for v,k in p { lo[k], hi[k] = min(lo[k], v), max(hi[k], v) }
	}
	return lo, hi, ok
}

// map_stamps transforms positions to brush space. The last three header
// words are filled with the material tint when each face is emitted.
paint :: proc(doc: kv3.Document, out: []f64) -> int {
	a := kv3.get(doc, 0, "vpaint")
	if a < 0 || doc[a].kind != .Array || doc[a].count == 0 { return 0 }
	lo, hi, ok := paint_bounds(doc)
	if !ok || len(out) < 15+7*doc[a].count { return 0 }
	size := hi-lo
	center := lo+size*0.5
	copy(out[:3], center[:])
	rot, _ := point(doc, "rot")
	for s,k in size {
		axis: Point
		axis[k] = 1
		uv := source.rotate(axis, rot)/max(s, 0.001)
		copy(out[3+3*k:][:3], uv[:])
		out[12+k] = 1
	}
	n := 15
	for i := a+1; i < doc[a].next; i = doc[i].next {
		p, valid := source.point(doc, kv3.get(doc, i, "p"))
		c := kv3.get(doc, i, "c")
		if !valid || c < 0 || doc[c].kind != .Color { continue }
		copy(out[n:n+3], p[:])
		out[n+3], _ = kv3.as_number(doc, kv3.get(doc, i, "r"))
		copy(out[n+4:n+7], doc[c].value.vector[:3])
		n += 7
	}
	return n
}
