// Assemble the archive in key order. Optimization state is private to a
// revision. No page ID or allocator address enters the serialized room.
package compiler

import "core:fmt"
import "core:mem"
import "core:slice"
import "core:strings"
import le "core:encoding/endian"
import "../archive"
import "../actors"
import "../cartridge"
import "../lighting"
import "../mesh"
import "../print"
import "../source"
import "../world"

atmosphere :: proc(s: ^lighting.Sky) -> archive.Batch {
    if s.panorama {
        v,i := mesh.panorama(s.rotation,s.energy)
        return {vertices=v,indices=i}
    }
	n := 3 if s.disc else 2
	verts := make([]byte,n*mesh.DOME_VERTICES*36)
	indices := make([]byte,n*mesh.DOME_INDICES*4)
	color := s.sun.rgb*s.sun.energy*s.energy
	mesh.sky(s.bands,s.curve,s.sun.axis,&color if s.disc else nil,verts,indices)
	return {vertices=verts,indices=indices}
}

@(private)
skies :: proc(b: ^Build) {
	if b.old.atmosphere != nil && b.index.sky == b.old.env.sky {
		b.next.atmosphere = share(b.old.atmosphere)
	} else {
		page := create(archive.Batch,b.permanent)
		b.next.atmosphere = page
		context.allocator = allocator(page)
		page.value = atmosphere(&b.index.sky)
	}
	batch(b,{archive.SKY_SURFACE if b.index.sky.panorama else 0,SKY}).raw = b.next.atmosphere.value
	if b.presets {
		for &s,i in b.index.presets { batch(b,{0,SKY+u32(i)+1}).raw = atmosphere(&s) }
	}
}

@(private)
same_batch :: proc(a,b: ^archive.Batch) -> bool {
	return a.texture == b.texture && a.owner == b.owner && a.projected == b.projected && a.layer_scale == b.layer_scale &&
	       a.sweep_vertices == b.sweep_vertices && a.sweep_indices == b.sweep_indices && a.sweep_faces == b.sweep_faces &&
	       a.field == b.field && a.first == b.first && a.rows == b.rows && a.columns == b.columns &&
	       string(a.vertices) == string(b.vertices) && string(a.indices) == string(b.indices) &&
	       string(a.relight) == string(b.relight) && string(a.image) == string(b.image) && string(a.sweep) == string(b.sweep)
}

@(private)
clone_batch :: proc(a: archive.Batch) -> archive.Batch {
	v := a
	v.vertices,v.indices = slice.clone(a.vertices),slice.clone(a.indices)
	v.relight,v.image,v.sweep = slice.clone(a.relight),slice.clone(a.image),slice.clone(a.sweep)
	return v
}

@(private)
Tasks :: struct {
	b: ^Build,
	ordered: []Key,
	page: []^Page(Encoded),
	jobs: []int,
	ok: []bool,
}

@(private)
encode_mesh :: proc(t: ^Tasks,i: int) -> bool {
	b,key := t.b,t.ordered[i]
	raw := &b.room.batches[i]
	if b.input.preview {
		if prior := b.old.meshes[key]; prior != nil && prior.value.slot == i &&
		   same_batch(raw,&prior.value.input) {
			t.page[i],raw^ = share(prior),prior.value.output
			return true
		}
	}
	p := create(Encoded,b.permanent)
	t.page[i] = p
	context.allocator = allocator(p)
	q := &p.value
	q.slot = i
	o := raw
	if b.input.preview {
		q.input = clone_batch(raw^)
		q.output = q.input
		o = &q.output
	}
	// The cart edits these vertex streams in place. Preserve their original topology.
	if key.owner&0xc000_0000 != EDIT && (o.owner <= 1 || o.layer_scale != 0) && len(o.vertices) != 0 && len(o.relight) == 0 {
		o.vertices,o.indices = slice.clone(o.vertices),slice.clone(o.indices)
		size,ok := mesh.weld(o.vertices,o.indices)
		if !ok { return false }
		o.vertices = o.vertices[:size]
	}
	if b.input.preview { raw^ = o^ }
	return true
}

