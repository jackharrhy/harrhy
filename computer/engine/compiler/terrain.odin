package compiler

import "core:fmt"
import "core:math"
import "../heightfield"
import "core:slice"
import "../../core/kv3"
import "../material"
import "../mesh"

import "../source"
import "../terrain"
import "../world"

Land :: struct {
	dem: []byte,
	curves: [][][4]f32,
	grid: world.Ground,
	axes: terrain.Axes,
	skirt: terrain.Mesh,
}
Skirt :: struct {
	finish: material.Finish,
	vertices: []byte,
	blocks: []world.Block,
}

@(private)
buffers :: proc(n,indices: int,skirt: bool) -> terrain.Mesh {
	short := context.temp_allocator
	normals := context.allocator if skirt else short
	return {
		verts=make([][3]f32,n),normals=make([][3]f32,n,normals),
		uvs=make([][2]f32,n,short),uv2s=make([][2]f32,n),
		colors=make([][4]f32,n),indices=make([]i32,indices,normals),
	}
}

@(private)
same_curves :: proc(a,b: [][][4]f32) -> bool {
	if len(a) != len(b) { return false }
	for track,i in a {
		if string(slice.reinterpret([]byte,track)) != string(slice.reinterpret([]byte,b[i])) { return false }
	}
	return true
}

@(private)
survey_axes :: proc(b: ^Build,i: int) -> (axes: terrain.Axes) {
	r := &b.resources[i]
	name := kv3.text(r.doc,0,"heightmap")
	if name == "" || len(b.index.fields)<2 { return }
	header,ok := heightfield.read_header(r.dem)
	if !ok { return }
	lo,hi,_ := source.bounds(r.doc)
	step := header.cell_size
	if step <= 0 || f32(source.number(r.doc,"cell_size",f64(step))) != step { return }
	for &axis,k in axes {
		dim := 2*k
		first,last := f32(lo[dim]),f32(hi[dim])
		base := header.min_x if k==0 else header.min_z
		if !(last>first && last-first<=step*1024) { return {} }
		cuts := make([dynamic]f32,0,16)
		append(&cuts,first,last)
		for other in b.index.fields {
			doc := b.resources[other].doc
			if kv3.text(doc,0,"heightmap") != name { continue }
			a,c,valid := source.bounds(doc)
			if !valid { continue }
			for point in ([2]f32{f32(a[dim]),f32(c[dim])}) {
				if point>first && point<last { append(&cuts,point) }
			}
		}
		start := math.floor((first-base)/step)
		for n in 1..=1024 {
			q := base+(start+f32(n))*step
			if q>=last { break }
			if q>first { append(&cuts,q) }
		}
		slice.sort(cuts[:])
		used := 0
		for v in cuts {
			if used==0 || cuts[used-1] != v { cuts[used]=v; used+=1 }
		}
		axis = cuts[:used]
	}
	return
}

@(private)
make_grid :: proc(b: ^Build,i: int) -> string {
	r := &b.resources[i]
	axes := survey_axes(b,i)
	if len(axes[0])>1025 || len(axes[1])>1025 { return "shared terrain axes exceed the field format" }
	dst := &b.next.fields[b.index.items[i].field-1]
	previous := b.space.plan.items[i].previous
	j := int(b.old.index.items[previous].field)-1 if previous >= 0 else -1
	if j>=0 && b.old.fields[j].grid != nil {
		old := b.old.fields[j].grid.value.axes
		if !slice.equal(axes[0],old[0]) || !slice.equal(axes[1],old[1]) { j = -1 }
	}
	// A verified patch cannot change paths or the terrain definition.
	// Still check the external heightmap, which may change independently.
	if b.catalog == b.old.catalog && j >= 0 {
		if prior := b.old.fields[j].grid; prior != nil && string(prior.value.dem) == string(r.dem) {
			dst.grid = share(prior)
			return ""
		}
	}
	curves: [dynamic][][4]f32
	for rule in source.elements(r.doc,"flatten_paths") {
		key,ok := kv3.as_string(rule,0)
		if !ok { key = kv3.text(rule,0,"path_id") }
		if key not_in b.paths { return fmt.aprintf("missing grading path %s",key) }
		append(&curves,b.paths[key].points)
	}
	if j >= 0 {
		if prior := b.old.fields[j].grid; prior != nil && source.same(r.doc,b.old.solids[previous].value.doc) &&
		   string(prior.value.dem) == string(r.dem) && same_curves(prior.value.curves,curves[:]) {
			dst.grid = share(prior)
			return ""
		}
	}
	p,err := world.landscape(r.doc,r.dem,curves[:])
	if err != "" { return err }
	size := terrain.layout(p.settings,axes)
	dst.grid = create(Land,b.permanent)
	land := &dst.grid.value
	context.allocator = allocator(dst.grid)
	land.dem = slice.clone(r.dem)
	for axis,k in axes { land.axes[k] = slice.clone(axis) }
	land.curves = make([][][4]f32,len(curves))
	for t,k in curves { land.curves[k] = slice.clone(t) }
	out := terrain.Output{
		ground=buffers(size.verts,size.indices,false),skirt=buffers(size.skirt_verts,size.skirt_indices,true),
		faces=make([][3]f32,size.faces,context.temp_allocator),
		heights=make([]f32,size.verts,context.temp_allocator),
		road_dists=make([]f32,size.verts,context.temp_allocator),
	}
	if !terrain.build(&p,&out,axes) { return "invalid terrain" }
	if wear := f32(source.number(r.doc,"weathering",0)); wear > 0 {
		terrain.weather(out.ground,p.seed,wear)
		terrain.weather(out.skirt,p.seed,wear)
	}
	g := &out.ground
	land.grid = {g.verts,g.colors,g.uv2s,size.cols,size.rows,size.lo,size.step,slice.clone(g.normals)}
	land.skirt = out.skirt
	return ""
}

