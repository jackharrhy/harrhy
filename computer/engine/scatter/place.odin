package scatter

import "core:math"
import le "core:encoding/endian"
import "../../core/kv3"
import "../mesh"
import "../source"

Point :: mesh.Point
Track :: [][4]f32
Error :: enum i32 { None, Size, Width, Depth, Path, Storage }

Region :: struct {
	lo, hi: Point,
	count: int,
}

number :: source.number

region :: proc(d: kv3.Document) -> (Region, Error) {
	lo, a := source.point(d, kv3.get(d,0,"min"))
	hi, b := source.point(d, kv3.get(d,0,"max"))
	if a && b {
		for v,k in lo { lo[k], hi[k] = min(v,hi[k]), max(v,hi[k]) }
	} else {
		p, _ := source.point(d, kv3.get(d,0,"pos"))
		size := Point{80,0,80}
		if i := kv3.get(d,0,"size"); i >= 0 {
			#partial switch d[i].kind {
			case .Vec2:
				size.x, size.z = d[i].value.vector[0], d[i].value.vector[1]
			case .Array:
				if d[i].count < 1 { return {}, .Width }
				ok: bool
				size.x, ok = kv3.as_number(d,i+1)
				if !ok { return {}, .Width }
				if d[i].count < 2 { return {}, .Depth }
				size.z, ok = kv3.as_number(d,d[i+1].next)
				if !ok { return {}, .Depth }
			case: return {}, .Size
			}
		}
		lo, hi = p-size*0.5, p+size*0.5
	}
	count := f64(32)
	if kv3.get(d,0,"density") >= 0 {
		area := max((hi.x-lo.x)*(hi.z-lo.z),1)
		count = math.round(area*number(d, "density",0))
	}
	count = number(d,"count",count)
	if !(count >= 0 && count <= 0x7fffffff/48) { return {}, .Storage }
	return {lo,hi,int(count)}, .None
}

Segment :: struct {
	x, z, dx, dz, r2: f64,
}

excluded :: proc(edges: []Segment, px,pz: f64) -> bool {
	for e in edges {
		x, z := px-e.x, pz-e.z
		n := e.dx*e.dx+e.dz*e.dz
		t := clamp((x*e.dx+z*e.dz)/n,0,1) if n > 1e-6 else 0
		a, b := x-t*e.dx, z-t*e.dz
		if a*a+b*b < e.r2 { return true }
	}
	return false
}

// Tracks correspond to avoid_paths in document order. Reject distant
// segments once, before the rejection sampler enters its inner loop.
exclusions :: proc(d: kv3.Document, reg: Region, tracks: []Track, edges: ^[dynamic]Segment) -> int {
	a := kv3.get(d,0,"avoid_paths")
	if a < 0 || d[a].kind != .Array { return -1 }
	i := a+1
	for k in 0..<d[a].count {
		defer i = d[i].next
		id, ok := kv3.as_string(d,i)
		if !ok { id = kv3.text(d,i,"path_id") }
		base := number(d, "avoid_radius", 6)
		r := number(d, "avoid_radius", number(d, "radius", base, i), i)
		if id == "" || r <= 0 { continue }
		if k >= len(tracks) || len(tracks[k]) == 0 { return k }
		p := tracks[k]
		for j in 1..<len(p) {
			x,z := f64(p[j-1].x), f64(p[j-1].z)
			u,v := f64(p[j].x), f64(p[j].z)
			if min(x,u)-r <= reg.hi.x && max(x,u)+r >= reg.lo.x &&
			   min(z,v)-r <= reg.hi.z && max(z,v)+r >= reg.lo.z {
				append(edges, Segment{x,z,u-x,v-z,r*r})
			}
		}
	}
	return -1
}

