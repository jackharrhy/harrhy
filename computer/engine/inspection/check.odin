// Map preflight shares the compiler's document, material keys and cutter
// predicate. A report borrows strings from the map and its scratch arena.
package inspection

import "core:fmt"
import "../../core/kv3"
import "../source"
import "../solid"
import "../material"

Issue :: struct {
	id: i64,
	label,field,message: string,
	has_id,has_label,warning: bool,
}
Cutter :: struct {
	id: i64,
	kind,label: string,
	targets: []string,
	hits: []i64,
	has_label: bool,
}
Count :: struct { kind: string, count: int }
Report :: struct {
	issues: []Issue,
	cutters: []Cutter,
	counts: []Count,
	extent: solid.Bounds,
	bounded: bool,
}
State :: struct {
	files: Files,
	materials,paths: map[string]bool,
	issues: [dynamic]Issue,
	brushes: []kv3.Document,
	ids: map[i64]int,
	item: Issue,
	at: int,
	kind: string,
}
@(private)
integer :: proc(d: kv3.Document, key: string, at:=0) -> (i64,bool) {
	i := kv3.get(d,at,key)
	if i < 0 || d[i].kind != .Int { return 0,false }
	return d[i].value.integer,true
}
@(private)
identity :: proc(b: kv3.Document) -> (it: Issue) {
	it.id,it.has_id = integer(b,"id")
	it.label,it.has_label = kv3.as_string(b,kv3.get(b,0,"label"))
	return
}
@(private)
issue :: proc(s: ^State, field,text: string, warning := false) {
	q := s.item
	q.field = fmt.aprintf("brushes[%d]",s.at) if field == "" else fmt.aprintf("brushes[%d].%s",s.at,field)
	q.message,q.warning = text,warning
	append(&s.issues,q)
}

@(private)
expand :: proc(r: ^Report,a,b: solid.Point) {
	if !r.bounded { r.extent,r.bounded = {a,b},true; return }
	for j in 0..<3 {
		r.extent[0][j] = min(r.extent[0][j],a[j])
		r.extent[1][j] = max(r.extent[1][j],b[j])
	}
}

@(private)
Box :: struct { doc: kv3.Document, bounds: solid.Bounds }
@(private)
cutter :: proc(s: ^State, cut: Box, boxes: []Box) -> Cutter {
	d := cut.doc
	info := identity(d)
	kind := kv3.text(d,0,"kind")
	targets: [dynamic]string
	for t in source.elements(d,"csg_targets") {
		if val,ok := kv3.as_string(t,0); ok { append(&targets,val) }
		else if t[0].kind == .Int { append(&targets,fmt.aprintf("%d",t[0].value.integer)) }
	}
	hits: [dynamic]i64
	for &other in boxes {
		if !solid.matches(d,other.doc) { continue }
		r,ok := solid.intersection(cut.bounds,other.bounds)
		if ok && r[0].x < r[1].x && r[0].y < r[1].y && r[0].z < r[1].z {
			append(&hits,source.integer(other.doc,"id",0))
		}
	}
	if len(hits) == 0 {
		info.warning,info.has_id,info.field = true,true,"csg"
		info.message = fmt.aprintf("subtractive %s cutter #%d overlaps 0 matching solids",kind,info.id)
		append(&s.issues,info)
	}
	return {info.id,kind,info.label,targets[:],hits[:],info.has_label}
}