@(private)
contact_table :: proc(b: ^Build) -> bool {
	raw := b.contacts[:]
	prior := b.old.contact
	if b.input.preview && prior != nil && string(prior.value.raw) == string(raw) {
		b.next.contact = share(prior)
		return true
	}
	page := create(mesh.Snapshot,b.permanent)
	b.next.contact = page
	q := &page.value
	if b.input.preview { q.raw = slice.clone(raw,allocator(page)) }
	if b.input.preview && prior != nil && len(prior.value.raw) == len(raw) {
		packet := make([]byte,len(prior.value.packet),allocator(page))
		if mesh.rename(prior.value,raw,packet) {
			q.packet,q.counts = packet,slice.clone(prior.value.counts,allocator(page))
			return true
		}
	}
	data,ok := mesh.contacts(raw)
	if !ok { return false }
	q.packet = make([]byte,mesh.packet_size(data),allocator(page))
	if b.input.preview { q.counts = make([]byte,len(data.points)/3,allocator(page)) }
	return mesh.write_contacts(data,q.packet,q.counts)
}

@(private)
encode_span :: proc(user: rawptr,first,end: int) {
	t := cast(^Tasks)user
	scratch: mem.Dynamic_Arena
	mem.dynamic_arena_init(&scratch,block_size=64*1024,out_band_size=32*1024)
	defer mem.dynamic_arena_destroy(&scratch)
	context.allocator = mem.dynamic_arena_allocator(&scratch)
	context.temp_allocator = context.allocator
	for i in t.jobs[first:end] {
		if i == 0 { t.ok[i] = contact_table(t.b) }
		else { t.ok[i] = encode_mesh(t,i-1) }
		mem.dynamic_arena_reset(&scratch)
	}
}

@(private)
encode :: proc(b: ^Build,ordered: []Key) -> string {
	r := &b.room
	r.batches = make([]archive.Batch,len(ordered))
	// Only dispatch changed slots. Output order is independent of job order.
	t := Tasks{
		b=b,ordered=ordered,page=make([]^Page(Encoded),len(ordered)),
		jobs=make([]int,1+len(ordered)),ok=make([]bool,1+len(ordered)),
	}
	n := 1 // job zero builds the contact table
	for k,i in ordered {
		if b.input.preview && b.parts[k].restored {
			if prior := b.old.meshes[k]; prior != nil && prior.value.slot == i {
				b.next.meshes[k],r.batches[i],t.ok[i+1] = share(prior),prior.value.output,true
				continue
			}
		}
		r.batches[i] = record(b,k,i+1)
		t.jobs[n] = i+1
		n += 1
	}
	if b.fault != "" { return b.fault }
	world.parallel(b.input.dispatch,&t,n,1,encode_span)
	for job in t.jobs[1:n] { b.next.meshes[ordered[job-1]] = t.page[job-1] }
	if !t.ok[0] { return "failed to index room contacts" }
	if slice.contains(t.ok,false) { return "invalid mesh indices" }
	r.contacts = b.next.contact.value.packet
	r.grade,r.sky_only,r.sun = b.index.grade,b.index.sky_only,b.index.sun
	r.mode,r.markers = transmute([]byte)b.index.mode,b.index.markers
	r.palette,r.field_count = slice.reinterpret([]byte,b.palette),len(b.measures)
	r.faces,r.fields = len(b.contacts)/48,b.pages[:]
	share_rigid(r)
	return ""
}