make_land :: proc(b: ^Build) -> string {
	b.land = make([]mesh.Grid,len(b.index.fields))
	for i,slot in b.index.fields {
		if err := make_grid(b,i); err != "" { return err }
		g := &b.next.fields[slot].grid.value.grid
		pitch: f32
		for x in 1..<g.cols { pitch = max(pitch,g.points[x].x-g.points[x-1].x) }
		for z in 1..<g.rows { pitch = max(pitch,g.points[z*g.cols].z-g.points[(z-1)*g.cols].z) }
		b.land[slot] = {g.points,u32(g.cols),u32(g.rows),g.colors,g.normals,pitch}
	}
	return ""
}

@(private)
finish :: proc(b: ^Build,name: string,terrain: bool) -> material.Finish {
	f := material.resolve(materials(b),name)
	if f.tile == 0 { f.tile = b.input.neutral }
	if terrain {
		f = material.painted(f,material.tint(b.resources[b.at].doc))
		if b.input.layers && f.tile != 0 { f.tile += world.ATLAS }
	}
	return f
}

@(private)
skirt :: proc(b: ^Build, dst: ^Terrain,old: Terrain, m: material.Finish) -> string {
	land := &dst.grid.value
	g := &land.skirt
	if len(g.indices) == 0 { return "" }
	owner := world.SKIRT+u32(len(b.measures)) if m.tile > world.ATLAS else 0
	key := Key{m.tile,owner}
	input := world.Skirt_Input{grid=land.grid,finish=m,scene=b.exposure.scene,points=g.verts,normals=g.normals,
	                           colors=g.colors,wear=g.uv2s,indices=g.indices}
	if old.skirt != nil && old.skirt.value.finish == m {
		input.prior = old.skirt.value.vertices
		input.blocks = old.skirt.value.blocks
		input.restore = b.input.preview && owner != 0 && key in b.old.meshes
	}
	out := world.project_skirt(&input,b.light)
	if out.err != "" { return out.err }
	q := batch(b,key)
	if out.restored {
		q.restored = true
		q.retained_indices = len(g.indices)
		dst.skirt = share(old.skirt)
		return ""
	}
	page := create(Skirt,b.permanent)
	dst.skirt = page
	page.value = {m,slice.clone(out.vertices,allocator(page)),slice.clone(out.blocks if len(out.blocks)>0 else input.blocks,allocator(page))}
	extend(q,out.vertices,out.indices,nil)
	if owner != 0 { q.raw.layer_scale = f32(m.scale) }
	return ""
}

// A shadow crossing a page changes a few sample indices. Keep the clean
// pages alive directly, without linking this revision to the old arena.
@(private)
save_paint :: proc(b: ^Build, dst, old: ^Terrain, paint: ^world.Paint) {
	if old.paint != nil && raw_data(old.paint.value.pages) == raw_data(paint.pages) {
		dst.paint = share(old.paint)
		dst.samples = slice.clone(old.samples, b.durable)
		for page in dst.samples { share(page) }
		return
	}
	dst.paint = create(world.Paint, b.permanent)
	context.allocator = allocator(dst.paint)
	p := &dst.paint.value
	p.colors, p.uses, p.blocks = slice.clone(paint.colors), slice.clone(paint.uses), slice.clone(paint.blocks)
	p.pages = make([][]byte, len(paint.pages))
	dst.samples = make([]^Page([]byte), len(p.pages), b.durable)
	for data, i in paint.pages {
		if i < len(old.samples) && raw_data(data) == raw_data(old.samples[i].value) {
			dst.samples[i] = share(old.samples[i])
		} else {
			page := create([]byte, b.permanent)
			page.value = slice.clone(data, allocator(page))
			dst.samples[i] = page
		}
		p.pages[i] = dst.samples[i].value
	}
}

