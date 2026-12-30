// A project supplies an expanded document, decoded assets and a target
// profile. One compilation owns both the mesh and collision transactions.
package compiler

import "base:runtime"
import "core:strings"
import "../../core/kv3"
import "../archive"
import "../cartridge"
import "../irradiance"
import "../lighting"
import "../material"
import "../mesh"
import "../panel"
import "../props"
import "../project"
import "../source"
import "../world"

Key :: props.Key
SKY :: 0x0100_0000
DECAL :: 0x1800_0000
EDIT :: 0x4000_0000
STATIC :: 0x00f0_0000

Model_Submesh :: struct {
	vertices: []byte, // packed 36B Vertex stream (pos, normal, real uv, rgba)
	indices: []u32,
	material: string,
}

Model_Mesh :: struct {
	submeshes: []Model_Submesh,
}

Resource :: struct {
	doc: kv3.Document,
	glyph: []f64,
	children: []world.External,
	dem, poster: []byte,
	poster_id: [32]byte,
	device: ^panel.Device,
	model: ^Model_Mesh,
}

Limits :: struct {
	frame, file, instances, batch, response, scratch, tx: int,
}

Change :: struct {
	kind: enum u32 { Full, Move, Insert, Remove },
	at: int,
}

Input :: struct {
	game, defaults, environment, wires: kv3.Document,
	id: string,
	resources: []Resource,
	bindings: []material.Binding,
	neutral: u32,
	layers: bool,
	limits: Limits,
	change: Change,
	preview, report, live: bool,
	dispatch: world.Dispatch,
}

from_project :: proc(a: ^project.Assets) -> Input {
	return {
		game=a.game,defaults=a.defaults,bindings=a.library.bindings,
		neutral=u32(len(a.library.sheets)),layers=a.library.layers[0] != 0,
	}
}

Output :: struct {
	sea: f32,
	fog: [2][4]f32,
	reflectors: [][7]f32,
	lens: lighting.Optics,
	data: []byte,
	regions: []archive.Region,
	document: cartridge.Document,
	controller: string,
	traces: int,
	named, reusable: bool,
	contact_bytes, faces, actors, wires, mills, mounts: int,
	stats: Statistics,
	err: string,
}

Model_Sub_Key :: struct {
	model: rawptr,
	sub: u32,
	tex: u32,
}
Model_Placement :: struct {
	pos, rot, scale: [3]f64,
	has_pos, has_rot: bool,
	patina: byte,
}
Model_Inst_Group :: struct {
	wear: bool,
	tex: u32,
	vertices: []byte,
	indices: []u32,
	placements: [dynamic]Model_Placement,
}

Build :: struct {
	input: ^Input,
	old, next: ^State,
	permanent,durable: runtime.Allocator,
	index: world.Index,
	catalog: ^Page(world.Index),
	paths: map[string]mesh.Track,
	defs: map[string]kv3.Document,
	resources: []Resource,
	library: map[string]material.Finish,
	resolver: Resolver,
	space: world.Projection,
	exposure: world.Exposure,
	light, day: irradiance.View,
	land: []mesh.Grid,
	fixed: []^Page(Surface),
	owners: [][]u32,
	parts: map[Key]^Batch,
	model_groups: map[Model_Sub_Key]^Model_Inst_Group,
	model_group_order: [dynamic]Model_Sub_Key,
	same_land,presets,saw_road,restore_roads: bool,
	move: int,
	posters: []u32,
	contacts: [dynamic]byte,
	actor_list: [dynamic]Role,
	panels: map[u32]^panel.Board,
	edits: [dynamic]cartridge.Brush,
	groups: world.Instances,
	palette: []world.Shade,
	road_palette: world.Road_Palette,
	strips: u32,
	pages: [dynamic][]byte,
	room: archive.Room,
	sources: []Record,
	measures: [dynamic][3]u32,
	skipped: [dynamic]string,
	at, placement: int,
	live, subdivide: bool,
	spacing: f64,
	fault: string,
}

Resolver :: struct {
	library: map[string]material.Finish,
	missing: [dynamic]string,
}

