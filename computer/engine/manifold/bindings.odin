// Subset of the upstream Manifold C ABI used by the host authoring tools.
// Placement constructors use request-local storage. C++ owns internal vectors.
package manifold

when ODIN_OS == .Darwin { foreign import lib { "system:computer_geometry", "system:c++" } }
else when ODIN_OS == .Windows { foreign import lib "system:computer_geometry.lib" }
else { foreign import lib { "system:computer_geometry", "system:stdc++" } }

@(private)
Vec3 :: struct { x,y,z: f64 }
@(private)
Pair :: struct { first, second: rawptr }
@(private)
Operation :: enum i32 { Add, Subtract }
@(private)
Fill :: enum i32 { Positive = 2 }

@(default_calling_convention="c", link_prefix="manifold_", private)
foreign lib {
	manifold_size :: proc() -> int ---
	destruct_manifold :: proc(obj: rawptr) ---
	manifold_vec_size :: proc() -> int ---
	destruct_manifold_vec :: proc(obj: rawptr) ---
	meshgl_size :: proc() -> int ---
	destruct_meshgl :: proc(obj: rawptr) ---
	meshgl64_size :: proc() -> int ---
	destruct_meshgl64 :: proc(obj: rawptr) ---
	simple_polygon_size :: proc() -> int ---
	destruct_simple_polygon :: proc(obj: rawptr) ---
	polygons_size :: proc() -> int ---
	destruct_polygons :: proc(obj: rawptr) ---
	cross_section_size :: proc() -> int ---
	destruct_cross_section :: proc(obj: rawptr) ---
	cross_section_vec_size :: proc() -> int ---
	destruct_cross_section_vec :: proc(obj: rawptr) ---
	box_size :: proc() -> int ---
	destruct_box :: proc(obj: rawptr) ---

	meshgl :: proc(dst, vertices: rawptr, n, stride: int, indices: [^]u32, triangles: int) -> rawptr ---
	meshgl_merge :: proc(dst, src: rawptr) -> rawptr ---
	of_meshgl :: proc(dst, mesh: rawptr) -> rawptr ---
	get_meshgl :: proc(dst, body: rawptr) -> rawptr ---
	get_meshgl64 :: proc(dst, body: rawptr) -> rawptr ---
	meshgl_num_prop :: proc(mesh: rawptr) -> int ---
	meshgl_num_vert :: proc(mesh: rawptr) -> int ---
	meshgl_num_tri :: proc(mesh: rawptr) -> int ---
	meshgl_vert_properties :: proc(dst, mesh: rawptr) -> rawptr ---
	meshgl_tri_verts :: proc(dst, mesh: rawptr) -> rawptr ---
	meshgl64_num_prop :: proc(mesh: rawptr) -> int ---
	meshgl64_num_vert :: proc(mesh: rawptr) -> int ---
	meshgl64_num_tri :: proc(mesh: rawptr) -> int ---
	meshgl64_vert_properties :: proc(dst, mesh: rawptr) -> rawptr ---
	meshgl64_tri_verts :: proc(dst, mesh: rawptr) -> rawptr ---

	manifold_empty_vec :: proc(dst: rawptr) -> rawptr ---
	manifold_vec_push_back :: proc(vec, body: rawptr) ---
	boolean :: proc(dst, a, b: rawptr, op: Operation) -> rawptr ---
	batch_boolean :: proc(dst, vec: rawptr, op: Operation) -> rawptr ---
	split_by_plane :: proc(dst0, dst1, body: rawptr, x,y,z,d: f64) -> Pair ---
	status :: proc(body: rawptr) -> i32 ---
	is_empty :: proc(body: rawptr) -> i32 ---
	volume :: proc(body: rawptr) -> f64 ---
	bounding_box :: proc(dst, body: rawptr) -> rawptr ---
	box_min :: proc(box: rawptr) -> Vec3 ---
	box_max :: proc(box: rawptr) -> Vec3 ---

	simple_polygon :: proc(dst, data: rawptr, count: int) -> rawptr ---
	polygons :: proc(dst: rawptr, paths: [^]rawptr, count: int) -> rawptr ---
	cross_section_empty_vec :: proc(dst: rawptr) -> rawptr ---
	cross_section_vec_push_back :: proc(vec, section: rawptr) ---
	cross_section_of_polygons :: proc(dst, paths: rawptr, fill: Fill) -> rawptr ---
	cross_section_batch_boolean :: proc(dst, vec: rawptr, op: Operation) -> rawptr ---
	cross_section_to_polygons :: proc(dst, section: rawptr) -> rawptr ---
	extrude :: proc(dst, paths: rawptr, height: f64, steps: i32, twist, sx, sy: f64) -> rawptr ---
	transform :: proc(dst, body: rawptr, xx,xy,xz,yx,yy,yz,zx,zy,zz,tx,ty,tz: f64) -> rawptr ---
}

@(private)
storage :: proc(bytes: int) -> rawptr {
	return raw_data(make([]u64,(bytes+7)/8))
}
