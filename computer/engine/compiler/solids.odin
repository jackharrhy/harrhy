package compiler

import "core:mem"
import "core:slice"
import "core:strings"
import "../../core/kv3"
import "../irradiance"
import "../solid"
import "../source"
import "../world"

@(private)
save_surface :: proc(b: ^Build, data: world.Surface, missing: []string, can_patch: bool) -> ^Page(Surface) {
	p := create(Surface,b.permanent)
	context.allocator = allocator(p)
	out := &p.value
	out.generation = b.next.generation
	receiver := can_patch && (len(data.sections)==0 || data.sections[0].chart.x==0)
	out.spacing,out.receiver = b.spacing,receiver
	out.missing = make([]string,len(missing))
	for name,i in missing { out.missing[i] = strings.clone(name) }
	s := &out.geometry
	s.err = strings.clone(data.err)
	s.contacts = slice.clone(data.contacts)
	s.sections = make([]world.Section,len(data.sections))
	for &a,i in data.sections {
		q := &s.sections[i]
		q.tile,q.chart,q.frame = a.tile,a.chart,a.frame
		q.has_uv,q.u_axis,q.v_axis = a.has_uv,a.u_axis,a.v_axis
		q.corners,q.uncovered = slice.clone(a.corners),slice.clone(a.uncovered)
        q.normals = slice.clone(a.normals)
		q.vertices,q.indices,q.relays = slice.clone(a.vertices),slice.clone(a.indices),slice.clone(a.relays)
		if receiver { q.samples = slice.clone(a.samples) }
	}
	if !receiver {
		s.shading = {slice.clone(data.shading.jobs),slice.clone(data.shading.colors)}
	}
	return p
}

@(private)
Surface_Work :: struct {
	build: ^Build,
	jobs: [dynamic]struct { index: int, prior: ^Page(Surface) },
}

// Reuse immutable pages before dispatch. Keep the original ordinal for
// publication so the worker order cannot affect contacts or draw order.
@(private)
build_surfaces :: proc(b: ^Build) -> string {
	b.next.enclosed = source.flag(b.input.environment,"enclosed",false)
	work, large := Surface_Work{build=b}, Surface_Work{build=b}
	defer delete(work.jobs)
	defer delete(large.jobs)
	for &step,i in b.space.plan.items {
		if step.shape.kind != .Fixed { continue }
		prev: ^Page(Surface)
		if step.previous >= 0 && b.old.enclosed == b.next.enclosed {
			prev = b.old.fixed[step.previous]
			if prev != nil && prev.value.spacing != b.spacing { prev = nil }
		}
		if prev != nil && step.same && !step.dirty {
			b.next.fixed[i] = share(prev)
			continue
		}
		// The worker pool runs nested submissions inline. Shade broad
		// lightmap charts across the pool instead of on a single worker.
		dst := &work
		if b.next.enclosed {
			size := step.shape.bounds[1]-step.shape.bounds[0]
			area := max(size.x*size.y,size.y*size.z,size.z*size.x)
			step_size := source.number(b.resources[i].doc,"luxel",b.light.spacing)
			if area > world.SHADE_GRAIN*step_size*step_size { dst = &large }
		}
		if append(&dst.jobs, {i,prev}) != 1 {
			return "could not allocate surface jobs"
		}
	}
	if len(large.jobs) != 0 { surfaces(&large,0,len(large.jobs)) }
	if len(work.jobs) != 0 { world.parallel(b.input.dispatch,&work,len(work.jobs),4,surfaces) }
	return ""
}

@(private)
fixed_surface :: proc(b: ^Build,i: int,prev: ^Page(Surface)) -> ^Page(Surface) {
	step := &b.space.plan.items[i]
	v := &step.shape
	prior: world.Shading
	if prev != nil {
		s := &prev.value
		if step.same && s.receiver && !b.space.all {
			surface := s.geometry
			surface.sections = slice.clone(surface.sections)
			changed := false
			for &section in surface.sections {
				vs := world.update_receiver(&b.exposure,section.samples,section.vertices,section.tile != 0)
				if len(vs) != 0 { section.vertices,changed = vs,true }
			}
			if !changed { return share(prev) }
			return save_surface(b,surface,s.missing,true)
		}
		if step.repaint && !step.dirty {
            r:=Resolver{library=b.library}
            if updated,ok:=world.repaint_charts(s.geometry,b.resources[i].doc,{&r,resolve}); ok {
                return save_surface(b,updated,r.missing[:],false)
            }
        }
        prior = s.geometry.shading
	}
	r := Resolver{library=b.library}
	light := b.exposure.scene
	if len(v.cuts) == 0 && len(prior.jobs)==0 { light.all = true }
	d := b.resources[i].doc
	// An outdoor cut or edge-aware stock needs a chart for the affected
	// hull. Leave the surrounding survey on the usual outdoor path.
	chart := b.next.enclosed
	if !chart && kv3.text(d,0,"kind") == "convex" {
		chart = len(v.cuts) > 0 || b.library[kv3.text(d,0,"mat")].needs_edges
	}
	data := world.surface(d,v.cells,{&r,resolve},&light,prior,b.input.dispatch,chart)
	return save_surface(b,data,r.missing[:],b.input.preview && len(v.cuts) == 0 && len(light.on) == 0)
}

// Each ordinal owns one output and at most one predecessor. No shared map
// mutation in a worker, including missing-material diagnostics.
@(private)
surfaces :: proc(handle: rawptr, first,last: int) {
	work := cast(^Surface_Work)handle
	b := work.build
	scratch: mem.Dynamic_Arena
	mem.dynamic_arena_init(&scratch,block_size=64*1024,out_band_size=32*1024)
	defer mem.dynamic_arena_destroy(&scratch)
	context.allocator = mem.dynamic_arena_allocator(&scratch)
	context.temp_allocator = context.allocator
	for job in work.jobs[first:last] {
		b.next.fixed[job.index] = fixed_surface(b,job.index,job.prior)
		mem.dynamic_arena_reset(&scratch)
	}
}

prepare :: proc(b: ^Build) -> string {
	src := make([]solid.Input,len(b.resources))
	for &item,i in b.resources { src[i] = {item.doc,item.glyph} }
	prior := make([]solid.Prior,len(b.old.solids))
	for p,i in b.old.solids { prior[i] = p.value }
	idx := &b.index
	b.next.env = {idx.sky,idx.lights,idx.relay,idx.on_energy}
	request := world.Space{src,prior,b.old.tree,b.next.env,b.old.env,b.spacing,b.move,b.live,b.input.preview}
	b.space = world.prepare(&request,materials(b))
	v := &b.space
	if v.plan.err != "" { return v.plan.err }
	remember(b)
	lamps := idx.lights
	if idx.relay >= 0 {
		lamps = slice.clone(lamps)
		lamps[idx.relay].energy = idx.on_energy
	}
	b.exposure = {{v.off,v.on,lamps,v.plan.changed,idx.sky.contact,v.all},v.before,v.after,v.compare}
	b.light = irradiance.view(v.off)
	if err := build_surfaces(b); err != "" { return err }
	b.fixed = b.next.fixed
	for p in b.fixed {
		if p == nil { continue }
		if p.value.geometry.err != "" { return p.value.geometry.err }
		append(&b.resolver.missing,..p.value.missing)
	}
	return ""
}
