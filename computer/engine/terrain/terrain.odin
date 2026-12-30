// Build a height grid, its playable mesh and the visual skirt from one set
// of samples. The caller owns all output slices, scratch lives for one build.
package terrain

import "core:math"
import "../heightfield"

Vec2 :: [2]f32
Vec3 :: [3]f32
Pad :: struct { pos: Vec3, size: Vec2, falloff, yaw_deg: f32 }
Sculpt_Mode :: enum u32 { Add, Flatten, Raise, Lower, Smooth }
Sculpt :: struct { pos: Vec3, radius, strength, falloff: f32, mode: Sculpt_Mode }
Path :: struct { width, falloff, y_offset: f32, segments: [][2]Vec3 }
Op :: enum u32 { Add, Sub, Raise, Flatten, Min }
Shape :: enum u32 { Box, Cone, Sphere, Cylinder, Ridge, Crater }
Volume :: struct {
	shape: Shape,
	op: Op,
	lo, hi: Vec3,
	yaw_deg, weight, feather, noise, noise_freq, warp, warp_freq, radial_noise, ridge_sharpness: f32,
	seed: i32,
}
Noise_Mode :: enum u32 { Fbm, Ridged, Billow, Warped_Ridged, IQ_Mountains }
Noise :: struct {
	mode: Noise_Mode,
	op: Op,
	amplitude, frequency: f32,
	octaves: u32,
	warp, warp_freq, offset_y: f32,
	seed: i32,
	mask_center: Vec2,
	mask_inner, mask_outer: f32,
	mask_invert: bool,
	mask_noise: f32,
}
Erosion :: struct {
	droplets: u32,
	erosion_strength, deposition, evaporation, inertia: f32,
	max_steps, thermal_iters: u32,
	talus_angle: f32,
	terrace_steps: u32,
	terrace_sharpness: f32,
}
Strata :: struct { step_height, sharpness, min_slope, noise: f32, seed: i32 }
Layer :: struct {
	weight: f32,
	effect: union {Volume, Noise, Erosion, Strata},
}
Settings :: struct {
	min_x, max_x, min_z, max_z, cell_size: f32,
	seed: i32,
	base_y, amplitude, frequency: f32,
	octaves: u32,
	skirt_size: f32,
	include_collider: bool,
}
Params :: struct {
	using settings: Settings,
	heightmap: ^heightfield.Grid,
	pads: []Pad,
	sculpts: []Sculpt,
	paths: []Path,
	volumes: []Volume,
	erosion: Erosion,
	layers: []Layer,
}

Layout :: struct {
	cols, rows, rings: int,
	verts, indices, faces, skirt_verts, skirt_indices: int,
	lo, hi, step: Vec2,
}
Mesh :: struct {
	verts, normals: []Vec3,
	uvs, uv2s: []Vec2,
	colors: [][4]f32,
	indices: []i32,
}
Output :: struct {
	ground, skirt: Mesh,
	faces: []Vec3,
	heights, road_dists: []f32,
	aabb_min, aabb_max: Vec3,
}

// Crops of one elevation survey must carry the same knots even at
// T junctions. Never stretch a rounded number of cells to fit a crop.
Axes :: [2][]f32

layout :: proc(p: Settings, axes: Axes = {}) -> Layout {
	lo := Vec2{min(p.min_x, p.max_x), min(p.min_z, p.max_z)}
	hi := Vec2{max(p.min_x, p.max_x), max(p.min_z, p.max_z)}
	cell := max(p.cell_size, 0.25)
	count: [2]int
	for &n, i in count {
		if hi[i]-lo[i] < 1 { hi[i] = lo[i]+1 }
		n = int(clamp(math.round((hi[i]-lo[i])/cell), 1, 1024))
	}
	for axis,i in axes { if len(axis)>1 { count[i] = len(axis)-1 } }
	nx, nz := count.x, count.y
	rings := p.skirt_size > 0.05 ? int(clamp(math.ceil(p.skirt_size/max(cell*6, 24)), 2, 6)) : 0
	return Layout{
		cols = nx+1, rows = nz+1, rings = rings,
		verts = (nx+1)*(nz+1), indices = nx*nz*6, faces = p.include_collider ? nx*nz*6 : 0,
		skirt_verts = rings > 0 ? 2*(nx+nz+2)*(rings+1) : 0,
		skirt_indices = 12*(nx+nz)*rings,
		lo = lo, hi = hi, step = (hi-lo)/Vec2{f32(nx),f32(nz)},
	}
}

fits :: proc(m: Mesh, verts, indices: int) -> bool {
	return len(m.verts) == verts && len(m.normals) == verts && len(m.uvs) == verts &&
	       len(m.uv2s) == verts && len(m.colors) == verts && len(m.indices) == indices
}

Field :: struct {
	using layout: Layout,
	height, pad, verge, flow, wear, scratch: []f32,
}

