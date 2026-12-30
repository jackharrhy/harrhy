// Decode the authored layer once and hand a typed plan to the same
// heightfield generator used by the map tools.
package world

import "core:math"
import "core:strings"
import "../../core/kv3"
import "../heightfield"
import "../source"
import "../terrain"

@(private)
pad :: proc(d: kv3.Document, j: int) -> (terrain.Pad,bool) {
	n := kv3.get(d,j,"size")
	if n < 0 || d[n].kind != .Array || d[n].count < 2 { return {},false }
	w,first := kv3.as_number(d,n+1)
	h,second := kv3.as_number(d,d[n+1].next)
	pos,ok := source.point(d,kv3.get(d,j,"pos"))
	if !ok || !first || !second { return {},false }
	return {
		pos = cast(terrain.Vec3)pos, size = {f32(w),f32(h)},
		falloff = f32(source.number(d,"falloff",4,j)),
		yaw_deg = f32(source.number(d,"yaw",0,j)),
	},true
}

@(private)
sculpt :: proc(d: kv3.Document, j: int) -> (terrain.Sculpt,bool) {
	pos,ok := source.point(d,kv3.get(d,j,"pos"))
	if !ok { return {},false }
	mode: terrain.Sculpt_Mode
	switch strings.to_lower(strings.trim_space(kv3.text(d,j,"mode"))) {
	case "smooth": mode = .Smooth
	case "flatten": mode = .Flatten
	case "raise": mode = .Raise
	case "lower","carve": mode = .Lower
	}
	return {
		pos = cast(terrain.Vec3)pos, mode = mode,
		radius = f32(source.number(d,"radius",2 if mode == .Smooth else 6,j)),
		strength = f32(source.number(d,"strength",1,j)),
		falloff = f32(source.number(d,"falloff",4,j)),
	},true
}

landscape :: proc(d: kv3.Document, dem: []byte, curves: [][][4]f32) -> (p: terrain.Params, err: string) {
	lo,hi,ok := source.bounds(d)
	if !ok { return {},"missing terrain bounds" }
	if kv3.text(d,0,"heightmap") != "" {
		header,valid := heightfield.read_header(dem)
		if !valid { return {},"invalid FHM heightmap" }
		p.heightmap = new(heightfield.Grid)
		p.heightmap^,valid = heightfield.decode(dem,make([]f32,int(header.cols)*int(header.rows)))
		if !valid { return {},"invalid FHM samples" }
	}
	span := hi-lo
	if !(span.x > 0 && span.z > 0 && max(span.x,span.z) <= 1e7) { return {},"invalid terrain extent" }
	pitch := f64(p.heightmap.header.cell_size) if p.heightmap != nil else 4.0
	cell := max(0.25,source.number(d,"cell_size",pitch))
	if math.round(span.x/cell) > 1024 || math.round(span.z/cell) > 1024 {
		return {},"terrain exceeds the kernel's 1024 cells per axis"
	}
	skirt := f32(max(0,source.number(d,"skirt_size",0)))
	if math.is_inf(skirt) || math.is_nan(skirt) { return {},"invalid terrain skirt extent" }
	p.settings = {
		min_x = f32(lo.x), max_x = f32(hi.x), min_z = f32(lo.z), max_z = f32(hi.z),
		cell_size = f32(cell), skirt_size = skirt,
		seed = i32(clamp(source.number(d,"seed",1337),f64(min(i32)),f64(max(i32)))),
		amplitude = f32(source.number(d,"amplitude",0)),
		base_y = f32(source.number(d,"base_y",0 if p.heightmap != nil else lo.y)),
		frequency = f32(source.number(d,"frequency",0.012)),
		octaves = u32(clamp(source.number(d,"octaves",4),1,8)),
		// Contacts are reconstructed from grid samples at load time.
		include_collider = false,
	}
	if a := kv3.get(d,0,"pads"); a >= 0 && d[a].kind == .Array {
		pads := make([dynamic]terrain.Pad,0,d[a].count)
		for j := a+1; j < d[a].next; j = d[j].next {
			if v,valid := pad(d,j); valid { append(&pads,v) }
		}
		p.pads = pads[:]
	}
	if a := kv3.get(d,0,"sculpts"); a >= 0 && d[a].kind == .Array {
		stamps := make([dynamic]terrain.Sculpt,0,d[a].count)
		for j := a+1; j < d[a].next; j = d[j].next {
			if v,valid := sculpt(d,j); valid { append(&stamps,v) }
		}
		p.sculpts = stamps[:]
	}
	a := kv3.get(d,0,"flatten_paths")
	if a < 0 || d[a].kind != .Array { return }
	if d[a].count != len(curves) { return {},"missing grading path" }
	p.paths = make([]terrain.Path,len(curves))
	j := a+1
	for pts,i in curves {
		if len(pts) < 2 { return {},"invalid grading path" }
		segments := make([][2]terrain.Vec3,len(pts)-1)
		for &line,k in segments { line = {pts[k].xyz,pts[k+1].xyz} }
		p.paths[i] = {
			width = f32(max(0.5,source.number(d,"width",8,j))),
			falloff = f32(max(0,source.number(d,"falloff",12,j))),
			y_offset = f32(source.number(d,"y_offset",0,j)),
			segments = segments,
		}
		j = d[j].next
	}
	return
}
