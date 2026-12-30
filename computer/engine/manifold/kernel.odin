package manifold

import "core:fmt"
import "core:math"
import "../solid"

// One arena per edit. Object handles index this request's bodies and never
// enter the room file. Every constructed body has exactly one destructor.
Session :: struct {
	bodies: [dynamic]rawptr,
}

close :: proc(s: ^Session) {
	for body in s.bodies { destruct_manifold(body) }
	delete(s.bodies)
	s^ = {}
}

@(private)
bounds :: proc(body: rawptr) -> solid.Bounds {
	box := bounding_box(storage(box_size()),body)
	defer destruct_box(box)
	lo,hi := box_min(box),box_max(box)
	return {{lo.x,lo.y,lo.z},{hi.x,hi.y,hi.z}}
}

@(private)
keep :: proc(s: ^Session, body: rawptr) -> (solid.Object,string) {
	obj := solid.Object{handle=len(s.bodies)}
	append(&s.bodies,body)
	if code := status(body); code != 0 { return {},fmt.aprintf("invalid brush solid (%d)",code) }
	obj.empty = is_empty(body) != 0
	if !obj.empty { obj.extent,obj.volume = bounds(body),volume(body) }
	return obj,""
}

@(private)
add_mesh :: proc(vec: rawptr, part: solid.Triangles) -> string {
	if len(part.indices)<12 || len(part.indices)%3 != 0 { return "bad solid" }
	for p in part.vertices {
		for v in p { if math.is_nan(v) || math.is_inf(v) { return "non-finite brush" } }
	}
	for v in part.indices { if int(v)>=len(part.vertices) { return "invalid brush index" } }
	src := meshgl(storage(meshgl_size()),raw_data(part.vertices),len(part.vertices),3,raw_data(part.indices),len(part.indices)/3)
	defer destruct_meshgl(src)
	joined := meshgl_merge(storage(meshgl_size()),src)
	defer destruct_meshgl(joined)
	body := of_meshgl(storage(manifold_size()),joined)
	defer destruct_manifold(body)
	if status(body) != 0 || is_empty(body) != 0 { return "brush is not a closed solid" }
	manifold_vec_push_back(vec,body)
	return ""
}

@(private)
read_mesh :: proc(body: rawptr) -> (out: solid.Answer) {
	mesh := get_meshgl(storage(meshgl_size()),body)
	defer destruct_meshgl(mesh)
	if meshgl_num_prop(mesh) != 3 { return {err="expected position-only mesh"} }
	out.mesh.vertices = make([][3]f32,meshgl_num_vert(mesh))
	out.mesh.indices = make([]u32,meshgl_num_tri(mesh)*3)
	if len(out.mesh.vertices)>0 { meshgl_vert_properties(raw_data(out.mesh.vertices),mesh) }
	if len(out.mesh.indices)>0 { meshgl_tri_verts(raw_data(out.mesh.indices),mesh) }
	return
}

@(private)
query :: proc(user: rawptr, q: ^solid.Query) -> (out: solid.Answer) {
	s := cast(^Session)user
	body: rawptr
	switch q.op {
	case .Join:
		items := manifold_empty_vec(storage(manifold_vec_size()))
		defer destruct_manifold_vec(items)
		for part in q.mesh {
			if issue := add_mesh(items,part); issue != "" { return {err=issue} }
		}
		body = batch_boolean(storage(manifold_size()),items,.Add)
	case .Glyph:
		body,_,out.err = letter_body(q,nil)
		if out.err != "" { return }
	case .Difference, .Union:
		op: Operation = .Subtract if q.op == .Difference else .Add
		body = boolean(storage(manifold_size()),s.bodies[q.a],s.bodies[q.b],op)
	case .Split:
		p := q.plane
		pair := split_by_plane(storage(manifold_size()),storage(manifold_size()),s.bodies[q.a],p.x,p.y,p.z,p.w)
		out.second,out.err = keep(s,pair.second)
		if out.err != "" { destruct_manifold(pair.first); return }
		body = pair.first
	case .Read: return read_mesh(s.bodies[q.a])
	}
	out.first,out.err = keep(s,body)
	return
}

edit :: proc(src: []byte) -> ([]byte,string) {
	s: Session
	defer close(&s)
	return solid.request({&s,query},src)
}
