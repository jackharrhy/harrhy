package terrain

import "core:math"
import la "core:math/linalg"
import "../heightfield"

Source :: struct {
	params: ^Params,
	pads: []Prepared_Pad,
	paths: []Prepared_Path,
}
Prepared_Pad :: struct {
	center, half, extent: Vec2,
	y, falloff, c, s: f32,
}
Segment :: struct {
	start, delta: Vec3,
	lo, hi: Vec2,
	inverse: f32,
}
Prepared_Path :: struct {
	half, falloff, verge, search2, y_offset: f32,
	lo, hi: Vec2,
	segments: []Segment,
}
Sample :: struct { y, road, verge, pad: f32 }

outside :: proc(q, lo, hi: Vec2) -> bool {
	return q.x < lo.x || q.y < lo.y || q.x > hi.x || q.y > hi.y
}

prepare :: proc(p: ^Params) -> (Source, bool) {
	pads, err := make([]Prepared_Pad, len(p.pads), context.temp_allocator)
	if err != nil { return {}, false }
	for pad, i in p.pads {
		half := Vec2{max(abs(pad.size.x),0.01), max(abs(pad.size.y),0.01)}*0.5
		falloff := max(pad.falloff, 0)
		yaw := pad.yaw_deg*(math.PI/180)
		c, s := math.cos(yaw), math.sin(yaw)
		pads[i] = {pad.pos.xz, half, half*abs(c)+half.yx*abs(s)+falloff, pad.pos.y, falloff, c, s}
	}
	paths, path_err := make([]Prepared_Path, len(p.paths), context.temp_allocator)
	if path_err != nil { return {}, false }
	for rule, i in p.paths {
		half := max(rule.width, 0.5)*0.5
		falloff := max(rule.falloff, 0)
		verge := falloff > 0.0001 ? clamp(falloff*0.45,2,6.5) : f32(1.5)
		search := half + max(falloff, verge)
		segments, seg_err := make([]Segment, len(rule.segments), context.temp_allocator)
		if seg_err != nil { return {}, false }
		lo := Vec2(math.inf_f32(1))
		hi := -lo
		for pair, j in rule.segments {
			a, b := pair[0], pair[1]
			d := b-a
			length2 := d.x*d.x + d.z*d.z
			lower, upper := la.min(a.xz,b.xz)-search, la.max(a.xz,b.xz)+search
			lo, hi = la.min(lo, lower), la.max(hi, upper)
			segments[j] = {a, d, lower, upper, length2 > 1e-6 ? 1/length2 : 0}
		}
		paths[i] = {half, falloff, verge, search*search, rule.y_offset, lo, hi, segments}
	}
	return {p, pads, paths}, true
}

fade :: proc(t: f32) -> f32 {
	x := clamp(t, 0, 1)
	return x*x*(3-2*x)
}

smoothstep :: proc(a, b, x: f32) -> f32 {
	if b <= a { return x >= b ? 1 : 0 }
	return fade((x-a)/(b-a))
}

influence :: proc(distance, band: f32) -> f32 {
	if distance <= 0 { return 1 }
	if band <= 1e-4 || distance >= band { return 0 }
	return 1-fade(distance/band)
}

Blend :: struct { sum, weight, peak: f32 }

add :: proc(b: ^Blend, y, w: f32) {
	b.sum += w*y
	b.weight += w
	b.peak = max(b.peak, w)
}

