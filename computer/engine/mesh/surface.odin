package mesh

import le "core:encoding/endian"
import la "core:math/linalg"

Point :: [3]f64

put_point :: proc(dst: []byte, p: Point) {
	for v,i in p { le.put_u32(dst[i*4:], .Little, transmute(u32)f32(v)) }
}

// Contacts follow the unlit CSG face, independent of material subdivision.
collide :: proc(dst: []byte, face: []Point, normal: Point) -> int {
	used := 0
	for i in 2..<len(face) {
		a, b, c := face[0], face[i-1], face[i]
		d := la.dot(la.cross(b-a, c-a), normal)
		if abs(d) < 1e-12 { continue }
		if d < 0 { b, c = c, b }
		for p in ([4]Point{a, b, c, normal}) {
			if len(dst) != 0 { put_point(dst[used:], p) }
			used += 12
		}
	}
	return used
}

panel :: proc(vertices, indices: []byte, first: u32, p: [4]Point, normal, paint: Point) {
	uv := [4][2]f32{{0,1}, {1,1}, {1,0}, {0,0}}
	for corner, i in p {
		v := vertices[36*i:][:36]
		put_point(v, corner)
		put_point(v[12:], normal)
		for x,k in uv[i] { le.put_u32(v[24+4*k:], .Little, transmute(u32)x) }
		for x,k in paint { v[32+k] = byte(clamp(x*255, 0, 255)) }
		v[35] = 255
	}
	flip := la.dot(la.cross(p[1]-p[0], p[2]-p[0]), normal) < 0
	order := [6]u32{0,2,1,0,3,2} if flip else [6]u32{0,1,2,0,2,3}
	for k,i in order { le.put_u32(indices[4*i:], .Little, first+k) }
}

// Both streams start each record with a brush-local vertex index.
rebase :: proc(indices, relays: []byte, first: u32) {
	if first == 0 { return }
	for stream,i in ([2][]byte{indices, relays}) {
		stride := 4 if i == 0 else 12
		for at := 0; at < len(stream); at += stride {
			id, _ := le.get_u32(stream[at:], .Little)
			le.put_u32(stream[at:], .Little, first+id)
		}
	}
}

// Cutter coordinates are tenths of a millimetre. Keep the same local
// projection when a factory part becomes loose or moves to another fixture.
// Sheet materials use the otherwise opaque alpha channel as a linear
// coordinate through the blank. Both the cutter and the drawing start at Z=0.
stock_depth :: proc(z, thickness: f32) -> byte {
    if thickness <= 0 { return 255 }
    return byte(clamp(255+255*z/thickness+0.5,0,255))
}

put_stock_uv :: proc(dst: []byte, p: [3]f32) {
    le.put_u32(dst,.Little,transmute(u32)((p.x+p.z*0.31)/4650))
    le.put_u32(dst[4:],.Little,transmute(u32)((p.y+p.z*0.89)/4650))
}
