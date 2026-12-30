package world

import le "core:encoding/endian"
import "core:fmt"
import "core:math"
import "core:slice"
import "../irradiance"
import "../lighting"
import "../material"
import "../mesh"
import "../props"
import "../scatter"

PAGE_SAMPLES :: 1024
SAMPLE :: 14
Shade :: [8]byte
Span :: proc(ctx: rawptr, first, end: int)
// A host may lend the compiler a worker pool. It joins before returning.
Dispatch :: struct { owner: rawptr, submit: proc(owner,ctx: rawptr, count, grain: int, run: Span) }

Ground :: struct {
	points: [][3]f32,
	colors: [][4]f32,
	wear: [][2]f32,
	cols, rows: int,
	origin, step: [2]f32,
	normals: [][3]f32,
}
Paint :: struct {
	pages: [][]byte,
	colors: []Shade,
	uses: []u32,
	blocks: []Block,
}
Exposure :: struct {
	scene: lighting.Scene,
	before, after: []f64,
	compare: bool,
}
Field_Input :: struct {
	grid: Ground,
	canopy: scatter.Sites,
	finish: material.Finish,
	exposure: Exposure,
	palette: []Shade,
	prior: Paint,
	dispatch: Dispatch,
	frame: int,
	id, field: u32,
}
Field_Output :: struct {
	header: []byte,
	strips: []Strip,
	paint: Paint,
	err: string,
}

@(private)
finite :: proc(p: [3]f32) -> bool {
	for v in p { if !(abs(v) <= 3.402823466e38) { return false } }
	return true
}

@(private)
valid_grid :: proc(g: ^Ground) -> bool {
	if g.cols < 2 || g.rows < 2 || g.cols > 1025 || g.rows > 1025 { return false }
	n := g.cols*g.rows
	return len(g.points) == n && len(g.colors) == n && len(g.wear) == n
}

@(private)
ordered :: proc(g: ^Ground) -> bool {
	for p in g.points { if !finite(p) { return false } }
	for x in 1..<g.cols { if g.points[x-1].x >= g.points[x].x { return false } }
	for z := g.cols; z < len(g.points); z += g.cols {
		if g.points[z-g.cols].z >= g.points[z].z { return false }
	}
	return true
}

@(private)
normal :: proc(g: ^Ground, i: int) -> mesh.Point {
	if len(g.normals) == len(g.points) { return mesh.Point(g.normals[i]) }
	x := i%g.cols
	a := g.points[i-1 if x > 0 else i]
	b := g.points[i+1 if x+1 < g.cols else i]
	c := g.points[i-g.cols if i >= g.cols else i]
	d := g.points[i+g.cols if i+g.cols < len(g.points) else i]
	return props.unit({f64((a.y-b.y)/(b.x-a.x)), 1, f64((c.y-d.y)/(d.z-c.z))})
}

// ArrayMesh truncates COLOR to RGBA8. UV2 arrives as floats, so round it.
@(private)
masks :: proc(color: [4]f32, wear: [2]f32) -> (result: [6]byte) {
	for v, i in color { result[i] = byte(clamp(v, 0, 1)*255) }
	for v, i in wear { result[4+i] = byte(math.round(clamp(v, 0, 1)*255)) }
	return
}

ground_shade :: proc(p, n, tint: mesh.Point, light: irradiance.View) -> (s: Shade) {
	irradiance.illuminate(s[:4], p, n, tint, light, 0, nil, s[4:])
	return
}

@(private)
Bake :: struct {
	src: ^Field_Input,
	light: irradiance.View,
	samples: []Shade,
	records: []byte,
}

@(private)
shade_span :: proc(ctx: rawptr, first, end: int) {
	b := cast(^Bake)ctx
	g := &b.src.grid
	for i in first..<end {
		p := g.points[i]
		row := b.records[i*SAMPLE:][:SAMPLE]
		mesh.put_float(row, p.y)
		mask := masks(g.colors[i], g.wear[i])
		// Terrain UV.y retains weathering. UV.x carries canopy density.
		mask[4] = byte(255*scatter.cover(b.src.canopy,{f64(p.x),f64(p.z)}))
		copy(row[8:], mask[:])
		b.samples[i] = ground_shade(mesh.Point(p), normal(g, i), b.src.finish.tint, b.light)
	}
}