// Only immutable, independently translated actor pieces. Compare every
// attribute and index. Position roundoff is bounded to four micrometres.
@(private)
share_rigid :: proc(r: ^archive.Room) {
	for &b,i in r.batches {
		if !archive.rigid(b.owner) || len(b.vertices) < 36 || len(b.relight) != 0 ||
		   b.layer_scale != 0 || len(b.image) != 0 { continue }
		actor := int(b.owner & 65535)-2
		if actor >= len(r.actors) || r.actors[actor].kind != u32(actors.Kind.Panel) { continue }
		for &a,j in r.batches[:i] {
			if a.prototype != 0 || b.owner>>16 != a.owner>>16 || !archive.rigid(a.owner) ||
			   a.texture != b.texture || a.projected != b.projected || a.layer_scale != 0 ||
			   len(a.relight) != 0 || len(a.image) != 0 || len(a.vertices) != len(b.vertices) ||
			   string(a.indices) != string(b.indices) { continue }
			other := int(a.owner & 65535)-2
			if other >= len(r.actors) || r.actors[other].kind != u32(actors.Kind.Panel) { continue }
			if d,ok := translation(a.vertices,b.vertices); ok {
				b.prototype,b.translation = u32(j+1),d
				break
			}
		}
	}
}

@(private)
translation :: proc(a,b: []byte) -> (d: [3]f32,ok: bool) {
	for at := 0; at < len(a); at += 36 {
		if string(a[at+12:at+36]) != string(b[at+12:at+36]) { return }
		for k in 0..<3 {
			x,_ := le.get_f32(a[at+4*k:],.Little)
			y,_ := le.get_f32(b[at+4*k:],.Little)
			if at == 0 { d[k] = y-x }
			if !(abs((x+d[k])-y) <= 0.000004) { return }
		}
	}
	return d,true
}

@(private)
preview :: proc(b: ^Build, ordered: []Key, sizes: []int, lim: archive.Limits) -> ([]archive.Region,string) {
	parts: [dynamic]archive.Region
	lens := make([]byte,size_of(lighting.Optics))
	for f,i in b.index.lens { le.put_f32(lens[4*i:],.Little,f) }
	prefix := make([]byte,sizes[0])
	if !archive.write_section(prefix,&b.room,lim,0) { return nil,"invalid room prefix" }
	append(&parts,archive.Region{lens,false},archive.Region{prefix,false})
	for data in b.pages { append(&parts,archive.Region{data,false}) }
	for key,i in ordered {
		page := b.next.meshes[key]
		// An earlier actor may change independently of this retained page.
		if b.room.batches[i].prototype != 0 {
			data := make([]byte,sizes[i+1])
			if !archive.write_section(data,&b.room,lim,i+1) { return nil,"invalid mesh reference" }
			append(&parts,archive.Region{data,false})
			continue
		}
		if len(page.value.bytes) == 0 {
			page.value.bytes = make([]byte,sizes[i+1],allocator(page))
			if !archive.write_section(page.value.bytes,&b.room,lim,i+1) { return nil,"invalid room mesh" }
		}
		append(&parts,archive.Region{page.value.bytes,len(page.value.output.relight) != 0})
	}
	append(&parts,archive.Region{slice.clone(b.room.sun[:]),false},archive.Region{b.room.lighting,false},archive.Region{b.room.contacts,false})
	return parts[:],""
}

Retry :: enum { None, Merge, Coarser }

