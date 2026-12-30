package inspection

import "core:fmt"
import "../../core/kv3"
import "../source"

@(private)
number :: proc(v: f64) -> string {
	buf := make([]byte,384)
	return kv3.decimal_text(buf,v)
}
@(private)
positive_size :: proc(d: kv3.Document,i: int) -> bool {
	if i < 0 { return true }
	v := d[i].value.vector
	#partial switch d[i].kind {
	case .Vec2: return v.x > 0 && v.y > 0
	case .Vec3: return v.x > 0 && v.z > 0
	case .Int,.Float: n,_ := kv3.as_number(d,i); return n > 0
	case .Array:
		if d[i].count < 2 { return false }
		j := d[i+1].next
		if d[i].count >= 3 { j = d[j].next }
		x,_ := kv3.as_number(d,i+1)
		z,_ := kv3.as_number(d,j)
		return x > 0 && z > 0
	}
	return false
}

@(private)
guide :: proc(s: ^State,b: kv3.Document) {
	a := kv3.get(b,0,"pts")
	has := a >= 0 && b[a].kind == .Array && b[a].count >= 2
	if s.kind == "path" {
		if !has { issue(s,"pts","path brush requires pts array with at least 2 points") }
		return
	}
	if id := kv3.text(b,0,"path_id"); id != "" {
		if !s.paths[id] { issue(s,"path_id",fmt.aprintf("ribbon references unknown path_id '%s'",id)) }
	} else if !has { issue(s,"path_id","ribbon requires either a valid 'path_id' or 'pts' with at least 2 points") }
	if w := source.number(b,"width",1); w <= 0 { issue(s,"width",fmt.aprintf("ribbon width must be > 0 (got %s)",number(w))) }
}

@(private)
terrain_tools :: proc(s: ^State,b: kv3.Document, tool: string) {
	key := fmt.aprintf("%ss",tool)
	for obj,i in source.elements(b,key) {
		p := fmt.aprintf("%s[%d]",key,i)
		if obj[0].kind != .Object {
			issue(s,p,fmt.aprintf("terrain %s entry must be an object",tool))
			continue
		}
		if _,ok := source.vector(obj,"pos"); !ok {
			issue(s,fmt.aprintf("%s.pos",p),fmt.aprintf("terrain %s requires vec3 pos",tool))
		}
		if tool == "pad" && !positive_size(obj,kv3.get(obj,0,"size")) {
			issue(s,fmt.aprintf("%s.size",p),"terrain pad size must have positive XZ dimensions")
		}
		for name in ([2]string{"radius","falloff"}) {
			if name == "radius" && tool == "pad" { continue }
			if v := source.number(obj,name,0); v < 0 {
				issue(s,fmt.aprintf("%s.%s",p,name),fmt.aprintf("terrain %s %s must be >= 0 (got %s)",tool,name,number(v)))
			}
		}
		if mode,ok := kv3.as_string(obj,kv3.get(obj,0,"mode")); tool == "sculpt" && ok {
			switch mode {
			case "add","flatten","raise":
			case: issue(s,fmt.aprintf("%s.mode",p),fmt.aprintf("unknown terrain sculpt mode '%s' (expected add, flatten, or raise)",mode))
			}
		}
	}
}

@(private)
landscape :: proc(s: ^State,b: kv3.Document,r: ^Report) {
	a,a_ok := source.vector(b,"min")
	z,z_ok := source.vector(b,"max")
	if a_ok && z_ok {
		if a.x >= z.x || a.z >= z.z {
			issue(s,"min/max",fmt.aprintf("%s XZ bounds must satisfy min.x < max.x and min.z < max.z (min=%v max=%v)",s.kind,a,z))
		} else { expand(r,a,z) }
	} else if !positive_size(b,kv3.get(b,0,"size")) {
		issue(s,"size",fmt.aprintf("%s size must have positive XZ dimensions",s.kind))
	}
	key := "flatten_paths"
	if s.kind == "terrain" {
		if v := source.number(b,"cell_size",1); v <= 0 {
			issue(s,"cell_size",fmt.aprintf("terrain cell_size must be > 0 (got %s)",number(v)))
		}
		heightmap(s,b)
		terrain_tools(s,b,"pad")
		terrain_tools(s,b,"sculpt")
	} else {
		key = "avoid_paths"
		lo,has_lo := kv3.as_number(b,kv3.get(b,0,"min_scale"))
		hi,has_hi := kv3.as_number(b,kv3.get(b,0,"max_scale"))
		if has_lo && has_hi && lo > hi {
			issue(s,"min_scale/max_scale",fmt.aprintf("scatter min_scale (%s) exceeds max_scale (%s)",number(lo),number(hi)))
		}
	}
	for item,i in source.elements(b,key) {
		id,ok := kv3.as_string(item,0)
		if !ok { id = kv3.text(item,0,"path_id") }
		if s.paths[id] { continue }
		field := fmt.aprintf("%s[%d]",key,i)
		if id == "" { issue(s,field,fmt.aprintf("%s %s entry requires a non-empty path_id",s.kind,key)) }
		else { issue(s,field,fmt.aprintf("%s %s references unknown path_id '%s'",s.kind,key,id)) }
	}
}