parallel :: proc(dispatch: Dispatch, ctx: rawptr, count, grain: int, run: Span) {
	if dispatch.submit == nil || count <= grain { run(ctx, 0, count) }
	else { dispatch.submit(dispatch.owner,ctx,count,grain,run) }
}

@(private)
shade_key :: proc(s: Shade) -> u64 { return u64(transmute(u64be)s) }

// Only new shades sort. Earlier fields and roads retain their exact indices.
@(private)
bake :: proc(src: ^Field_Input, light: irradiance.View) -> (out: Paint) {
	n := len(src.grid.points)
	records := make([]byte, (n*SAMPLE+3) &~ 3)
	samples := make([]Shade, n)
	b := Bake{src, light, samples, records}
	parallel(src.dispatch, &b, n, 512, shade_span)
	ids := make(map[u64]u32)
	for s, i in src.palette { ids[shade_key(s)] = u32(i) }
	fresh: [dynamic]u64
	for s in samples {
		key := shade_key(s)
		if key not_in ids {
			ids[key] = 0
			append(&fresh, key)
		}
	}
	slice.sort(fresh[:])
	out.colors = make([]Shade, len(src.palette)+len(fresh))
	copy(out.colors, src.palette)
	for key, i in fresh {
		id := len(src.palette)+i
		out.colors[id] = transmute(Shade)u64be(key)
		ids[key] = u32(id)
	}
	out.uses = make([]u32, len(out.colors))
	for s, i in samples {
		id := ids[shade_key(s)]
		out.uses[id] += 1
		le.put_u32(records[i*SAMPLE+4:], .Little, id)
	}
	out.pages = make([][]byte, (n+PAGE_SAMPLES-1)/PAGE_SAMPLES)
	for &page, i in out.pages {
		page = records[i*PAGE_SAMPLES*SAMPLE:min(len(records), (i+1)*PAGE_SAMPLES*SAMPLE)]
	}
	if len(src.palette) == 0 { out.blocks = blocks(src.grid.points, src.grid.cols) }
	return
}

project_field :: proc(src: ^Field_Input, light: irradiance.View) -> (out: Field_Output) {
	g := &src.grid
	if !valid_grid(g) || (len(src.prior.pages) == 0 && !ordered(g)) {
		out.err = fmt.aprintf("terrain #%d has invalid sample coordinates", src.id)
		return
	}
	x, z := g.cols-1, g.rows-1
	step := strip_rows(x, src.frame)
	if step == 0 {
		out.err = fmt.aprintf("terrain #%d cannot send one row in %d bytes", src.id, src.frame)
		return
	}
	count := (z+step-1)/step
	if count > SLOTS { out.err = "terrain strips exceed available room meshes"; return }
	out.strips = make([]Strip, count)
	for &s, i in out.strips {
		s = {src.field, u32(i*step), u32(min(z-i*step, step)), u32(x)}
	}
	out.header = make([]byte, 16+4*(g.cols+g.rows))
	for v, i in ([3]u32{src.id, u32(x), u32(z)}) {
		le.put_u32(out.header[4*i:], .Little, v)
	}
	mesh.put_float(out.header[12:], f32(src.finish.scale))
	for i in 0..<g.cols { mesh.put_float(out.header[16+4*i:], g.points[i].x) }
	for i in 0..<g.rows { mesh.put_float(out.header[16+4*(g.cols+i):], g.points[i*g.cols].z) }
	if len(src.palette) == 0 && len(src.prior.pages) > 0 {
		if updated, ok := relight(src, light); ok { out.paint = updated; return }
	}
	out.paint = bake(src, light)
	return
}
