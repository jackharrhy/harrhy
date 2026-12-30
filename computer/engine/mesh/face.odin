package mesh

import le "core:encoding/endian"
import "core:math"
import la "core:math/linalg"
import "core:slice"
import "../irradiance"

Face :: struct {
	points, corners: []Point,
	normal, paint: Point,
	scale, emission: f64,
	slot: u32,
	stamps: []f64,
	has_uv: bool,
	u_axis, v_axis: [4]f64,
}

Buffers :: struct {
	vertices, indices, contacts: []byte,
	samples: []irradiance.Sample,
}

Counts :: struct { vertices, indices, faces: u32 }

@(private)
MAX_BREAKS :: 96

@(private)
insert_break :: proc(arr: []f64, count: ^int, val, lo, hi, tol: f64) {
	if val <= lo + tol || val >= hi - tol || count^ >= len(arr) { return }
	for i in 0..<count^ {
		if abs(arr[i] - val) < tol { return }
	}
	arr[count^] = val
	count^ += 1
}

@(private)
sort_breaks :: proc(arr: []f64) {
	for i in 1..<len(arr) {
		k := arr[i]
		j := i - 1
		for j >= 0 && arr[j] > k {
			arr[j+1] = arr[j]
			j -= 1
		}
		arr[j+1] = k
	}
}

@(private)
build_breaks :: proc(step: f64, au, av: int, flo, fhi: Point, us, vs: []f64) -> (nu, nv: int) {
	us[0], us[1] = flo[au], fhi[au]
	vs[0], vs[1] = flo[av], fhi[av]
	nu, nv = 2, 2
	// Insert world-lattice grid cuts aligned across adjacent coplanar brushes.
	// Topology depends solely on the brush face and scene.spacing so incremental
	// live edits stay byte-identical to cold bakes.
	if step > 0 {
		step_u := step * max(1.0, math.ceil((fhi[au] - flo[au]) / (step * f64(MAX_BREAKS - 2))))
		k0 := math.floor(flo[au] / step_u) + 1
		for k := k0; k*step_u < fhi[au] && nu < len(us); k += 1 {
			insert_break(us, &nu, k*step_u, flo[au], fhi[au], 0.02)
		}
		step_v := step * max(1.0, math.ceil((fhi[av] - flo[av]) / (step * f64(MAX_BREAKS - 2))))
		k0 = math.floor(flo[av] / step_v) + 1
		for k := k0; k*step_v < fhi[av] && nv < len(vs); k += 1 {
			insert_break(vs, &nv, k*step_v, flo[av], fhi[av], 0.02)
		}
	}
	sort_breaks(us[:nu])
	sort_breaks(vs[:nv])
	return
}

@(private)
Clip_Vert :: struct {
	p, n: Point,
}

@(private)
clip_axis :: proc(src: []Clip_Vert, dst: []Clip_Vert, axis: int, edge: f64, keep_ge: bool) -> int {
	if len(src) == 0 { return 0 }
	out := 0
	prev := src[len(src)-1]
	prev_d := (prev.p[axis] - edge) if keep_ge else (edge - prev.p[axis])
	prev_in := prev_d >= -1e-9
	for cur in src {
		cur_d := (cur.p[axis] - edge) if keep_ge else (edge - cur.p[axis])
		cur_in := cur_d >= -1e-9
		if cur_in != prev_in && out < len(dst) {
			denom := prev_d - cur_d
			t := clamp(prev_d / denom, 0, 1) if abs(denom) > 1e-12 else 0
			ip := prev.p + (cur.p - prev.p) * t
			ip[axis] = edge
			inrm := prev.n + (cur.n - prev.n) * t
			dl := la.length(inrm)
			if dl > 1e-7 { inrm /= dl }
			dst[out] = {ip, inrm}
			out += 1
		}
		if cur_in && out < len(dst) {
			dst[out] = cur
			out += 1
		}
		prev, prev_d, prev_in = cur, cur_d, cur_in
	}
	return out
}

