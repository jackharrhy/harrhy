// The skirt fills the horizon. It contributes no collision or picking data.
package world

import le "core:encoding/endian"
import "core:math"
import "../lighting"
import "../irradiance"
import "../mesh"
import "../material"

Skirt_Input :: struct {
	grid: Ground,
	finish: material.Finish,
	scene: lighting.Scene,
	points, normals: [][3]f32,
	colors: [][4]f32,
	wear: [][2]f32,
	indices: []i32,
	prior: []byte,
	blocks: []Block,
	restore: bool,
}
Skirt_Output :: struct {
	vertices, indices: []byte,
	blocks: []Block,
	restored: bool,
	err: string,
}

@(private)
current :: proc(s: ^Skirt_Input) -> bool {
	if len(s.blocks) == 0 { return false }
	for &b in s.blocks {
		if !affected(&s.scene, b.bounds) { continue }
		for v in s.points[b.first:b.end] {
			p := mesh.Point(v)
			if affected(&s.scene, {p,p}) { return false }
		}
	}
	return true
}

// The inner edge shares the post-sculpt normals of the lattice.
@(private)
attributes :: proc(s: ^Skirt_Input, i: int) -> (mesh.Point, [6]byte) {
	g := &s.grid
	p := s.points[i]
	x := max(0, math.round((p.x-g.origin.x)/g.step.x))
	z := max(0, math.round((p.z-g.origin.y)/g.step.y))
	if x < f32(g.cols) && z < f32(g.rows) {
		id := int(z)*g.cols+int(x)
		if g.points[id] == p { return normal(g, id), masks(g.colors[id], g.wear[id]) }
	}
	return mesh.Point(s.normals[i]), masks(s.colors[i], s.wear[i])
}

project_skirt :: proc(src: ^Skirt_Input, light: irradiance.View) -> (out: Skirt_Output) {
	count := len(src.points)
	if !valid_grid(&src.grid) || len(src.normals) != count || len(src.colors) != count ||
	   len(src.wear) != count || len(src.indices)%3 != 0 {
		out.err = "invalid terrain skirt"
		return
	}
	if src.restore && current(src) { out.restored = true; return }
	out.vertices = make([]byte, count*36)
	out.indices = make([]byte, len(src.indices)*4)
	layered := src.finish.tile > ATLAS
	if layered && len(src.blocks) == 0 { out.blocks = blocks(src.points, BLOCK) }
	for v, i in src.points {
		dst := out.vertices[i*36:][:36]
		p := mesh.Point(v)
		if len(src.prior) == len(out.vertices) && !affected(&src.scene, {p,p}) {
			copy(dst, src.prior[i*36:][:36])
			continue
		}
		if !finite(v) || !finite(src.normals[i]) { out.err = "invalid terrain skirt vertex"; return }
		n, mask := attributes(src, i)
		for a, j in v { mesh.put_float(dst[4*j:], a) }
		if layered {
			color := ground_shade(p, n, src.finish.tint, light)
			sky, _ := le.get_u32(color[4:], .Little)
			mesh.ground_normal(dst[12:24], ([3]f32)(n), sky)
			for j in 0..<2 {
				k := j*3
				uv := u32(mask[k]) | u32(mask[k+1])<<8 | u32(mask[k+2])<<16
				mesh.put_float(dst[24+4*j:], f32(uv))
			}
			copy(dst[32:], color[:4])
		} else {
			for a, j in n { mesh.put_float(dst[12+4*j:], f32(a)) }
			mesh.put_float(dst[24:], v.x*f32(src.finish.scale))
			mesh.put_float(dst[28:], v.z*f32(src.finish.scale))
			irradiance.illuminate(dst[32:], p, n, src.finish.tint, light)
		}
	}
	for index, i in src.indices {
		if index < 0 || int(index) >= count { out.err = "invalid terrain skirt index"; return }
		// Reverse the last two corners to match the grid winding.
		at := i-i%3+(3-i%3)%3
		le.put_u32(out.indices[4*at:], .Little, u32(index))
	}
	return
}
