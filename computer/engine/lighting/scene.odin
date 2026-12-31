package lighting

import "core:math"
import "../../core/kv3"
import "../irradiance"
import "../source"

CONTACT_RADIUS :: irradiance.CONTACT_RADIUS
packet :: irradiance.packet

// A point light sweeps a shrinking box from the receiver to the lamp.
// The two signed distances on each axis must be nonnegative at the same t.
PAD :: 0.002
local_shadow :: proc(receiver, change: Bounds, l: ^Light) -> bool {
	lo, hi := receiver[0], receiver[1]
	a, b := change[0], change[1]
	enter, exit := f64(0), f64(1)
	for p,k in l.pos {
		if p < lo[k]-l.range || p > hi[k]+l.range { return false }
		distances := [2][2]f64{{hi[k]-a[k]+PAD, p-a[k]+PAD}, {b[k]-lo[k]+PAD, b[k]-p+PAD}}
		for pair in distances {
			start, end := pair[0], pair[1]
			if start < 0 {
				if end < 0 { return false }
				enter = max(enter, -start/(end-start))
			} else if end < 0 {
				exit = min(exit, start/(start-end))
			}
		}
	}
	return enter <= exit
}

parallel_shadow :: proc(receiver, change: Bounds, axis: Point) -> bool {
	near, far := f64(0), math.inf_f64(1)
	for d,k in axis {
		first := change[0][k]-receiver[1][k]-PAD
		last := change[1][k]-receiver[0][k]+PAD
		if abs(d) < 1e-9 {
			if first > 0 || last < 0 { return false }
		} else {
			t0, t1 := first/d, last/d
			near = max(near,min(t0,t1))
			far = min(far,max(t0,t1))
		}
	}
	return near <= far
}

affected :: proc(receiver: Bounds, changes: []Bounds, contact: bool, lights: []Light) -> bool {
	for box in changes {
		if contact {
			close := true
			for k in 0..<3 {
				if receiver[1][k]+(CONTACT_RADIUS+PAD) < box[0][k] || receiver[0][k]-(CONTACT_RADIUS+PAD) > box[1][k] {
					close = false
					break
				}
			}
			if close { return true }
		}
		for &l in lights {
			if !l.shadows { continue }
			if l.range > 0 {
				if local_shadow(receiver,box,&l) { return true }
			} else if parallel_shadow(receiver,box,l.axis) { return true }
		}
	}
	return false
}

// Use the same conservative grid estimate for a full document and a splice.
// The final packet size after CSG and relays still determines admission.
@(rodata) STEPS := [6]f64{0.125,0.25,0.75,1.5,3,6}
Sampling :: [6]int

estimate :: proc(d: kv3.Document) -> Sampling {
	cost: Sampling
	kind := kv3.text(d,0,"kind")
	if kv3.text(d,0,"csg")=="sub" { return {} }
	lo,hi,ok := bounds(d)
	minimum := 0
	switch kind {
	case "convex":
		// These faces are sampled on the same grid as boxes. Counting
		// just three vertices per triangle grossly undersizes long walls.
		a := kv3.get(d,0,"verts")
		if a<0 || d[a].kind!=.Array { return {} }
		ok = false
		for i:=a+1;i<d[a].next;i=d[i].next {
			p,valid:=source.point(d,i)
			if !valid {continue}
			if !ok {lo,hi,ok=p,p,true}
			for v,k in p {lo[k],hi[k]=min(lo[k],v),max(hi[k],v)}
		}
		minimum=max(0,2*d[a].count-4)*(3*36+12+48)
	case "box":
	case: return {}
	}
	if !ok { return {} }
	for step,i in STEPS {
		n: [3]int
		for size,k in hi-lo { n[k] = irradiance.segments(size,step) }
		for x,k in n {
			y := n[(k+1)%3]
			cost[i] += 2*((x+1)*(y+1)*36+x*y*24+2*48)
		}
		cost[i]=max(cost[i],minimum)
	}
	return cost
}

spacing :: proc(cost: Sampling, limit: int, requested: f64 = 0.75) -> f64 {
	for size,i in cost {
		if STEPS[i] >= requested && size <= limit { return STEPS[i] }
	}
	return 12
}