sample :: proc(src: ^Source, q: Vec2) -> (r: Sample) {
	p := src.params
	if p.heightmap != nil {
		y, ok := heightfield.smooth_sample(p.heightmap, q.x, q.y)
		r.y = ok ? y : p.base_y
	} else {
		r.y = fbm(q, p.seed, p.base_y, p.amplitude, max(p.frequency, 0.0001), clamp(p.octaves,1,16))
	}

	pads: Blend
	for pad in src.pads {
		if outside(q, pad.center-pad.extent, pad.center+pad.extent) { continue }
		d := q-pad.center
		dx := max(abs(d.x*pad.c + d.y*pad.s) - pad.half.x, 0)
		dz := max(abs(-d.x*pad.s + d.y*pad.c) - pad.half.y, 0)
		add(&pads, pad.y, influence(math.sqrt(dx*dx+dz*dz), pad.falloff))
	}
	if pads.weight > 1e-5 {
		r.pad = pads.peak
		r.y += (pads.sum/pads.weight-r.y)*r.pad
	}
	for s in p.sculpts {
		if s.mode == .Smooth { continue }
		radius, falloff := max(s.radius,0), max(s.falloff,0)
		d := q-s.pos.xz
		dist2 := d.x*d.x+d.y*d.y
		if dist2 > (radius+falloff)*(radius+falloff) { continue }
		w := dist2 <= radius*radius ? f32(1) : influence(math.sqrt(dist2)-radius, falloff)
		if w <= 0 { continue }
		if s.mode == .Add {
			r.y += s.strength*w
		} else if s.mode == .Flatten || (s.mode == .Raise && s.pos.y > r.y) || (s.mode == .Lower && s.pos.y < r.y) {
			r.y += (s.pos.y-r.y)*(w*clamp(s.strength,0,1))
		}
	}

	roads: Blend
	r.road = math.inf_f32(1)
	for rule in src.paths {
		if outside(q, rule.lo, rule.hi) { continue }
		best, y := math.inf_f32(1), r.y
		for seg in rule.segments {
			if outside(q, seg.lo, seg.hi) { continue }
			v := q-seg.start.xz
			t := clamp((v.x*seg.delta.x + v.y*seg.delta.z)*seg.inverse, 0, 1)
			d := q-(seg.start.xz+seg.delta.xz*t)
			dist2 := d.x*d.x+d.y*d.y
			if dist2 < best && dist2 <= rule.search2 {
				best, y = dist2, seg.start.y+seg.delta.y*t+rule.y_offset
			}
		}
		if math.is_inf(best) { continue }
		dist := max(math.sqrt(best)-rule.half, 0)
		r.road = min(r.road, dist)
		r.verge = max(r.verge, influence(dist, rule.verge))
		add(&roads, y, influence(dist, rule.falloff))
	}
	if roads.weight > 1e-5 { r.y += (roads.sum/roads.weight-r.y)*roads.peak }
	return
}

// Traverse the perimeter clockwise. Ring zero shares the actual edge samples,
// including the final layer stack. The remaining rings extend the base field.
skirt :: proc(src: ^Source, l: Layout, m, dst: Mesh) {
	p := src.params
	eps := clamp(max(0.25, p.cell_size)*0.25, 0.1, 1)
	nx, nz := l.cols-1, l.rows-1
	corners := [4]Vec2{l.lo, {l.hi.x,l.lo.y}, l.hi, {l.lo.x,l.hi.y}}
	dirs := [4]Vec2{{-1,-1},{1,-1},{1,1},{-1,1}}
	start := [4]int{0,nx,l.verts-1,nz*l.cols}
	step := [4]int{1,l.cols,-1,-l.cols}
	base, cursor := 0, 0
	for count, side in ([4]int{nx,nz,nx,nz}) {
		next := (side+1)%4
		for ring in 0..=l.rings {
			dist := p.skirt_size*math.pow(f32(ring)/f32(l.rings), 1.6)
			a, b := corners[side]+dirs[side]*dist, corners[next]+dirs[next]*dist
			for k in 0..=count {
				i := base + ring*(count+1)+k
				if ring == 0 {
					j := start[side]+k*step[side]
					dst.verts[i], dst.normals[i], dst.colors[i] = m.verts[j], m.normals[j], m.colors[j]
				} else {
					q := a+(b-a)*(f32(k)/f32(count))
					s := sample(src,q)
					dx := sample(src,q-Vec2{eps,0}).y - sample(src,q+Vec2{eps,0}).y
					dz := sample(src,q-Vec2{0,eps}).y - sample(src,q+Vec2{0,eps}).y
					dst.verts[i] = {q.x,s.y,q.y}
					dst.normals[i] = unit({dx,2*eps,dz})
					dst.colors[i] = splat(dst.normals[i],s.verge,s.pad)
				}
				dst.uvs[i] = dst.verts[i].xz*0.25
				dst.uv2s[i] = {0.5,0.55}
				if ring > 0 && k < count {
					u, v := i32(i), i32(i-count-1)
					copy(dst.indices[cursor:], []i32{u,u+1,v+1,u,v+1,v})
					cursor += 6
				}
			}
		}
		base += (l.rings+1)*(count+1)
	}
}
