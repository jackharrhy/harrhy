// Published pages are immutable. A candidate holds its own references
// until the caller accepts it. Dropping a failed revision does not change
// the previous one, and no page keeps the whole preceding revision alive.
package compiler

import "base:runtime"
import "core:mem"
import "core:slice"
import "../archive"
import "../lighting"
import "../mesh"
import "../solid"
import "../source"
import "../world"

Page :: struct($T: typeid) {
	refs: int,
	arena: mem.Dynamic_Arena,
	value: T,
}

create :: proc($T: typeid, storage: runtime.Allocator) -> ^Page(T) {
	p := new(Page(T),storage)
	p.refs = 1
	mem.dynamic_arena_init(&p.arena,storage,storage,block_size=4096,out_band_size=2048)
	return p
}

allocator :: proc(p: ^Page($T)) -> runtime.Allocator {
	return mem.dynamic_arena_allocator(&p.arena)
}

// A session has one publisher. Jobs which share one page must be joined
// before retaining or releasing it.
share :: proc(p: ^Page($T)) -> ^Page(T) {
	if p != nil { p.refs += 1 }
	return p
}

release :: proc(p: ^Page($T)) {
	if p == nil { return }
	p.refs -= 1
	assert(p.refs >= 0)
	if p.refs == 0 {
		storage := p.arena.block_allocator
		mem.dynamic_arena_destroy(&p.arena)
		free(p,storage)
	}
}

Surface :: struct {
	generation: int,
	geometry: world.Surface,
	missing: []string,
	spacing: f64,
	receiver: bool,
}
Terrain :: struct {
	grid: ^Page(Land),
	paint: ^Page(world.Paint),
	samples: []^Page([]byte),
	skirt: ^Page(Skirt),
}
Encoded :: struct {
	slot: int,
	input,output: archive.Batch,
	bytes: []byte,
}
Lane_Count :: struct { key: Key, indices: int }
Road_Trace :: struct {
	lanes: []Lane_Count,
	faces,projected: int,
}

State :: struct {
	document: Document,
	resolved: []^Page(Resource),
	preview, enclosed: bool,
	generation, index_generation: int,
	catalog: ^Page(world.Index),
	index: world.Index,
	cached_roads: bool,
	road_report: []Road_Trace,
	model_missing: []string,
	road_start,road_end: []world.Shade,
	env: world.Environment,
	tree: lighting.Tree,
	solids: []^Page(solid.Prior),
	fixed: []^Page(Surface),
	fields: []Terrain,
	roads: []^Page(^world.Revision),
	contact: ^Page(mesh.Snapshot),
	meshes: map[Key]^Page(Encoded),
	static: map[Key][]^Page(Surface),
	groups: ^Page(world.Instances),
	finishes: ^Page(Model_Finishes),
	atmosphere: ^Page(archive.Batch),
}

destroy :: proc(p: ^Page(State)) {
	if p == nil { return }
	s := &p.value
	for v in s.resolved { release(v) }
	for v in s.solids { release(v) }
	for v in s.fixed { release(v) }
	for v in s.fields {
		for p in v.samples { release(p) }
		release(v.grid)
		release(v.paint)
		release(v.skirt)
	}
	for v in s.roads { release(v) }
	for _,v in s.meshes { release(v) }
	release(s.catalog)
	release(s.contact)
	release(s.groups)
	release(s.finishes)
	release(s.atmosphere)
	release(p)
}

remember :: proc(b: ^Build) {
	context.allocator = b.durable
	s := b.next
	p := &b.space
	s.catalog = share(b.catalog)
	s.index_generation = b.old.index_generation if b.catalog == b.old.catalog else s.generation
	s.index = b.index
	if raw_data(s.index.items) != raw_data(s.catalog.value.items) {
		s.index.items = slice.clone(s.index.items)
		s.index.prints = slice.clone(s.index.prints)
		s.index.fields = slice.clone(s.index.fields)
		s.index.cuts = slice.clone(s.index.cuts)
	}
	s.env.lights = slice.clone(s.env.lights)
	s.tree = {slice.clone(p.tree.nodes),slice.clone(p.tree.leaves),slice.clone(p.tree.links)}
	s.solids = make([]^Page(solid.Prior),len(p.plan.items))
	s.fixed = make([]^Page(Surface),len(s.solids))
	s.fields = make([]Terrain,len(s.index.fields))
	s.roads = make([]^Page(^world.Revision),s.index.roads)
	s.meshes = make(map[Key]^Page(Encoded))
	s.static = make(map[Key][]^Page(Surface))
	for &item,i in p.plan.items {
		if item.previous >= 0 {
			old := b.old.solids[item.previous]
			same := item.same || (item.shape.kind == .None && old.value.value.kind == .None &&
			                      source.same(old.value.doc,b.resources[i].doc))
			if same && slice.equal(old.value.value.cuts,item.shape.cuts) {
				s.solids[i] = share(old)
				continue
			}
		}
		v := create(solid.Prior,b.permanent)
		s.solids[i] = v
		{
			context.allocator = allocator(v)
			body := item.shape
			body.cuts = slice.clone(body.cuts)
			body.cells = slice.clone(body.cells)
			body.prefix = slice.clone(body.prefix)
			v.value = {source.snapshot(b.resources[i].doc),body}
		}
	}
}
