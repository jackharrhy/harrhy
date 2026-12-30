// Destructive edits operate on closed solids. A kernel owns transient
// handles for one request and provides robust mesh booleans and font data.
// Only the replacement KV3 leaves this transaction.
package solid

import "core:fmt"
import "core:math"
import la "core:math/linalg"
import "core:slice"
import "core:strings"
import "../../core/kv3"
import "../csg"
import "../source"

Triangles :: struct {
	vertices: [][3]f32,
	indices: []u32,
}
Object :: struct {
	handle: int,
	extent: Bounds,
	volume: f64,
	empty: bool,
}
Query :: struct {
	op: enum u32 { Join, Glyph, Difference, Union, Split, Read },
	a,b: int,
	mesh: []Triangles,
	text: string,
	center,size,angles: Point,
	plane: Plane,
}
Answer :: struct {
	first,second: Object,
	mesh: Triangles,
	err: string,
}
Kernel :: struct {
	user: rawptr,
	call: proc(user: rawptr, query: ^Query) -> Answer,
}

@(private)
ask :: proc(k: Kernel, q: Query) -> Answer {
	v := q
	return k.call(k.user,&v)
}

@(private)
closed :: proc(kind: string) -> bool {
	return source.solid_kind(kind) || kind == "convex" || kind == "csg_mesh"
}

// Retain duplicate boundary vertices until welding in the mesh kernel.
// A csg_mesh is a single closed surface, even with disconnected pieces.
triangulate :: proc(stream: []f64, together: bool) -> []Triangles {
	parts: [dynamic]Triangles
	points: [dynamic][3]f32
	indices: [dynamic]u32
	for rest := stream; len(rest) > 0; {
		for sides := csg.next(&rest)[7:]; len(sides) > 0; {
			f := csg.next(&sides)
			p := slice.reinterpret([]Point,f[5:])
			if len(p) < 3 { continue }
			base := u32(len(points))
			for v in p { append(&points,cast([3]f32)v) }
			n := Point{f[1],f[2],f[3]}
			for i in 2..<len(p) {
				c := la.cross(p[i-1]-p[0],p[i]-p[0])
				if la.dot(c,c) <= 1e-18 { continue }
				j := base+u32(i)
				if la.dot(c,n) < 0 { append(&indices,base,j,j-1) }
				else { append(&indices,base,j-1,j) }
			}
		}
		if !together || len(rest) == 0 {
			append(&parts,Triangles{points[:],indices[:]})
			points,indices = nil,nil
		}
	}
	return parts[:]
}

// Both the document reader and the destructive editor submit the same
// font request. Only the project font is available to map content.
glyph_request :: proc(d: kv3.Document) -> (Query, string) {
	q: Query
	a,b,ok := source.bounds(d)
	if !ok { return {},"text needs positive bounds" }
	switch name := kv3.text(d,0,"font"); name {
	case "","asar","asar.ttf","data/fonts/asar.ttf":
	case: return {},fmt.aprintf("unavailable text font %q",name)
	}
	q.op,q.text = .Glyph,kv3.text(d,0,"text")
	q.center,q.size = a+(b-a)*0.5,b-a
	q.angles,_ = source.vector(d,"rot")
	return q, ""
}

@(private)
load_object :: proc(k: Kernel,d: kv3.Document) -> (Object,string) {
	kind := kv3.text(d,0,"kind")
	if !closed(kind) { return {},fmt.aprintf("%s is not a closed brush",kind) }
	q: Query
	if kind == "text" {
		err: string
		q, err = glyph_request(d)
		if err != "" { return {}, err }
	} else {
		q.op,q.mesh = .Join,triangulate(brush(d),kind == "csg_mesh")
		if len(q.mesh) == 0 { return {},"missing solid" }
	}
	r := ask(k,q)
	return r.first,r.err
}

@(private)
write_object :: proc(k: Kernel, d: kv3.Document, id: u32, obj: Object) -> (string,string) {
	if obj.empty { return "","" }
	r := ask(k,{op=.Read,a=obj.handle})
	if r.err != "" { return "",r.err }
	b: kv3.Builder
	root := kv3.begin(&b,"",.Object)
	kv3.put(&b,"id",.Int,{integer=i64(id)})
	kv3.put_text(&b,"kind","csg_mesh")
	for i := 1; i < len(d); i = d[i].next {
		switch name := d[i].key; name {
		case "id","kind","min","max","pos","rot","verts","indices","csg","csg_targets","faces": continue
		case: kv3.put_tree(&b,name,d,i)
		}
	}
	v := kv3.begin(&b,"verts",.Array)
	for p in r.mesh.vertices { kv3.put_point(&b,"",Point(p)) }
	kv3.finish(&b,v)
	t := kv3.begin(&b,"indices",.Array)
	for i in r.mesh.indices { kv3.put(&b,"",.Int,{integer=i64(i)}) }
	kv3.finish(&b,t)
	kv3.finish(&b,root)
	return kv3.format(b.nodes[:]),""
}

