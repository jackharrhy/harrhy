// Prepare a candidate revision without mutating the currently visible one.
// The same cell spans feed the visibility tree and the mesh compiler.
package world

import "core:slice"
import "../csg"
import "../lighting"
import "../irradiance"
import "../solid"
import "../material"
import "../props"

Environment :: struct {
	sky: lighting.Sky,
	lights: []lighting.Light,
	relay: int,
	energy: f64,
}
Space :: struct {
	sources: []solid.Input,
	prior: []solid.Prior,
	tree: lighting.Tree,
	env, previous: Environment,
	spacing: f64,
	move: int,
	live, preview: bool,
}
Projection :: struct {
	plan: solid.Plan,
	tree: lighting.Tree,
	off, on, before, after: []f64,
	finishes: []material.Finish,
	all, compare: bool,
}
@(private)
Occluders :: struct {
	blocks: [dynamic]lighting.Block,
	planes: [dynamic]lighting.Plane,
}

@(private)
add_cells :: proc(dst: ^Occluders, cells: []f64) {
	for rest := cells; len(rest) > 0; {
		cell := csg.next(&rest)
		at := len(dst.planes)
		for sides := cell[7:]; len(sides) > 0; {
			f := csg.next(&sides)
			append(&dst.planes, lighting.Plane{f[1],f[2],f[3],f[4]})
		}
		append(&dst.blocks, lighting.Block{solid.cell_bounds(cell),at,len(dst.planes)})
	}
}

@(private)
tree :: proc(src: ^Occluders) -> lighting.Tree {
	blocks,planes := src.blocks[:],src.planes[:]
	n := len(blocks)
	if n == 0 { return {} }
	result := lighting.Tree{
		nodes = make([]f64,lighting.word_count(blocks,planes)),
		leaves = make([]int,n),
		links = make([]lighting.Link,2*n-1),
	}
	lighting.build(result,blocks,planes)
	return result
}

// A local tree lets a shadow comparison visit only the replaced cells.
shadow_tree :: proc(cells: []f64) -> lighting.Tree {
	blocks: Occluders
	add_cells(&blocks, cells)
	return tree(&blocks)
}

@(private)
occlusion :: proc(src: ^Space, out: ^Projection) -> lighting.Tree {
	items := out.plan.items
	i := out.plan.direct
	if i >= 0 && items[i].shape.kind == .Fixed {
		prev,next := &src.prior[i].value,&items[i].shape
		replacement: Occluders
		add_cells(&replacement,next.cells)
		if !out.all {
			out.before,out.after = shadow_tree(prev.cells).nodes,tree(&replacement).nodes
			out.compare = true
		}
		if prev.count == next.count {
			at := 0
			for &entry in items[:i] { if entry.shape.kind == .Fixed { at += entry.shape.count } }
			result := src.tree
			result.nodes = slice.clone(src.tree.nodes)
			if lighting.refit(result,at,replacement.blocks[:],replacement.planes[:]) { return result }
		}
	}
	all: Occluders
	for &entry in items { if entry.shape.kind == .Fixed { add_cells(&all,entry.shape.cells) } }
	return tree(&all)
}

packet :: proc(lights: []lighting.Light, nodes: []f64, sky: ^lighting.Sky, spacing: f64) -> []f64 {
    sources := lights
    indirect := sky.bounce > 0 && len(nodes) > 0
    if indirect { sources = irradiance.bounce(lights,nodes,sky.bounce) }
    defer if indirect { delete(sources) }
	dst := make([]f64,13+14*len(sources)+len(nodes))
	lighting.packet(dst,sources,nodes,sky.ambient,sky.contact,spacing)
	return dst
}

prepare :: proc(src: ^Space, resolver: material.Resolver) -> (out: Projection) {
	env,prev := &src.env,&src.previous
	variable: solid.Bounds
	exclude: ^solid.Bounds
	if src.live && env.relay >= 0 {
		if env.relay >= len(env.lights) { out.plan.err = "invalid light relay"; return }
		lamp := &env.lights[env.relay]
		for x,k in lamp.pos {
			variable[0][k],variable[1][k] = x-lamp.range,x+lamp.range
		}
		exclude = &variable
	}
	out.plan = solid.solve(src.sources,src.prior,src.move,src.live,src.preview,exclude=exclude)
	if out.plan.err != "" { return }
	out.all = (env.sky.bounce > 0 && len(out.plan.changed) > 0) || env.sky != prev.sky || env.relay != prev.relay || env.energy != prev.energy ||
	          !slice.equal(env.lights,prev.lights)
	out.tree = occlusion(src,&out)
	lamps := env.lights
	out.off = packet(lamps,out.tree.nodes,&env.sky,src.spacing)
	if env.relay >= 0 {
		if env.relay >= len(lamps) { out.plan.err = "invalid light relay"; return }
		lamps = slice.clone(lamps)
		lamps[env.relay].energy = env.energy
		out.on = packet(lamps,out.tree.nodes,&env.sky,src.spacing)
	}
	if len(out.plan.active) != 0 { out.finishes = make([]material.Finish,len(out.plan.items)) }
	for &entry,i in out.plan.items {
		if len(entry.base) != 0 {
			out.finishes[i] = child_finish(src.sources[i].doc,props.X,resolver)
		}
		if entry.shape.kind != .Fixed { continue }
		entry.dirty = out.all || lighting.affected(entry.shape.bounds,out.plan.changed,env.sky.contact,lamps)
	}
	return
}
