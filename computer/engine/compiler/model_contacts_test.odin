#+build !freestanding
package compiler

import "core:testing"
import "../wear"

@(test)
walkable_model_contacts :: proc(t: ^testing.T) {
	context.allocator = context.temp_allocator
	part := Model_Submesh{vertices = make([]byte, 108), indices = []u32{0,1,2}}
	// A single floor face has zero box volume. Its winding is opposite the
	// declared normal, as can happen when importing a back plane.
	for p, i in ([3]wear.Vec{{0,0,0},{1,0,0},{0,0,1}}) {
		v := transmute([32]byte)wear.Model_Vertex{p, {0,1,0}, {}}
		copy(part.vertices[i*36:], v[:])
	}
	m := Model_Mesh{submeshes = []Model_Submesh{part}}
	pl := Model_Placement{pos = {4,2,3}, has_pos = true, scale = {2,1,1}}
	buf: [dynamic]byte
	model_contacts(&buf, &m, pl.pos, pl.rot, pl.scale)
	testing.expect(t, len(buf) == 0)
	testing.expect(t, model_mesh_contacts(&buf, &m, pl) == "")
	testing.expect(t, len(buf) == 48)
	if len(buf) != 48 { return }
	raw: [48]byte
	copy(raw[:], buf[:])
	face := transmute([4]wear.Vec)raw
	testing.expect(t, face == [4]wear.Vec{{4,2,3},{4,2,4},{6,2,3},{0,1,0}})
	part.indices[2] = 3
	testing.expect(t, model_mesh_contacts(&buf, &m, pl) == "invalid model vertex index")
}