Command :: enum u32 { Subtract=1, Union, Split, Front, Back, Convert }
Edit :: struct { id: u32, replacement: string }

edit :: proc(k: Kernel, all: []kv3.Document, op: Command, id: u32, line: [4]f32) -> ([]Edit,string) {
	d: kv3.Document
	last: u32
	for b in all {
		key := source.identifier(b,0,"id")
		if key == id && key != 0 && len(d) == 0 { d = b }
		last = max(last,key)
	}
	if len(d) == 0 { return nil,"missing selection" }
	selected,err := load_object(k,d)
	if err != "" { return nil,err }
	changes := make(map[u32]string)
	switch op {
	case .Subtract,.Union:
		extent := selected.extent
		cutter := kv3.text(d,0,"csg") == "sub"
		for other in all {
			key := source.identifier(other,0,"id")
			if key == id || kv3.text(other,0,"csg") == "sub" || !closed(kv3.text(other,0,"kind")) ||
			   kv3.text(other,0,"csg_scope") != kv3.text(d,0,"csg_scope") || (cutter && !matches(d,other)) { continue }
			if a,b,ok := source.bounds(other); ok {
				rot,_ := source.vector(other,"rot")
				if _,hit := intersection(extent,{a,b}); rot == {} && !hit { continue }
			}
			target,problem := load_object(k,other)
			if problem != "" { return nil,problem }
			if _,hit := intersection(extent,target.extent); !hit { continue }
			if key == 0 { return nil,"no brush id" }
			if op == .Subtract {
				r := ask(k,{op=.Difference,a=target.handle,b=selected.handle})
				if r.err != "" { return nil,r.err }
				if abs(r.first.volume-target.volume) <= 1e-8 { continue }
				changes[key],err = write_object(k,other,key,r.first)
				if err != "" { return nil,err }
			} else {
				r := ask(k,{op=.Union,a=selected.handle,b=target.handle})
				if r.err != "" { return nil,r.err }
				selected,changes[key] = r.first,""
			}
		}
		if len(changes) == 0 { return nil,"no overlapping solids" }
		changes[id] = ""
		if op == .Union { changes[id],err = write_object(k,d,id,selected) }
	case .Split,.Front,.Back:
		p := cast([4]f64)line
		dx,dz := p.z-p.x,p.w-p.y
		length := math.sqrt(dx*dx+dz*dz)
		if math.is_nan(length) || math.is_inf(length) || length < 1e-5 { return nil,"pick two distinct points" }
		n := Point{-dz/length,0,dx/length}
		r := ask(k,{op=.Split,a=selected.handle,plane=plane(n,{p.x,0,p.y})})
		if r.err != "" { return nil,r.err }
		if r.first.empty || r.second.empty { return nil,"plane missed brush" }
		txt,msg := write_object(k,d,id,r.second if op == .Back else r.first)
		if msg != "" { return nil,msg }
		if op == .Split {
			if last == max(u32) { return nil,"no free id" }
			tail,problem := write_object(k,d,last+1,r.second)
			if problem != "" { return nil,problem }
			txt = strings.concatenate({txt,tail})
		}
		changes[id] = txt
	case .Convert: changes[id],err = write_object(k,d,id,selected)
	}
	if err != "" { return nil,err }
	out: [dynamic]Edit
	for b in all {
		key := source.identifier(b,0,"id")
		if text,ok := changes[key]; ok {
			append(&out,Edit{key,text})
			delete_key(&changes,key)
		}
	}
	return out[:],""
}

// FBO1 payload. The reply orders patches by original document position.
request :: proc(k: Kernel, bytes: []byte) -> ([]byte,string) {
	if len(bytes) < 24 { return nil,"truncated shape request" }
	h: [6]u32le
	copy(slice.reinterpret([]byte,h[:]),bytes[:24])
	if h[0] < 1 || h[0] > 6 { return nil,"unknown brush operation" }
	d,e := kv3.parse(string(bytes[24:]))
	if e.message != "" { return nil,e.message }
	line: [4]f32
	for &x,i in line { x = transmute(f32)u32(h[i+2]) }
	edits,err := edit(k,source.elements(d,"brushes"),Command(h[0]),u32(h[1]),line)
	if err != "" { return nil,err }
	out: [dynamic]byte
	for change in edits {
		if len(change.replacement) > int(max(u32)) { return nil,"object too large" }
		hdr := [2]u32le{u32le(change.id),u32le(len(change.replacement))}
		append(&out,..slice.reinterpret([]byte,hdr[:]))
		append(&out,..transmute([]byte)change.replacement)
	}
	return out[:],""
}
