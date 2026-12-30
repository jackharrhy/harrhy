package valve

import "../../core/kv3"
import "../material"

@(private)
Bounds :: struct {
	lo, hi: Point,
	valid: bool,
}

@(private)
include :: proc(b: ^Bounds,p: Point) {
	if !b.valid { b^ = {p,p,true}; return }
	for v,i in p { b.lo[i],b.hi[i] = min(b.lo[i],v),max(b.hi[i],v) }
}

@(private)
Volume :: struct {
	vertices: []Point,
	planes: []Equation,
	sides: []Side,
}

@(private)
volumes :: proc(brushes: []Brush, scale: f64) -> (result: []Volume, bounds: Bounds) {
	result = make([]Volume,len(brushes))
	for brush,i in brushes {
		h := intersect(brush.sides)
		for &v in h.points {
			v = internal(v,scale)
			include(&bounds,v)
		}
		result[i] = {h.points,h.planes,brush.sides}
	}
	return
}

@(private)
side_index :: proc(n: Point) -> int {
	for x,i in n {
		if abs(x)>0.999 && abs(n[(i+1)%3])<0.002 && abs(n[(i+2)%3])<0.002 {
			return i if x >= 0 else i+3
		}
	}
	return -1
}

@(private)
bind :: proc(b: ^Import, raw: string, ramp: bool) -> string {
	name := dev_material(raw,ramp) if b.dev else raw
	if !tool(name) { b.textures[name] = true }
	return name
}

@(private)
emit_volume :: proc(b: ^Import, v: Volume, id: i64, solid: bool, group: string, offset: Point) -> bool {
	if len(v.vertices)<4 { return false }
	mats := make([]string,len(v.sides))
	counts: map[string]int
	dominant := ""
	for side,i in v.sides {
		name := texture(side.texture)
		mats[i] = name
		if ignored(name) { continue }
		counts[name] += 1
		if counts[name]>counts[dominant] || counts[name]==counts[dominant] && name>dominant {
			dominant = name
		}
	}
	if dominant == "" { return false }
	trigger := dominant == "trigger" && len(counts) == 1
	box := len(v.planes)==6 && len(v.vertices)==8
	sides: [6]string
	side_idx: [6]int
	if box {
		for p in v.planes {
			i := side_index(p.normal.yzx)
			if i < 0 || sides[i] != "" { box=false; break }
			sides[i] = mats[p.index]
			side_idx[i] = p.index
		}
	}
	extent: Bounds
	verts := make([]Point,len(v.vertices))
	for p,i in v.vertices {
		q := p-offset
		verts[i] = {rounded(q.x),rounded(q.y),rounded(q.z)}
		include(&extent,verts[i])
	}
	for size in extent.hi-extent.lo { if size < 1e-4 { return false } }
	mat := bind(b,dominant,!box)
	dst := &b.builder
	root := kv3.begin(dst,"",.Object)
	kv3.put(dst,"id",.Int,{integer=id})
	if box {
		b.stats.boxes += 1
		kv3.put_text(dst,"kind","box")
		kv3.put_point(dst,"min",extent.lo)
		kv3.put_point(dst,"max",extent.hi)
		kv3.put_text(dst,"mat",mat)
		faces := -1
		keys := material.FACES
		for raw,i in sides {
			if ignored(raw) { continue }
			name := bind(b,raw,false)
			s := v.sides[side_idx[i]]
			has_uv := s.uv_scale[0] > 0 && s.uv_scale[1] > 0 &&
			          (abs(s.u_axis[3]) > 1e-4 || abs(s.v_axis[3]) > 1e-4 ||
			           abs(s.uv_scale[0]-0.25) > 1e-4 || abs(s.uv_scale[1]-0.25) > 1e-4)
			if name == mat && !has_uv { continue }
			if faces < 0 { faces = kv3.begin(dst,"faces",.Object) }
			if has_uv {
				fo := kv3.begin(dst,keys[i],.Object)
				kv3.put_text(dst,"mat",name)
				// Canonical normalized tile scale assuming 512px reference tile (exact per-face when texture dims known).
				us := units(b.scale) / (s.uv_scale[0] * 512.0)
				put_number(dst,"uv_scale",clamp(us,0.01,64.0))
				kv3.put(dst,"uv_offset",.Vec2,{vector={rounded(s.u_axis[3]/512.0),rounded(s.v_axis[3]/512.0),0,0}})
				kv3.finish(dst,fo)
			} else {
				kv3.put_text(dst,keys[i],name)
			}
		}
		if faces >= 0 { kv3.finish(dst,faces) }
	} else {
		b.stats.convexes += 1
		kv3.put_text(dst,"kind","convex")
		kv3.put_text(dst,"mat",mat)
		a := kv3.begin(dst,"verts",.Array)
		for p in verts { kv3.put_point(dst,"",p) }
		kv3.finish(dst,a)
	}
	if !solid || trigger { kv3.put(dst,"solid",.Bool,{}) }
	else if b.luxel > 0 { put_number(dst,"luxel",b.luxel) }
	if group != "" { kv3.put_text(dst,"group",group) }
	kv3.finish(dst,root)
	return true
}

@(private)
emit_volumes :: proc(b: ^Import, items: []Volume, id: ^i64, solid: bool, group: string, offset: Point) {
	for item in items {
		if emit_volume(b,item,id^,solid,group,offset) { id^ += 1 }
		else { b.stats.skipped += 1 }
	}
}
