package irradiance

import "core:math"

// The wire stores vertex and index counts as u32. Even a square
// grid must fit six indices per quad. Keep the estimate and mesh identical.
segments :: proc(length, step: f64) -> int {
    if step <= 0 { return 1 }
    return int(clamp(math.ceil(length/step),1,math.sqrt(f64(0xffffffff)/6)))
}

Point :: [3]f64
Light :: struct {
	pos, rgb: Point,
	energy, range: f64,
	axis: Point,
	cone, decay: f64,
	shadows, vpl, same_emitter: bool,
}
Plane :: [4]f64
// Position, normal, paint, coating slot and self-emission.
Sample :: [11]f64

CONTACT_RADIUS :: 1.35

// Packet for the shared sampler. The header contains three ambient
// samples for side, up and down, followed by the contact distance.
packet :: proc(dst: []f64, lights: []Light, nodes: []f64, ambient: [3]Point, contact: bool, spacing: f64) {
	dst[0], dst[1], dst[2] = f64(len(lights)), f64(len(nodes)), spacing
	for c, i in ambient {
		for v, j in c { dst[3+3*i+j] = v }
	}
	dst[12] = CONTACT_RADIUS if contact else 0
	for &l, i in lights {
		p := dst[13+14*i:]
		copy(p[:3], l.pos[:])
		copy(p[3:6], l.rgb[:])
		p[6], p[7] = l.energy, l.range
		copy(p[8:11], l.axis[:])
		p[11], p[12] = l.cone, l.decay
		p[13] = f64(u32(l.shadows) | (u32(l.vpl) << 1) | (u32(l.same_emitter) << 2))
	}
	copy(dst[13+14*len(lights):], nodes)
}

// Check both fall-through and escape paths before publishing an edited BVH.
// Each interior node spans exactly two consecutive subtrees.
valid_packet :: proc(data: []f64) -> bool {
	if len(data) < 13 { return false }
	for x in data { if !(abs(x) <= math.F32_MAX) { return false } }
	if data[0] < 0 || data[0] > f64((len(data)-13)/14) || data[0] != math.floor(data[0]) { return false }
	for i in 0..<int(data[0]) {
		flags := data[13+14*i+13]
		if flags < 0 || flags > 5 || flags != math.floor(flags) { return false }
		if flags >= 4 {
			if i == 0 { return false }
			a,b := 13+14*i,13+14*(i-1)
			if u32(data[b+13]) & 3 != u32(flags) & 3 { return false }
			for k in 3..<13 { if data[a+k] != data[b+k] { return false } }
		}
	}
	nodes := data[13+14*int(data[0]):]
	if data[1] != f64(len(nodes)) { return false }
	for i := 0; i < len(nodes); {
		if len(nodes)-i < 8 { return false }
		end, planes := nodes[i+6], nodes[i+7]
		if end < f64(i+8) || end > f64(len(nodes)) || end != math.floor(end) { return false }
		if i == 0 && int(end) != len(nodes) { return false }
		if end == f64(i+8)+4*planes && planes == math.floor(planes) {
			i = int(end)
		} else {
			if planes != 0 || int(end)-i < 24 { return false }
			right := nodes[i+8+6]
			if right < f64(i+16) || right > end-8 || right != math.floor(right) || nodes[int(right)+6] != end { return false }
			i += 8
		}
	}
	return true
}
