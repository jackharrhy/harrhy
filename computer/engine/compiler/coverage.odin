// Optional authoring evidence. The report borrows text from the finished
// compile and can be inspected with the same KV3 tools as the source map.
package compiler

import "core:crypto/sha2"
import "core:encoding/hex"
import "core:fmt"
import "../../core/kv3"

@(private)
integer :: proc(b: ^kv3.Builder, key: string, v: $T) {
	kv3.put(b, key, .Int, {integer = i64(v)})
}

@(private)
real :: proc(b: ^kv3.Builder, key: string, v: f64) {
	kv3.put(b, key, .Float, {vector = {v, 0, 0, 0}})
}

@(private)
numbers :: proc(b: ^kv3.Builder, key: string, row: [$N]$T) {
	array := kv3.begin(b, key, .Array)
	for n in row { integer(b, "", n) }
	kv3.finish(b, array)
}

@(private)
role_record :: proc(b: ^kv3.Builder, r: ^Role) {
	i := kv3.begin(b, "", .Object)
	a := &r.actor
	integer(b, "id", a.id)
	integer(b, "kind", a.kind)
	integer(b, "flags", a.flags)
	integer(b, "first", r.first)
	integer(b, "count", r.count)
	kv3.put_point(b, "lo", a.lo)
	kv3.put_point(b, "hi", a.hi)
	kv3.put_point(b, "axis", a.axis)
	real(b, "rate", a.rate)
	real(b, "low", a.low)
	real(b, "high", a.high)
	kv3.put_text(b, "target", a.target)
	if a.mode != "" { kv3.put_text(b, "target_mode", a.mode) }
	if a.role != "" { kv3.put_text(b, "target_role", a.role) }
	if a.path != "" { kv3.put_text(b, "path", a.path) }
	kv3.finish(b, i)
}

@(private)
brush_record :: proc(b: ^kv3.Builder, s: ^Origin) {
	i := kv3.begin(b, "", .Object)
	if s.identified { integer(b, "id", s.id) }
	else { kv3.put(b, "id", .Null, {}) }
	kv3.put_text(b, "kind", s.kind)
	kv3.put_text(b, "def", s.def)
	kv3.put_text(b, "role", s.role)
	kv3.put_text(b, "name", s.name)
	kv3.put_text(b, "state", s.state)
	integer(b, "first_face", s.first_face)
	integer(b, "faces", s.faces)
	if s.sweep_faces >= 0 { integer(b, "sweep_faces", s.sweep_faces) }
	if s.projected_from >= 0 { integer(b, "projected_from", s.projected_from) }
	if s.skirt_mesh > 0 { integer(b, "skirt_mesh", s.skirt_mesh) }
	ranges := kv3.begin(b, "indices", .Object)
	for r in s.indices {
		numbers(b, fmt.aprintf("%d", r.mesh), [2]int{r.first, r.count})
	}
	kv3.finish(b, ranges)
	if s.instanced { numbers(b, "instances", s.instances) }
	kv3.finish(b, i)
}

coverage :: proc(out: ^Output) -> kv3.Document {
	s := &out.stats
	l := &s.layout
	b: kv3.Builder
	reserve(&b.nodes, 32 + len(s.sources)*16 + len(s.actors)*16)
	root := kv3.begin(&b, "", .Object)
	integer(&b, "print_bytes", l.print_bytes)
	integer(&b, "print_images", l.print_images)
	integer(&b, "cold_frame_bytes", l.frame)
	integer(&b, "live_frame_bytes", l.live_frame)
	integer(&b, "largest_mesh_packet", l.largest_packet)
	integer(&b, "draw_instances", l.instances)
	integer(&b, "contact_bytes", out.contact_bytes)
	kv3.put_text(&b, "default_mode", s.mode)
	real(&b, "light_spacing", s.spacing)
	grids := kv3.begin(&b, "terrain_grids", .Array)
	for g in s.grids { numbers(&b, "", g) }
	kv3.finish(&b, grids)
	integer(&b, "terrain_faces", s.terrain_faces)
	integer(&b, "terrain_bytes", s.field_bytes)
	integer(&b, "ground_samples", s.samples)
	integer(&b, "terrain_upload_bytes", l.terrain_upload)
	integer(&b, "sweep_upload_bytes", l.sweep_upload)
	integer(&b, "sweep_bytes", l.sweep_bytes)
	integer(&b, "sweep_faces", l.sweep_faces)
	integer(&b, "spawn_bytes", s.markers)
	h: sha2.Context_256
	digest: [32]byte
	sha2.init_256(&h)
	sha2.update(&h, s.contacts)
	sha2.final(&h, digest[:])
	kv3.put_text(&b, "collision_sha256", string(hex.encode(digest[:])))
	integer(&b, "faces", out.faces)
	integer(&b, "triangles", l.triangles)
	sources := kv3.begin(&b, "sources", .Array)
	for &row in s.sources { brush_record(&b, &row) }
	kv3.finish(&b, sources)
	roles := kv3.begin(&b, "actors", .Array)
	for &r in s.actors { role_record(&b, &r) }
	kv3.finish(&b, roles)
	integer(&b, "wires", out.wires)
	integer(&b, "relit_vertices", l.relit)
	missing := kv3.begin(&b, "missing_materials", .Array)
	for name, i in s.missing {
		if i == 0 || name != s.missing[i-1] { kv3.put_text(&b, "", name) }
	}
	kv3.finish(&b, missing)
	kv3.finish(&b, root)
	return b.nodes[:]
}