assemble :: proc(b: ^Build,out: ^Output) -> (Retry,string) {
	if len(b.parts) == 0 && !b.input.preview { return .None,"no renderable geometry" }
	if !source.flag(b.input.environment,"enclosed",false) { skies(b) }
	// STRIP_BUDGET spaces terrain keys. The archive below validates the
	// actual mesh count, including editable brushes and device geometry.
	subdivide(b)
	ordered := keys(b)
	if err := encode(b,ordered); err != "" { return .None,err }
	r := &b.room
	// Put lighting in the room, including rooms without cutters or models.
	// Keep it a separate region so unrelated live edits can reuse it.
	packet := b.space.off
	if u64(len(packet)) > (min(u64(max(int)),u64(max(u32)))-8)/8 { return .None,"lighting packet exceeds address space" }
	lights := make([]byte,8+len(packet)*8)
	le.put_u32(lights,.Little,archive.LIGHT_SECTION)
	le.put_u32(lights[4:],.Little,u32(len(packet)))
	for x,i in packet { le.put_f64(lights[8+8*i:],.Little,x) }
	r.lighting = lights
	m := b.input.limits
	lim := archive.Limits{65535,world.VERTICES,world.INDICES,print.WIDTH*4,m.frame,m.scratch}
	sizes := make([]int,len(ordered)+1)
	layout,status := archive.plan(r,lim,sizes)
	switch status {
	case .Print: return .None,"print image exceeds one upload tick"
	case .Actor: return .None,"invalid actor or path reference"
	case .Material: return .None,"invalid material data"
	case .Invalid: return .None,"invalid room or mesh data"
	case .None,.Split:
	}
	peak := max(layout.live_frame,layout.largest_packet+m.scratch)
	if status == .Split || layout.size+size_of(lighting.Optics) > m.file || layout.largest_packet > m.frame || peak > m.tx ||
	   layout.instances > m.instances || (b.input.preview && r.faces > m.response/48) {
		if b.subdivide { return .Merge,"" }
		if b.spacing > 0 { return .Coarser,"" }
		if status == .Split {
			if len(r.batches) > lim.slots {
				return .None,fmt.aprintf("room uses %d mesh slots, %d available",len(r.batches),lim.slots)
			}
			for batch,i in r.batches {
				if len(batch.vertices)/36 > lim.vertices || len(batch.indices)/4 > lim.indices {
					return .None,fmt.aprintf("mesh %d owner %d texture %d needs splitting (%d vertices, %d indices)",i+1,batch.owner,batch.texture,len(batch.vertices)/36,len(batch.indices)/4)
				}
			}
			return .None,"split required for room meshes"
		}
		return .None,fmt.aprintf("base geometry exceeds room or mesh limits (%d file bytes, %d peak bytes of %d TX, %d largest packet of %d, %d instances)",layout.size,peak,m.tx,layout.largest_packet,m.frame,layout.instances)
	}
	out.sea = b.index.sea
	f := b.index.sky.fog
	out.fog = {
		{f32(f.color.x), f32(f.color.y), f32(f.color.z), f32(f.density)},
		{f32(f.start), f32(f.end), f32(f.max_opacity), f32(f.height_falloff)},
	}
	out.reflectors = b.index.reflectors
	out.lens,out.reusable = b.index.lens,b.index.reusable
	if b.input.preview {
		msg: string
		out.regions,msg = preview(b,ordered,sizes,lim)
		if msg != "" { return .None,msg }
	}
	if !b.input.preview || b.input.report {
		out.data = make([]byte,layout.size)
		if !archive.write_room(out.data,r,lim) { return .None,"invalid room archive" }
	}
	if len(b.panels) > 0 {
		controllers: [dynamic]string
		for a,i in r.actors {
			if a.kind != u32(actors.Kind.Panel) { continue }
			p := b.panels[u32(i+2)]
			append(&controllers,p.id)
            if a.flags & archive.PANEL_GANTRY != 0 {
                out.mills += 1
                out.mounts += int(a.flags>>8)
            }
			if p.screen.x != 0 { out.traces = max(out.traces,len(p.wires)+len(p.links)) }
			if a.flags != 0 { out.named = true }
		}
		out.controller = strings.join(controllers[:],",")
	}
	active := b.space.plan.active
	if len(active) > 0 {
		cuts := make([]cartridge.Cutter,len(active))
		for index,i in active {
			shape := &b.space.plan.items[index].shape
			cuts[i] = {shape.tag.x,shape.cells}
		}
		out.document = {cuts,b.edits[:]}
	}
	out.contact_bytes,out.faces,out.actors,out.wires = len(r.contacts),r.faces,len(r.actors),len(r.wires)/archive.WIRE_BYTES
	out.stats = statistics(b,layout,ordered)
	return .None,""
}