field :: proc(b: ^Build,d: kv3.Document) -> string {
	at := b.at
	dst := &b.next.fields[b.index.items[at].field-1]
	prev := b.space.plan.items[at].previous
	if prev >= 0 { prev = int(b.old.index.items[prev].field)-1 }
	old: Terrain
	if prev >= 0 && b.old.fields[prev].grid == dst.grid { old = b.old.fields[prev] }
	name := kv3.text(d,0,"mat",kv3.text(b.input.game,0,"terrain"))
	m := finish(b,name,true)
	g := &dst.grid.value.grid
	input := world.Field_Input{grid=g^,canopy=b.groups.canopy,finish=m,exposure=b.exposure,palette=b.palette,
	                           dispatch=b.input.dispatch,frame=b.input.limits.frame,
	                           id=source.identifier(d,0,"id"),field=u32(len(b.measures))}
	if old.paint != nil && b.index.keep_models { input.prior = old.paint.value }
	out := world.project_field(&input,b.light)
	if out.err != "" { return out.err }
	if int(b.strips)+len(out.strips) > world.SLOTS { return "terrain strips exceed available room meshes" }
	for s in out.strips {
		batch(b,{m.tile,world.GRID+b.strips}).strip = s
		b.strips += 1
	}
	append(&b.measures,[3]u32{input.field,u32(g.cols-1),u32(g.rows-1)})
	append(&b.pages,out.header)
	append(&b.pages,..out.paint.pages)
	if b.input.preview && len(b.palette) == 0 { save_paint(b, dst, &old, &out.paint) }
	b.palette = out.paint.colors
	return skirt(b,dst,old,finish(b,kv3.text(d,0,"skirt_mat",name),true)) if len(dst.grid.value.skirt.indices) > 0 else ""
}

road :: proc(b: ^Build,d: kv3.Document,src: ^Record) -> string {
	at := b.at
	slot := b.index.items[at].road-1
	before := b.space.plan.items[at].previous
	if before >= 0 { before = int(b.old.index.items[before].road)-1 }
	// These ribbons contribute only sweep streams and palette entries.
	// A changed terrain palette requires rebinding each lane.
	if b.input.preview && b.index.keep_roads {
		if !b.saw_road {
			b.saw_road,b.next.cached_roads = true,true
			b.next.road_start = slice.clone(b.palette,b.durable)
			can_report := !b.input.report || len(b.old.road_report) != 0
			if b.input.report { b.next.road_report = make([]Road_Trace,b.index.roads,b.durable) }
			if b.old.cached_roads && b.same_land && b.catalog == b.old.catalog &&
			   can_report && slice.equal(b.palette,b.old.road_start) {
				b.restore_roads = true
				b.palette = b.old.road_end
				for key in b.old.meshes {
					if key.owner >= world.SWEEP && key.owner < world.GRID { batch(b,key).restored = true }
				}
			}
		}
		if b.restore_roads {
			if before < 0 { return "missing cached road" }
			b.next.roads[slot] = share(b.old.roads[before])
			if b.input.report {
				for name in b.index.items[at].materials { _ = finish(b,name,false) }
				trace := b.old.road_report[before]
				for lane in trace.lanes { batch(b,lane.key).retained_indices += lane.indices }
				src.sweep_faces,src.projected_from = trace.faces,trace.projected
				trace.lanes = slice.clone(trace.lanes,b.durable)
				b.next.road_report[slot] = trace
			}
			return ""
		}
	}
	item := &b.index.items[at]
	input := world.Road{doc=d,track=item.embedded,land=b.land}
	if name := kv3.text(d,0,"path_id"); name != "" {
		if name not_in b.paths { return "missing ribbon path" }
		input.track = b.paths[name]
	}
	for name,i in item.materials { input.finishes[i] = finish(b,name,false) }
	occupied: [dynamic]world.Slot
	for key,part in b.parts {
		q := &part.raw
		append(&occupied,world.Slot{key,q.sweep_vertices,q.sweep_indices})
	}
	prior: ^Page(^world.Revision)
	if b.same_land && before >= 0 { prior = b.old.roads[before] }
	page := create(^world.Revision,b.permanent)
	out := world.compile_road(&input,b.day,b.input.limits.frame,b.palette,occupied[:],
	                          prior.value if prior != nil else nil,allocator(page),&b.road_palette)
	if out.err != "" { release(page); return out.err }
	if out.revision != nil && prior != nil && out.revision == prior.value {
		release(page)
		b.next.roads[slot] = share(prior)
	} else if out.revision == nil { release(page) }
	else { page.value = out.revision; b.next.roads[slot] = page }
	if len(b.next.road_report)>0 {
		trace := &b.next.road_report[slot]
		trace.faces,trace.projected = out.contacts,out.projected
		trace.lanes = make([]Lane_Count,len(out.lanes),b.durable)
		for lane,i in out.lanes { trace.lanes[i] = {lane.key,lane.indices} }
	}
	for lane in out.lanes {
		dst := batch(b,lane.key)
		dst.raw.sweep_vertices += lane.vertices
		dst.raw.sweep_indices += lane.indices
		dst.raw.sweep_faces += lane.contacts
		append(&dst.sweep,..lane.bytes)
	}
	add_props(b,out.portals,true)
	append(&b.contacts,..out.collision[:])
	src.sweep_faces,src.projected_from = out.contacts,out.projected
	b.palette = out.colors
	return ""
}