@(private)
wires :: proc(s: ^State, d: kv3.Document) {
	seen := make(map[string]bool)
	a:=kv3.get(d,0,"wires")
	if a<0 || d[a].kind!=.Array { return }
	i:=0
	for at:=a+1; at<d[a].next; at=d[at].next {
		defer i+=1
		id := kv3.text(d,at,"id")
		q := Issue{label=id,has_label=id!=""}
		if id != "" && seen[id] {
			q.field,q.message = fmt.aprintf("wires[%d].id",i),fmt.aprintf("duplicate wire id '%s'",id)
			append(&s.issues,q)
		}
		seen[id] = true
		for field,k in ([2]string{"from_brush","to_brush"}) {
			q.id,q.has_id = integer(d,field,at)
			if !q.has_id { continue }
			if idx,ok := s.ids[q.id]; !ok {
				q.message = fmt.aprintf("wire '%s' references missing %s brush #%d",id,"controller" if k == 0 else "target",q.id)
			} else if k == 1 {
				b := s.brushes[idx]
				act := kv3.get(b,0,"actuator")
				if kv3.text(b,0,"kind") == "device" || (act >= 0 && b[act].kind == .Object) { continue }
				q.message = fmt.aprintf("wire '%s' targets brush #%d which has no 'actuator' block and is not a device",id,q.id)
			} else { continue }
			q.field = fmt.aprintf("wires[%d].%s",i,field)
			append(&s.issues,q)
		}
	}
}

check :: proc(d: kv3.Document, known: []string, files: Files, defs: []Definition = nil) -> (r: Report) {
	s := State{files=files,brushes=source.elements(d,"brushes")}
	parameters(&s,defs)
	for name in known { s.materials[name] = true }
	for name in ([?]string{"dev_red","dev_purple","dev_green","dev_orange","dev_dark","dev_light","dev_teal",
	                       "brick","asphalt","concrete","wall","steel","trim","clip","playerclip","bagclip","trigger"}) {
		s.materials[name] = true
	}
	for b in s.brushes {
		if kv3.text(b,0,"kind") != "path" { continue }
		key,ok := kv3.as_string(b,kv3.get(b,0,"path_id"))
		if !ok { key,ok = kv3.as_string(b,kv3.get(b,0,"label")) }
		if id,has := integer(b,"id"); !ok && has { key = fmt.aprintf("%d",id) }
		if key != "" { s.paths[key] = true }
	}
	counts := make(map[string]int)
	boxes,cuts: [dynamic]Box
	for b,i in s.brushes {
		s.item,s.at,s.kind = identity(b),i,kv3.text(b,0,"kind")
		counts[s.kind] += 1
		if s.item.has_id {
			if last,ok := s.ids[s.item.id]; ok {
				issue(&s,"id",fmt.aprintf("duplicate brush id %d (first seen at brushes[%d])",s.item.id,last))
			} else { s.ids[s.item.id] = i }
		}
		for field in ([5]string{"mat","shoulder_mat","dash_mat","trunk_mat","skirt_mat"}) {
			name := kv3.text(b,0,field)
			if name == "" { continue }
			path := material.normalize(name)
			if !s.materials[path] && !s.materials[material.key(path)] {
				issue(&s,field,fmt.aprintf("unresolved material '%s'",name),true)
			}
		}
		switch s.kind {
		case "terrain","scatter": landscape(&s,b,&r)
		case "ribbon","path": guide(&s,b)
		case "print": poster(&s,b)
		}
		if !source.solid_kind(s.kind) { continue }
		a,a_ok := source.vector(b,"min")
		z,z_ok := source.vector(b,"max")
		if !a_ok || !z_ok {
			issue(&s,"",fmt.aprintf("solid kind '%s' requires both min and max vec3 bounds",s.kind))
		} else if a.x >= z.x || a.y >= z.y || a.z >= z.z {
			issue(&s,"min/max",fmt.aprintf("reversed or degenerate bounds min=%v max=%v",a,z))
		} else {
			expand(&r,a,z)
			row := Box{b,{a,z}}
			if kv3.text(b,0,"csg") == "sub" { append(&cuts,row) } else { append(&boxes,row) }
		}
	}
	r.cutters = make([]Cutter,len(cuts))
	for &cut,i in cuts { r.cutters[i] = cutter(&s,cut,boxes[:]) }
	wires(&s,d)
	r.issues = s.issues[:]
	list: [dynamic]Count
	for name,n in counts { append(&list,Count{name,n}) }
	r.counts = list[:]
	return
}