@(private)
clip_cell :: proc(poly: []Clip_Vert, au, av: int, u0, u1, v0, v1: f64, out_buf: ^[32]Clip_Vert) -> int {
	tmp: [32]Clip_Vert
	n := clip_axis(poly, tmp[:], au, u0, true)
	if n < 3 { return 0 }
	n = clip_axis(tmp[:n], out_buf[:], au, u1, false)
	if n < 3 { return 0 }
	n = clip_axis(out_buf[:n], tmp[:], av, v0, true)
	if n < 3 { return 0 }
	n = clip_axis(tmp[:n], out_buf[:], av, v1, false)
	return n if n >= 3 else 0
}

@(private)
is_axial_rect :: proc(p: []Point, au, av, an: int, flo, fhi: Point) -> bool {
	if len(p) != 4 || fhi[an] - flo[an] >= 1e-5 { return false }
	for v in p {
		on_u := abs(v[au] - flo[au]) < 1e-5 || abs(v[au] - fhi[au]) < 1e-5
		on_v := abs(v[av] - flo[av]) < 1e-5 || abs(v[av] - fhi[av]) < 1e-5
		if !on_u || !on_v { return false }
	}
	return true
}

@(private)
painted :: proc(v,base: Point, stamps: []f64) -> Point {
	if len(stamps) <= 15 { return base }
	frame := slice.reinterpret([]Point,stamps[:15])
	local := v-frame[0]
	p: Point
	for &x,k in p { x = 0.5+la.dot(local,frame[k+1]) }
	rgb := base
	for s := stamps[15:]; len(s) >= 7; s = s[7:] {
		dist := la.length(p-Point{s[0],s[1],s[2]})
		weight := f64(1) if dist < 0.065 else 0
		if s[3] > 0.001 {
			t := max(0,1-dist/s[3])
			weight = t*t*(3-2*t)
		}
		if weight > 0.001 { rgb += (frame[4]*Point{s[4],s[5],s[6]}-rgb)*weight }
	}
	return rgb
}

put_float :: proc(dst: []byte, value: f32) {
	le.put_u32(dst,.Little,transmute(u32)value)
}

triangle :: proc(dst: []byte, a,b,c: u32, flip: bool = false) {
	le.put_u32(dst,.Little,a)
	le.put_u32(dst[4:],.Little,c if flip else b)
	le.put_u32(dst[8:],.Little,b if flip else c)
}

@(private)
// Without occluders, directional lights and the ambient term depend only
// on the normal. A flat, unpainted face can reuse one packed light sample.
uniform_light :: proc(f: Face, scene: irradiance.View, out: Buffers, bent: bool) -> bool {
	if bent || len(out.vertices) == 0 || len(out.samples) > 0 || len(f.stamps) > 0 || len(scene.nodes) > 0 {
		return false
	}
	for lamp in scene.lamps {
		if irradiance.light(lamp).range != 0 { return false }
	}
	return true
}

@(private)
emit_vertex :: proc(out: Buffers, v, normal: Point, f: Face, u, w: int, scene: irradiance.View,
                    uniform: bool, idx: int) {
	dst := out.vertices[36*idx:][:36]
	put_point(dst,v)
	put_point(dst[12:],normal)
	if f.has_uv && f.scale >= 0 {
		put_float(dst[24:], f32(la.dot(v, f.u_axis.xyz) + f.u_axis.w))
		put_float(dst[28:], f32(la.dot(v, f.v_axis.xyz) + f.v_axis.w))
	} else {
		put_float(dst[24:],f32(f.scale if f.scale < 0 else v[u]*f.scale))
		put_float(dst[28:],f32(0 if f.scale < 0 else v[w]*f.scale))
	}
	if uniform && idx > 0 {
		// A finish packs its brush tint and light direction in both UV words.
		start := 24 if f.slot > 0 else 32
		copy(dst[start:],out.vertices[start:36])
		return
	}
	rgb := painted(v,f.paint,f.stamps)
	samples := out.samples
	if len(samples) > 0 {
		samples[idx] = {v.x,v.y,v.z,normal.x,normal.y,normal.z,rgb.x,rgb.y,rgb.z,f64(f.slot),f.emission}
	} else {
		irradiance.illuminate(dst[32:],v,normal,rgb,scene,f.slot,dst[24:32],emission=f.emission)
	}
}