place :: proc(d: kv3.Document, reg: Region, tracks: []Track, grids: []mesh.Grid, out: []byte, rocks: Sites = nil, trees: Sites = nil) -> (int, Error) {
	if reg.count < 0 || reg.count > len(out)/48 { return 0, .Storage }
	avoid: [dynamic]Segment
	defer delete(avoid)
	if k := exclusions(d,reg,tracks,&avoid); k >= 0 { return k, .Path }
	seed := i64(42)
	if i := kv3.get(d,0,"seed"); i >= 0 && d[i].kind == .Int { seed = d[i].value.integer }
	rng := stream(seed)
	scale := max(0.05,number(d, "min_scale",0.8))
	high := max(scale,number(d, "max_scale",1.3))
	bearing := number(d, "yaw",180)
	spread := clamp(number(d, "yaw_spread",180),0,180)
	turn := math.PI/180
	base := number(d, "base_y",reg.lo.y)
	ymin, ymax := number(d, "min_y",-1e6), number(d, "max_y",1e6)
	min_slope := max(0,number(d, "min_slope",0))
	max_slope := clamp(number(d, "max_slope",90),0,90)
	drape := len(grids) > 0 && source.flag(d, "snap_terrain", true)
	grove := source.flag(d,"woodland",false)
	roots := number(d,"root_radius",0)
	fallen := kv3.text(d,0,"style") == "deadfall"
	patch := source.integer(d,"patch_seed",seed)
	wind := number(d,"wind_from",180)*turn
	spacing := number(d,"spacing",0)
	feather := max(0,number(d,"edge_fade",0))
	sites: Stand
	defer delete(sites)
	frequency := number(d, "cluster_scale",0)
	cutoff := clamp(number(d, "cluster_threshold",0.48),0,0.99)
	lo,a := source.point(d,kv3.get(d,0,"avoid_box_min"))
	hi,b := source.point(d,kv3.get(d,0,"avoid_box_max"))
	// A band follows the contour through a seed site. Test each member
	// against the same terrain and exclusion rules as its anchor.
	band := clamp(int(source.integer(d,"band_size",1)),1,max(1,reg.count))
	left, first := 0,0
	anchor_x,anchor_z,angle,radius: f64
	n := 0
	for _ in 0..<max(reg.count*24,reg.count+64) {
		if band > 1 && left == 0 {
			// A site whose neighbours all failed their slope or exclusion
			// checks is not a formation. Reject that seed as well.
			if n-first == 1 { n = first }
			if reg.count-n < 2 { break }
		}
		if n == reg.count { break }
		// Rejected candidates still consume all four draws.
		x := uniform(&rng,reg.lo.x,reg.hi.x)
		z := uniform(&rng,reg.lo.z,reg.hi.z)
		s := uniform(&rng,scale,high)
		yaw := uniform(&rng,(bearing-spread)*turn,(bearing+spread)*turn)
		member := left > 0
		taper := f64(0)
		if member {
			slot := band-left
			left -= 1
			offset := f64((slot+1)/2)*(1.0 if slot%2 == 1 else -1.0)
			taper = abs(offset)/f64(band/2)
			along := radius*offset*(1.05-0.23*taper)
			across := radius*(uniform(&rng,-0.52,0.52)-0.35*taper)
			x = anchor_x+along*math.cos(angle)+across*math.sin(angle)
			z = anchor_z-along*math.sin(angle)+across*math.cos(angle)
			s = radius*uniform(&rng,0.72,1.13)*(1-0.53*taper)
			yaw = angle+uniform(&rng,-0.32,0.32)
			if x < reg.lo.x || x > reg.hi.x || z < reg.lo.z || z > reg.hi.z { continue }
		}
		if a && b && x>=lo.x && x<=hi.x && z>=lo.z && z<=hi.z { continue }
		if feather > 0 {
			edge := min(x-reg.lo.x, reg.hi.x-x, z-reg.lo.z, reg.hi.z-z)
			if a && b {
				edge = min(edge, math.hypot(max(0,lo.x-x,x-hi.x),max(0,lo.z-z,z-hi.z)))
			}
			if edge < feather*cluster(x*0.035,z*0.035,patch+4) { continue }
		}
		if excluded(avoid[:],x,z) || !member && !grove && frequency>1e-5 && cluster(x*frequency,z*frequency,seed+97)<cutoff { continue }
		y, slope := base, f64(0)
		if drape {
			owner: int
			y, owner = mesh.highest(grids,x,z,true)
			if owner<0 { continue }
			if grove || min_slope>0 || max_slope<90 { slope = mesh.slope(grids[owner],x,z) }
		}
		if y<ymin || y>ymax || slope<min_slope || slope>max_slope { continue }
		width := s
		if grove {
			// Patch extent and edge breakup stay in world coordinates across regions.
			f := frequency if frequency > 0 else 0.025
			value := cluster(x*f,z*f,patch)*0.68 + cluster(x*f*4,z*f*4,patch+1)*0.32
			if value+0.21 < cutoff { continue }
			if drape { value += suitability(grids,x,y,z,wind) - max(0,slope-12)*0.009 }
			if value < cutoff { continue }
			s *= 0.73+min(0.34,(value-cutoff)*1.4)
			width = s*(0.82+0.43*noise(i64(x*10),i64(z*10),seed))
		}
		if roots > 0 && overlaps(rocks,{x,z},roots*width) { continue }
		pitch: f64
		if fallen {
			if !drape || !overlaps(trees,{x,z},0) { continue }
			dx,dz := 1.42*s*math.cos(yaw),-1.42*s*math.sin(yaw)
			l,a0 := mesh.highest(grids,x-dx,z-dz,true)
			r,a1 := mesh.highest(grids,x+dx,z+dz,true)
			if a0<0 || a1<0 || abs((l+r)*0.5-y)>0.09*s { continue }
			pitch = math.atan2(r-l,2.84*s)
			y = (l+r)*0.5
		}
		if drape && roots>0 && !rootable(grids,x,z,roots*width,ymin) { continue }
		if spacing>0 && !reserve_site(&sites,{x,y,z},spacing) { continue }
		if band > 1 {
			if !member {
				if drape {
					x0,_ := mesh.highest(grids,x-s,z,true)
					x1,_ := mesh.highest(grids,x+s,z,true)
					z0,_ := mesh.highest(grids,x,z-s,true)
					z1,_ := mesh.highest(grids,x,z+s,true)
					if x1 != x0 || z1 != z0 { yaw = math.atan2(x1-x0,z1-z0) }
				}
				first = n
				anchor_x,anchor_z,angle,radius,left = x,z,yaw,s,band-1
			}
			y -= (0.23+0.12*taper)*s
			s *= uniform(&rng,0.51,0.87)
		}
		row := out[48*n:][:48]
		transform := [10]f64{x,y,z,0,math.sin(yaw*0.5),0,math.cos(yaw*0.5),width,s,width}
		if fallen {
			sy,cy := transform[4],transform[6]
			sp,cp := math.sin(pitch*0.5),math.cos(pitch*0.5)
			transform[3],transform[4],transform[5],transform[6] = sy*sp,sy*cp,cy*sp,cy*cp
		}
		for v,i in transform { le.put_u32(row[i*4:], .Little, transmute(u32)f32(v)) }
		le.put_u32(row[40:], .Little, 0xffffffff)
		le.put_u32(row[44:], .Little, 0)
		n += 1
	}
	if band > 1 && n-first == 1 { n = first }
	return n, .None
}
