package irradiance

import la "core:math/linalg"
import "core:slice"

// A borrowed view of the validated lighting packet. Offsets in the BVH
// are relative to nodes, independent of how many lamps precede it.
View :: struct {
	lamps: [][14]f64,
	nodes: []f64,
	ambient: [3]Point,
	contact, spacing: f64,
}

view :: proc(packet: []f64) -> View {
	end := 13+14*int(packet[0])
	v := View{
		lamps = slice.reinterpret([][14]f64,packet[13:end]),
		nodes = packet[end:][:int(packet[1])],
		contact = packet[12],
		spacing = packet[2],
	}
	copy(v.ambient[:],slice.reinterpret([]Point,packet[3:12]))
	return v
}

light :: proc(row: [14]f64) -> Light {
	flags := u32(row[13])
	return {{row[0],row[1],row[2]}, {row[3],row[4],row[5]}, row[6], row[7],
	        {row[8],row[9],row[10]}, row[11], row[12], (flags & 1) != 0, (flags & 2) != 0, (flags & 4) != 0}
}

// The bake traces every stratified sample. For real-time shading, use
// the centroid and total flux of the source region marked by the compiler.
// Adjacent independent lamps never coalesce, even at identical positions.
emitter :: proc(rows: [][14]f64) -> (Light, int) {
	l := light(rows[0])
	n := 1
	for n < len(rows) && (u32(rows[n][13]) & 4) != 0 {
		l.pos += Point{rows[n][0],rows[n][1],rows[n][2]}
		l.energy += rows[n][6]
		n += 1
	}
	l.pos /= f64(n)
	return l,n
}

@(private)
hits_cell :: proc(p,d: Point, enter, exit: f64, planes: []Plane) -> bool {
	lo,hi := enter,exit
	for plane in planes {
		slope := la.dot(plane.xyz,d)
		gap := plane.w-la.dot(plane.xyz,p)
		if abs(slope) < 1e-9 {
			if gap <= 1e-6 { return false }
		} else if slope < 0 {
			lo = max(lo,gap/slope)
		} else {
			hi = min(hi,gap/slope)
		}
		if lo >= hi { return false }
	}
	return true
}

blocked :: proc(p,d: Point, reach: f64, nodes: []f64) -> bool {
	for i := 0; i < len(nodes); {
		box := nodes[i:]
		end := int(box[6])
		lo,hi := f64(1e-4),reach
		hit := true
		for x,k in d {
			if abs(x) < 1e-9 {
				if p[k] <= box[k]+1e-6 || p[k] >= box[k+3]-1e-6 { hit = false; break }
				continue
			}
			a,b := (box[k]-p[k])/x, (box[k+3]-p[k])/x
			if a > b { a,b = b,a }
			lo,hi = max(lo,a), min(hi,b)
			if lo >= hi { hit = false; break }
		}
		if hit {
			if end != i+8+4*int(box[7]) { i += 8; continue }
			if hits_cell(p,d,lo,hi,slice.reinterpret([]Plane,nodes[i+8:end])) { return true }
		}
		i = end
	}
	return false
}

// Push a sample point out of a shallow leaf-solid penetration (e.g. wall-flush props
// placed a sub-millimetre inside a brush plane) so AO and light rays do not self-block.
depenetrate :: proc(p: Point, nodes: []f64, max_depth: f64 = 0.015) -> Point {
	out := p
	for i := 0; i < len(nodes); {
		box := nodes[i:]
		end := int(box[6])
		if out.x <= box[0] || out.x >= box[3] ||
		   out.y <= box[1] || out.y >= box[4] ||
		   out.z <= box[2] || out.z >= box[5] {
			i = end
			continue
		}
		if end != i+8+4*int(box[7]) { i += 8; continue }
		min_gap := f64(1e30)
		best_n: Point
		for k in 0..<3 {
			lo_gap := out[k] - box[k]
			if lo_gap < min_gap {
				min_gap = lo_gap
				best_n = {}
				best_n[k] = -1
			}
			hi_gap := box[k+3] - out[k]
			if hi_gap < min_gap {
				min_gap = hi_gap
				best_n = {}
				best_n[k] = 1
			}
		}
		planes := slice.reinterpret([]Plane, nodes[i+8:end])
		inside := true
		for plane in planes {
			gap := plane.w - la.dot(plane.xyz, out)
			if gap <= 0 { inside = false; break }
			if gap < min_gap { min_gap = gap; best_n = plane.xyz }
		}
		if inside && min_gap < max_depth {
			out += best_n * (min_gap + 0.0015)
		}
		i = end
	}
	return out
}

@(private)
visibility :: proc(p,n: Point, reach: f64, nodes: []f64) -> (scale: f64, mask: u32) {
	if reach <= 0 || len(nodes) == 0 { return 1,0 }
	ring := [8][2]f64{{1,0},{-1,0},{0,1},{0,-1},{0.707107,0.707107},
	                   {-0.707107,0.707107},{0.707107,-0.707107},{-0.707107,-0.707107}}
	axis: Point
	axis[int(abs(n.y) <= 0.9)] = 1
	u := la.cross(n,axis)
	u *= 1/max(la.length(u),1e-9)
	v := la.cross(n,u)
	hits := 0
	for q,i in ring {
		d := 0.6*n+0.8*(q.x*u+q.y*v)
		if blocked(p,d,reach,nodes) { mask |= 1<<uint(i); hits += 1 }
	}
	open := 1-f64(hits)*0.125
	return 0.2+0.8*open*open, mask
}

@(private)
ray :: proc(l: Light, v: Point) -> (Point, f64, bool) {
	if l.range == 0 { return l.axis,1e30,true }
	target := l.pos
	if l.cone < -1.5 {
		half_len := -(l.cone + 2.0)
		t := clamp(la.dot(v - l.pos, l.axis), -half_len, half_len)
		target = l.pos + l.axis * t
	}
	d := target-v
	dist := la.length(d)
	if dist >= l.range || dist < 0.0001 { return {},0,false }
	return d/dist,dist,true
}

// The rest of the world can occlude any subset of the rays, so matching
// hit counts alone cannot establish that the receiver is unchanged.
visibility_changed :: proc(v,n: Point, scene: View, before,after: []f64) -> bool {
	pb := depenetrate(v+n*0.001, before)
	pa := depenetrate(v+n*0.001, after)
	_,a := visibility(pb,n,scene.contact,before)
	_,b := visibility(pa,n,scene.contact,after)
	if a != b { return true }
	for row in scene.lamps {
		l := light(row)
		if !l.shadows { continue }
		db,dist_b,ok_b := ray(l,pb)
		da,dist_a,ok_a := ray(l,pa)
		if ok_b != ok_a { return true }
		if !ok_b { continue }
		rb, ra := max(0.0, dist_b - 0.005), max(0.0, dist_a - 0.005)
		hb := rb > 0 && blocked(pb,db,rb,before)
		ha := ra > 0 && blocked(pa,da,ra,after)
		if hb != ha { return true }
	}
	return false
}