// World-lattice dicing ensures coplanar adjacent brushes share identical edge
// samples while keeping face topology independent of neighboring occluders.
face :: proc(f: Face, scene: irradiance.View, first: u32, out: Buffers = {}) -> Counts {
	p,n := f.points,f.normal
	if len(p) < 3 { return {} }
	bent := false
	for c in f.corners {
		if c != n { bent = true; break }
	}
	u := 2 if abs(n.y) <= 0.65 && abs(n.x) > abs(n.z) else 0
	w := 2 if abs(n.y) > 0.65 else 1
	uniform := uniform_light(f,scene,out,bent)
	contact_count := u32(collide(out.contacts,p,n)/48)

	// Un-subdivided fast path.
	if scene.spacing <= 0 {
		nv, ni := len(p), 3*(len(p)-2)
		if len(out.vertices) == 0 { return {u32(nv),u32(ni),contact_count} }
		for i in 0..<nv {
			emit_vertex(out, p[i], f.corners[i] if bent else n, f, u, w, scene, uniform, i)
		}
		flip := la.dot(la.cross(p[1]-p[0],p[2]-p[0]),n) < 0
		for i in 2..<u32(len(p)) { triangle(out.indices[12*(i-2):],first,first+i-1,first+i,flip) }
		return {u32(nv),u32(ni),contact_count}
	}

	// Dominant normal axis and tangent axes.
	an := 0
	if abs(n.y) > abs(n[an]) { an = 1 }
	if abs(n.z) > abs(n[an]) { an = 2 }
	au := (an + 1) % 3
	av := (an + 2) % 3
	flo, fhi := p[0], p[0]
	for v in p[1:] {
		for k in 0..<3 {
			if v[k] < flo[k] { flo[k] = v[k] }
			if v[k] > fhi[k] { fhi[k] = v[k] }
		}
	}
	us_buf, vs_buf: [MAX_BREAKS]f64
	nu_pts, nv_pts := build_breaks(scene.spacing, au, av, flo, fhi, us_buf[:], vs_buf[:])
	us, vs := us_buf[:nu_pts], vs_buf[:nv_pts]
	nx, ny := nu_pts - 1, nv_pts - 1

	// Axis-aligned rectangle fast path (exact shared vertex grid).
	if is_axial_rect(p, au, av, an, flo, fhi) {
		nv := nu_pts * nv_pts
		ni := 6 * nx * ny
		if len(out.vertices) == 0 { return {u32(nv), u32(ni), contact_count} }
		plane_c := p[0][an]
		// Corner normal bilinear lookup when bent.
		for iy in 0..<nv_pts {
			for ix in 0..<nu_pts {
				idx := iy*nu_pts + ix
				v: Point
				v[an] = plane_c
				v[au] = us[ix]
				v[av] = vs[iy]
				normal := n
				if bent {
					// Match nearest face corner weights for axial rectangle.
					tx := (v[au] - flo[au]) / max(1e-9, fhi[au] - flo[au])
					ty := (v[av] - flo[av]) / max(1e-9, fhi[av] - flo[av])
					c00, c10, c01, c11 := n, n, n, n
					for ci in 0..<4 {
						hi_u := abs(p[ci][au] - fhi[au]) < 1e-5
						hi_v := abs(p[ci][av] - fhi[av]) < 1e-5
						if !hi_u && !hi_v { c00 = f.corners[ci] }
						else if hi_u && !hi_v { c10 = f.corners[ci] }
						else if !hi_u && hi_v { c01 = f.corners[ci] }
						else { c11 = f.corners[ci] }
					}
					blend := (c00*(1-tx)+c10*tx)*(1-ty) + (c01*(1-tx)+c11*tx)*ty
					dl := la.length(blend)
					if dl > 1e-7 { normal = blend/dl }
				}
				emit_vertex(out, v, normal, f, u, w, scene, uniform, idx)
			}
		}
		// Compute winding flip against authored normal using cell axes.
		du_vec, dv_vec := Point{}, Point{}
		du_vec[au] = 1
		dv_vec[av] = 1
		flip := la.dot(la.cross(du_vec, dv_vec), n) < 0
		for y in 0..<ny {
			for x in 0..<nx {
				i := first + u32(y*nu_pts + x)
				j := i + u32(nu_pts)
				dst := out.indices[24*(y*nx + x):]
				triangle(dst, i, i+1, j+1, flip)
				triangle(dst[12:], i, j+1, j, flip)
			}
		}
		return {u32(nv), u32(ni), contact_count}
	}

	// General convex polygon path (hull triangles, oblique quads, CSG N-gons):
	// clip against every world-lattice + occluder cell so seam vertices match exactly.
	if nx <= 1 && ny <= 1 {
		nv, ni := len(p), 3*(len(p)-2)
		if len(out.vertices) == 0 { return {u32(nv),u32(ni),contact_count} }
		for i in 0..<nv {
			emit_vertex(out, p[i], f.corners[i] if bent else n, f, u, w, scene, uniform, i)
		}
		flip := la.dot(la.cross(p[1]-p[0],p[2]-p[0]),n) < 0
		for i in 2..<u32(len(p)) { triangle(out.indices[12*(i-2):],first,first+i-1,first+i,flip) }
		return {u32(nv),u32(ni),contact_count}
	}

	src_buf: [32]Clip_Vert
	m_src := min(len(p), len(src_buf))
	for i in 0..<m_src {
		src_buf[i] = {p[i], f.corners[i] if bent else n}
	}
	cell_buf: [32]Clip_Vert
	cell_ids: [32]u32
	weld: map[[3]i64]u32
	defer delete(weld)
	total_v, total_i := 0, 0
	writing := len(out.vertices) > 0
	for iy in 0..<ny {
		for ix in 0..<nx {
			cn := clip_cell(src_buf[:m_src], au, av, us[ix], us[ix+1], vs[iy], vs[iy+1], &cell_buf)
			if cn < 3 { continue }
			// Skip zero-area sliver clips.
			area := 0.0
			for k in 1..<cn-1 {
				area += la.length(la.cross(cell_buf[k].p - cell_buf[0].p, cell_buf[k+1].p - cell_buf[0].p))
			}
			if area < 1e-8 { continue }
			for k in 0..<cn {
				vp := cell_buf[k].p
				key := [3]i64{i64(math.round(vp.x*10000)), i64(math.round(vp.y*10000)), i64(math.round(vp.z*10000))}
				id, exists := weld[key]
				if !exists {
					id = u32(total_v)
					weld[key] = id
					if writing {
						emit_vertex(out, vp, cell_buf[k].n, f, u, w, scene, false, total_v)
					}
					total_v += 1
				}
				cell_ids[k] = first + id
			}
			if writing {
				flip := la.dot(la.cross(cell_buf[1].p - cell_buf[0].p, cell_buf[2].p - cell_buf[0].p), n) < 0
				for k in 2..<cn {
					triangle(out.indices[4*(total_i+3*(k-2)):], cell_ids[0], cell_ids[k-1], cell_ids[k], flip)
				}
			}
			total_i += 3*(cn-2)
		}
	}
	return {u32(total_v), u32(total_i), contact_count}
}
