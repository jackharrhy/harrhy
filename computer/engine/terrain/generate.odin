package terrain

import "core:mem"

// Convenience for Odin callers. One allocation owns every output slice.
// Use build directly when supplying existing buffers.
Generated :: struct {
	using output: Output,
	storage: []u32,
}

generate :: proc(p: ^Params, allocator := context.allocator) -> (Generated, bool) {
	l := layout(p.settings)
	vertex_bytes :: 2*size_of(Vec3) + 2*size_of(Vec2) + size_of([4]f32)
	bytes := vertex_bytes*(l.verts+l.skirt_verts) + size_of(i32)*(l.indices+l.skirt_indices) +
	         size_of(Vec3)*l.faces + 2*size_of(f32)*l.verts
	storage, err := make([]u32, bytes/size_of(u32), allocator)
	if err != nil { return {}, false }
	cursor := storage
	result := Generated{storage = storage}
	result.ground = mesh_view(&cursor, l.verts, l.indices)
	result.skirt = mesh_view(&cursor, l.skirt_verts, l.skirt_indices)
	result.faces = take(&cursor, Vec3, l.faces)
	result.heights = take(&cursor, f32, l.verts)
	result.road_dists = take(&cursor, f32, l.verts)
	assert(len(cursor) == 0)
	if !build(p, &result.output) {
		delete(storage, allocator)
		return {}, false
	}
	return result, true
}

@(private)
take :: proc(storage: ^[]u32, $T: typeid, count: int) -> []T {
	#assert(align_of(T) <= align_of(u32) && size_of(T)%size_of(u32) == 0)
	n := count * (size_of(T)/size_of(u32))
	result := mem.slice_data_cast([]T, storage^[:n])
	storage^ = storage^[n:]
	return result
}

@(private)
mesh_view :: proc(cursor: ^[]u32, verts, indices: int) -> Mesh {
	m: Mesh
	m.verts   = take(cursor, Vec3, verts)
	m.normals = take(cursor, Vec3, verts)
	m.uvs     = take(cursor, Vec2, verts)
	m.uv2s    = take(cursor, Vec2, verts)
	m.colors  = take(cursor, [4]f32, verts)
	m.indices = take(cursor, i32, indices)
	return m
}
