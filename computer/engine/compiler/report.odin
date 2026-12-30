package compiler

import "core:slice"
import "../../core/kv3"
import "../actors"
import "../archive"
import "../props"
import "../source"
import "../world"

Role :: struct {
	actor: actors.Actor,
	first,count: int,
}
Range :: struct { mesh,first,count: int }
Origin :: struct {
	id: i64,
	kind,def,role,name,state: string,
	first_face,faces,sweep_faces,projected_from,skirt_mesh: int,
	indices: []Range,
	instances: [4]int,
	identified,instanced: bool,
}
Record :: struct {
	using origin: Origin,
	starts: map[Key]int,
}
Statistics :: struct {
	layout: archive.Layout,
	actors: []Role,
	sources: []Origin,
	missing,skipped: []string,
	grids: [][3]u32,
	contacts: []byte,
	mode: string,
	spacing: f64,
	field_bytes,terrain_faces,samples,markers: int,
}

start :: proc(b: ^Build,d: kv3.Document) -> (r: Record) {
	r.kind = kv3.text(d,0,"kind")
	if b.input.report || r.kind == "ent" { r.def = kv3.text(d,0,"entity_def") }
	r.first_face = len(b.contacts)/48
	if b.input.report {
		r.sweep_faces,r.projected_from = -1,-1
		r.role,r.name = kv3.text(d,0,"role"),kv3.text(d,0,"name")
		r.id = source.integer(d,"id",0)
		i := kv3.get(d,0,"id")
		r.identified = i >= 0 && d[i].kind == .Int
		for key,batch in b.parts { r.starts[key] = count(batch) }
	}
	r.state = "geometry"
	return r
}

// Attribute actual uploaded indices in reverse source order. A shared
// instance stream contributes its full model to each nonempty placement.
statistics :: proc(b: ^Build, layout: archive.Layout, ordered: []Key) -> (s: Statistics) {
	s.layout,s.spacing,s.skipped = layout,b.spacing,b.skipped[:]
	if !b.input.report { return }
	s.actors,s.grids,s.contacts = b.actor_list[:],b.measures[:],b.contacts[:]
	s.mode,s.samples,s.markers = b.index.mode,len(b.palette),len(b.index.markers)
	for g in s.grids { s.terrain_faces += 2*int(g.y*g.z) }
	for page in b.pages { s.field_bytes += len(page) }
	s.missing = b.resolver.missing[:]
	slice.sort(s.missing)
	s.sources = make([]Origin,len(b.sources))
	ends := make([]int,len(ordered))
	for key,j in ordered {
		if key.owner&0x8000_0000 == 0 { ends[j] = count(b.parts[key]) }
	}
	end := len(s.contacts)/48
	for i := len(b.sources)-1; i >= 0; i -= 1 {
		r := &b.sources[i]
		r.faces,end = end-r.first_face,r.first_face
		ranges: [dynamic]Range
		for k,j in ordered {
			// Match the IDs written to the archive, including the gap
			// reserved for program meshes after the first 60 room pages.
			mesh := int(archive.mesh_id(j+1))
			if k.owner >= world.GROUP && k.owner < props.PORTAL_MESH {
				if r.instanced && r.instances.z > 0 && k.owner == world.GROUP+u32(r.instances.x) {
					append(&ranges,Range{mesh,0,ends[j]})
				}
				continue
			}
			first := r.starts[k]
			if ends[j] > first {
				append(&ranges,Range{mesh,first,ends[j]-first})
				if r.kind == "terrain" && (k.owner == 0 || k.owner >= world.SKIRT && k.owner < world.SWEEP) {
					r.skirt_mesh = mesh
				}
			}
			ends[j] = first
		}
		r.indices = ranges[:]
		s.sources[i] = r.origin
	}
	return
}