build :: proc(p: ^Params, out: ^Output, axes: Axes = {}) -> bool {
	l := layout(p.settings,axes)
	if !fits(out.ground, l.verts, l.indices) || !fits(out.skirt, l.skirt_verts, l.skirt_indices) ||
	   len(out.heights) != l.verts || len(out.road_dists) != l.verts || len(out.faces) != l.faces {
		return false
	}
	source, ok := prepare(p)
	if !ok { return false }
	memory, err := make([]f32, 5*l.verts, context.temp_allocator)
	if err != nil { return false }
	n := l.verts
	f := Field{l, out.heights, memory[:n], memory[n:2*n], memory[2*n:3*n], memory[3*n:4*n], memory[4*n:]}
	m := out.ground
	for z in 0..<l.rows {
		for x in 0..<l.cols {
			i := z*l.cols+x
			q := l.lo + Vec2{f32(x), f32(z)}*l.step
			if len(axes[0])>0 { q.x = axes[0][x] }
			if len(axes[1])>0 { q.y = axes[1][z] }
			s := sample(&source, q)
			f.height[i], out.road_dists[i], f.verge[i], f.pad[i] = s.y, s.road, s.verge, s.pad
			m.verts[i] = {q.x, s.y, q.y}
			m.uvs[i] = q*0.25
		}
	}
	for &v in p.volumes { apply_volume(&f, &v, 1) }
	erode(&f, &p.erosion, 1, p.seed)
	for &layer, i in p.layers {
		w := layer.weight
		if w <= 1e-4 { continue }
		switch &effect in layer.effect {
		case Volume: apply_volume(&f, &effect, w)
		case Noise: apply_noise(&f, &effect, w)
		case Strata: apply_strata(&f, &effect, w)
		case Erosion: erode(&f, &effect, w, p.seed+i32(i+1)*7919)
		}
	}
	for stamp in p.sculpts {
		if stamp.mode == .Smooth { smooth(&f, stamp) }
	}
	bottom, top := math.inf_f32(1), math.inf_f32(-1)
	cell := max((l.step.x+l.step.y)*0.5, 0.25)
	for z in 0..<l.rows {
		a, b := max(z-1, 0), min(z+1, l.rows-1)
		for x in 0..<l.cols {
			i := z*l.cols+x
			y := f.height[i]
			m.verts[i].y = y
			bottom, top = min(bottom, y), max(top, y)
			c, d := max(x-1, 0), min(x+1, l.cols-1)
			left, right := f.height[z*l.cols+c], f.height[z*l.cols+d]
			down, up := f.height[a*l.cols+x], f.height[b*l.cols+x]
			normal := unit({-(right-left)/(f32(d-c)*l.step.x), 1, -(up-down)/(f32(b-a)*l.step.y)})
			// A cropped survey still has neighbours across the crop line.
			if p.heightmap != nil && (len(axes[0])>0 || x == 0 || z == 0 || x == l.cols-1 || z == l.rows-1) {
				step := p.heightmap.header.cell_size
				q := m.verts[i].xz
				dx,dz := Vec2{step,0},Vec2{0,step}
				h := p.heightmap.header
				if q.x-step >= h.min_x && q.y-step >= h.min_z &&
				   q.x+step <= h.min_x+f32(h.cols-1)*step && q.y+step <= h.min_z+f32(h.rows-1)*step {
					left,right = sample(&source,q-dx).y,sample(&source,q+dx).y
					down,up = sample(&source,q-dz).y,sample(&source,q+dz).y
					normal = unit({left-right,2*step,down-up})
				}
			}
			m.normals[i] = normal
			m.colors[i] = splat(normal, f.verge[i], f.pad[i])
			curve := clamp((y-0.25*(left+right+down+up))/cell, -1, 1)
			flow := clamp(f.flow[i]*0.55, 0, 1)
			wear := clamp(f.wear[i]*0.45, -0.5, 0.5)
			m.uv2s[i] = {clamp(0.5+wear-flow*0.42+curve*0.14, 0, 1), clamp(0.55+curve*0.48-flow*0.32, 0.05, 1)}
			if x+1 < l.cols && z+1 < l.rows {
				k := 6*(z*(l.cols-1)+x)
				t, u := i32(i), i32(i+l.cols)
				// Both consumers use the same 0 -> 3 diagonal.
				copy(m.indices[k:], []i32{t,t+1,u+1,t,u+1,u})
			}
		}
	}
	for &face, i in out.faces { face = m.verts[m.indices[i]] }
	if math.is_inf(bottom) || math.is_inf(top) { bottom, top = p.base_y, p.base_y }
	out.aabb_min, out.aabb_max = {l.lo.x, bottom, l.lo.y}, {l.hi.x, top, l.hi.y}
	if l.rings > 0 { skirt(&source, l, m, out.skirt) }
	return true
}

unit :: proc(v: Vec3) -> Vec3 {
	length2 := v.x*v.x + v.y*v.y + v.z*v.z
	if length2 <= 1e-12 { return {0,1,0} }
	return v*(1/math.sqrt(length2))
}

splat :: proc(normal: Vec3, verge, pad: f32) -> [4]f32 {
	rock := smoothstep(0.14, 0.38, clamp(1-normal.y, 0, 1))
	road := clamp(verge, 0, 1)*0.85*(1-0.5*rock)
	concrete := clamp(pad, 0, 1)*0.85
	grass := max(1-rock, 0)*(1-road)*(1-concrete)
	sum := grass+rock+road+concrete
	if sum <= 1e-6 { return {1,0,0,0} }
	return [4]f32{grass, rock, road, concrete} * (1/sum)
}