resolve :: proc(user: rawptr,name, fallback: string) -> material.Finish {
	r := cast(^Resolver)user
	if name == "" { return {tint=props.WHITE,scale=0.5} }
	raw := name
	if f,ok := r.library[material.key(material.normalize(name))]; ok { return f }
	if fallback != "" {
		raw = fallback
		if f,ok := r.library[material.key(material.normalize(raw))]; ok { return f }
	}
	append(&r.missing,raw)
	return {tint=props.WHITE,scale=0.5}
}

materials :: proc(b: ^Build) -> material.Resolver { return {&b.resolver,resolve} }

// Copy borrowed names into the same page as sampled paths and lights.
// A single verified vector edit affects only the sampling estimate.
catalog :: proc(b: ^Build, src: ^world.Input) -> string {
	if b.input.change.kind != .Full { return patch(b,src) }
	b.catalog = create(world.Index,b.permanent)
	context.allocator = allocator(b.catalog)
	err: string
	q := &b.catalog.value
	q^,err = world.index(src,b.input.bindings)
	if err != "" { return err }
	q.mode = strings.clone(q.mode)
	for &path in q.paths { path.key = strings.clone(path.key) }
	for &item in q.items {
		item.path = strings.clone(item.path)
		for &name in item.materials { name = strings.clone(name) }
	}
	b.index = q^
	return ""
}

setup :: proc(b: ^Build) -> string {
	input := b.input
	for entry in input.bindings {
		if entry.picker != "" { b.library[entry.picker] = entry.finish }
	}
	for entry in input.bindings { b.library[entry.key] = entry.finish }
	b.resolver.library = b.library
	for rule in source.elements(input.game,"entities") {
		name := kv3.text(rule,0,"def")
		if name not_in b.defs { b.defs[name] = rule }
	}
	b.move = -1
	b.resources = input.resources
	docs := make([]kv3.Document,len(input.resources))
	for &r,i in b.resources { docs[i] = r.doc }
	err: string
	description := world.Input{input.game,input.defaults,input.environment,docs,input.id,input.limits.response/16,input.preview}
	err = catalog(b,&description)
	if err != "" { return err }
	for path in b.index.paths { b.paths[path.key] = path.track }
	b.live = input.live
	b.subdivide = input.preview && b.index.relay < 0
	b.spacing = lighting.spacing(b.index.sampling,input.limits.frame,b.index.sky.light_spacing)
	b.day = irradiance.view(world.packet(([]lighting.Light{b.index.sky.sun}),nil,&b.index.sky,0))
	return ""
}

// The caller keeps previous alive for the duration of the call. Output
// borrows the input, the calling arena and the returned revision. Accept
// or discard the revision only after consuming the output.
compile :: proc(input: ^Input, previous: ^Page(State), storage: runtime.Allocator) -> (out: Output, next: ^Page(State)) {
	empty: State
	base := Build{input=input, old=&empty, permanent=storage}
	// Bakes may borrow caller-owned mesh streams. Only a preview retains
	// all the inputs required to solve the next edit in this project.
	if input.preview && previous != nil && previous.value.preview { base.old = &previous.value }
	out.err = setup(&base)
	defer release(base.catalog)
	if out.err != "" { out.err = strings.clone(out.err); return }
	for {
		b := base
		next = create(State,storage)
		b.next,b.durable = &next.value,allocator(next)
		b.next.preview = input.preview
		b.next.generation = b.old.generation+1
		retry: Retry
		out.err = prepare(&b)
		if out.err == "" { out.err = make_land(&b) }
		if out.err == "" {
			partition(&b)
			out.err = objects(&b)
		}
		if out.err == "" { retry,out.err = assemble(&b,&out) }
		if out.err != "" {
			out = {err=strings.clone(out.err)}
			destroy(next)
			next = nil
			return
		}
		if retry == .None { return }
		destroy(next)
		switch retry {
		case .Merge: base.subdivide = false
		case .Coarser: base.spacing = 0 if base.spacing >= 12 else 2*base.spacing
		case .None: unreachable()
		}
	}
}
