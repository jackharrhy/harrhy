package world

import le "core:encoding/endian"
import "core:slice"
import "../lighting"
import "../irradiance"
import "../mesh"

BLOCK :: 32
Block :: struct {
	first, end: int,
	bounds: lighting.Bounds,
}

@(private)
blocks :: proc(points: [][3]f32, cols: int) -> []Block {
	dst := make([]Block, ((cols+BLOCK-1)/BLOCK)*((len(points)+cols-1)/cols))
	count := 0
	for row := 0; row < len(points); row += cols {
		last := min(row+cols, len(points))
		for i := row; i < last; i += BLOCK {
			end := min(i+BLOCK, last)
			lo, hi := points[i], points[i]
			for p in points[i+1:end] {
				for k in 0..<3 { lo[k], hi[k] = min(lo[k],p[k]), max(hi[k],p[k]) }
			}
			dst[count] = {i, end, {mesh.Point(lo), mesh.Point(hi)}}
			count += 1
		}
	}
	return dst[:count]
}

@(private)
affected :: proc(scene: ^lighting.Scene, bounds: lighting.Bounds) -> bool {
	return scene.all || lighting.affected(bounds, scene.changes, scene.contact, scene.lights)
}

@(private)
find_shade :: proc(colors: []Shade, key: u64) -> int {
	lo, hi := 0, len(colors)
	for lo < hi {
		mid := (lo+hi)/2
		if shade_key(colors[mid]) < key { lo = mid+1 } else { hi = mid }
	}
	return lo if lo < len(colors) && shade_key(colors[lo]) == key else -1
}

@(private)
Patch :: struct {
	index, old: u32,
	color: Shade,
}
@(private)
Delta :: struct {
	count: int,
	items: [BLOCK]Patch,
}
@(private)
Relight :: struct {
	src: ^Field_Input,
	light: irradiance.View,
	active: []int,
	deltas: []Delta,
}

@(private)
relight_span :: proc(ctx: rawptr, first, end: int) {
	r := cast(^Relight)ctx
	g, prior, e := &r.src.grid, &r.src.prior, &r.src.exposure
	for k in first..<end {
		b := &prior.blocks[r.active[k]]
		d := &r.deltas[k]
		for i in b.first..<b.end {
			p := mesh.Point(g.points[i])
			if !affected(&e.scene, {p,p}) { continue }
			n := normal(g, i)
			if e.compare && !irradiance.visibility_changed(p, n, r.light, e.before, e.after) { continue }
			color := ground_shade(p, n, r.src.finish.tint, r.light)
			page := prior.pages[i/PAGE_SAMPLES]
			at := (i%PAGE_SAMPLES)*SAMPLE+4
			old, ok := le.get_u32(page[at:], .Little)
			if !ok || int(old) >= len(prior.colors) { d.count = -1; break }
			if prior.colors[old] == color { continue }
			d.items[d.count] = {u32(i), old, color}
			d.count += 1
		}
	}
}

// The first field numbers shades in sorted order. When a shade appears
// or disappears, relocate the indices without tracing the whole field.
@(private)
reindex :: proc(next: ^Paint, old: ^Paint, colors: []Shade, uses: []u32) -> bool {
	Entry :: struct { key: u64, index: int }
	active := make([]Entry, len(colors))
	n := 0
	for color, i in colors {
		if uses[i] == 0 { continue }
		active[n] = {shade_key(color), i}
		n += 1
	}
	slice.sort_by(active[:n], proc(a, b: Entry) -> bool { return a.key < b.key })
	mapping := make([]u32, len(colors))
	next.colors, next.uses = make([]Shade, n), make([]u32, n)
	for entry, i in active[:n] {
		mapping[entry.index] = u32(i)
		next.colors[i], next.uses[i] = colors[entry.index], uses[entry.index]
	}
	for &page, i in next.pages {
		for at := 4; at+4 <= len(page); at += SAMPLE {
			id, ok := le.get_u32(page[at:], .Little)
			if !ok || int(id) >= len(mapping) { return false }
			if id == mapping[id] { continue }
			if raw_data(page) == raw_data(old.pages[i]) { page = slice.clone(page) }
			le.put_u32(page[at:], .Little, mapping[id])
		}
	}
	return true
}

@(private)
relight :: proc(src: ^Field_Input, light: irradiance.View) -> (Paint, bool) {
	old := &src.prior
	n := len(src.grid.points)
	if len(old.pages) != (n+PAGE_SAMPLES-1)/PAGE_SAMPLES ||
	   len(old.colors) != len(old.uses) || len(old.blocks) == 0 { return {},false }
	active := make([]int, len(old.blocks))
	count := 0
	for &b, i in old.blocks {
		if !affected(&src.exposure.scene, b.bounds) { continue }
		if b.first < 0 || b.end > n || b.end-b.first > BLOCK { return {},false }
		active[count] = i
		count += 1
	}
	if count == 0 { return old^,true }
	r := Relight{src, light, active[:count], make([]Delta,count)}
	parallel(src.dispatch, &r, count, 16, relight_span)
	next := old^
	colors: [dynamic]Shade
	uses: [dynamic]u32
	fresh: map[u64]u32
	for &d in r.deltas {
		if d.count < 0 { return {},false }
		if d.count == 0 { continue }
		if len(uses) == 0 {
			next.pages = slice.clone(old.pages)
			append(&colors, ..old.colors)
			append(&uses, ..old.uses)
		}
		for patch in d.items[:d.count] {
			key := shade_key(patch.color)
			id := find_shade(old.colors, key)
			if id < 0 {
				slot, found := fresh[key]
				if !found {
					slot = u32(len(colors))
					fresh[key] = slot
					append(&colors, patch.color)
					append(&uses, 0)
				}
				id = int(slot)
			}
			uses[patch.old] -= 1
			uses[id] += 1
			idx := patch.index/PAGE_SAMPLES
			if raw_data(next.pages[idx]) == raw_data(old.pages[idx]) {
				next.pages[idx] = slice.clone(old.pages[idx])
			}
			at := (patch.index%PAGE_SAMPLES)*SAMPLE+4
			le.put_u32(next.pages[idx][at:], .Little, u32(id))
		}
	}
	if len(uses) == 0 { return old^, true }
	next.uses = uses[:]
	if len(fresh) != 0 || slice.contains(next.uses, u32(0)) {
		if !reindex(&next, old, colors[:], next.uses) { return {}, false }
	}
	return next,true
}
