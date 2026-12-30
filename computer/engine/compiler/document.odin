// Parse once in the compiler. A generator asks its sandbox for a sequence
// of child objects. All other brushes go straight from KV3 to the solver.
package compiler

import "base:runtime"
import "core:fmt"
import "core:slice"
import "core:strings"
import "../../core/kv3"
import "../source"
import "../world"

Document :: struct {
	text: string,
	spans: []kv3.Span,
	ordinals: []int,
	environment,wires: kv3.Document,
}

Expand :: proc(user: rawptr, parent, definition: kv3.Document) -> ([]kv3.Document,string)
Generator :: struct { handle: rawptr, expand: Expand }

Need :: struct {
	kind: enum u32 { Height, Poster, Device, Glyph, Child_Glyph, Model },
	at, child: int,
	doc: kv3.Document,
}

Plan :: struct {
	document: Document,
	brushes: []kv3.Document,
	change: Change,
	needs: []Need,
	measure: string,
}

@(private)
subtree :: proc(d: kv3.Document,at: int,key: string) -> kv3.Document {
	i := kv3.get(d,at,key)
	if i < 0 { return nil }
	b: kv3.Builder
	kv3.put_tree(&b,"",d,i)
	return b.nodes[:]
}

generated :: proc(b: kv3.Document) -> bool {
	kind := kv3.text(b,0,"kind")
	return kind == "gen" || (kind == "ent" || kind == "scatter") && kv3.text(b,0,"generator") != ""
}

@(private)
expand :: proc(plan: ^Plan,d: kv3.Document,g: Generator) -> string {
	p := &plan.document
	p.wires,p.environment = subtree(d,0,"wires"),subtree(d,0,"world")
	scripts := kv3.get(d,0,"generators")
	p.ordinals = make([]int,len(p.spans))
	brushes: [dynamic]kv3.Document
	reserve(&brushes,len(p.spans))
	sockets: map[Socket_Key]kv3.Document
	for b,i in source.elements(d,"brushes") {
		if !generated(b) {
			p.ordinals[i] = -1 if kv3.get(b,0,"socket")>=0 else len(brushes)
			append(&brushes,b)
			continue
		}
		if g.expand == nil { return "map requires a generator" }
		p.ordinals[i] = -1
		def := subtree(d,scripts,kv3.text(b,0,"generator"))
		children,err := g.expand(g.handle,b,def)
		if err != "" { return err }
		for child in children {
			if kv3.text(child,0,"kind")!="socket" { append(&brushes,child); continue }
			key := Socket_Key{source.integer(b,"id",0),kv3.text(child,0,"name")}
			if key in sockets { return fmt.aprintf("duplicate socket %d/%s",key.owner,key.name) }
			sockets[key]=child
		}
	}
	for &brush in brushes {
		if kv3.get(brush,0,"socket")<0 { continue }
		key := Socket_Key{source.integer(brush,"move_with",0),kv3.text(brush,0,"socket")}
		pose,ok := sockets[key]
		if !ok { return fmt.aprintf("missing or occupied socket %d/%s",key.owner,key.name) }
		resolved,issue := mounted(brush,pose)
		if issue!="" { return issue }
		brush=resolved
		delete_key(&sockets,key)
	}
	plan.brushes = brushes[:]
	return ""
}

@(private)
replace :: proc(plan: ^Plan,old: ^State) -> bool {
	w := &old.document
	edit,ok := source.locate(w.text,plan.document.text,w.spans)
	if !ok { return false }
	i := w.ordinals[edit.index]
	if i < 0 { return false }
	fragment := plan.document.text[edit.span.start:edit.span.end]
	d,err := kv3.parse(fragment,.Braced_Array_Object)
	if err.line != 0 || !source.movable(old.solids[i].value.doc,d) { return false }
	p := &plan.document
	p.spans,p.ordinals = slice.clone(w.spans),w.ordinals
	p.environment,p.wires = w.environment,w.wires
	source.commit(p.spans,edit)
	plan.brushes = make([]kv3.Document,len(old.solids))
	plan.brushes[i] = d
	plan.change = {.Move,i}
	plan.measure = fragment
	return true
}

@(private)
splice :: proc(plan: ^Plan,old: ^State) -> bool {
	w,p := &old.document,&plan.document
	n := len(old.solids)
	adding := len(p.spans) > len(w.spans)
	a,b := w,p
	if !adding { a,b = p,w }
	at := source.inserted(a.text,b.text,a.spans,b.spans)
	if at < 0 { return false }
	pos := n
	if adding && at == 0 { pos = 0 }
	else if at < len(w.ordinals) { pos = w.ordinals[at] }
	if pos < 0 { return false }
	delta := 1 if adding else -1
	if adding {
		s := p.spans[at]
		d,err := kv3.parse(p.text[s.start:s.end],.Braced_Array_Object)
		if err.line != 0 || !source.inert(d) { return false }
		plan.brushes = make([]kv3.Document,n+1)
		plan.brushes[pos] = d
		plan.change = {.Insert,pos}
	} else {
		if pos >= n || !source.inert(old.solids[pos].value.doc) { return false }
		plan.brushes = make([]kv3.Document,n-1)
		plan.change = {.Remove,pos}
	}
	p.environment,p.wires = w.environment,w.wires
	p.ordinals = make([]int,len(p.spans))
	copy(p.ordinals[:at],w.ordinals[:at])
	if adding { p.ordinals[at] = pos }
	for &id,i in p.ordinals {
		if i < at+int(adding) { continue }
		id = w.ordinals[i-delta]
		if id >= 0 { id += delta }
	}
	return true
}

@(private)
assets :: proc(plan: ^Plan) {
	list: [dynamic]Need
	for d,i in plan.brushes {
		if len(d) == 0 { continue }
		switch kv3.text(d,0,"kind") {
		case "text": append(&list,Need{.Glyph, i, 0, d})
		case "print":
			if !world.contains(d,"tags","surface0",true) { append(&list,Need{.Poster, i, 0, d}) }
		case "device": append(&list,Need{.Device, i, 0, d})
		case "terrain":
			if kv3.text(d,0,"heightmap") != "" { append(&list,Need{.Height, i, 0, d}) }
		case "model":
			if strings.has_suffix(kv3.text(d,0,"model"),".fbmd") { append(&list,Need{.Model, i, 0, d}) }
		case "ent","scatter":
			for child, j in source.elements(d, "brushes") {
				if kv3.text(child, 0, "kind") == "text" {
					append(&list, Need{.Child_Glyph, i, j, child})
				}
			}
		}
	}
	plan.needs = list[:]
}

read :: proc(text: string,preview: bool,previous: ^Page(State),generator := Generator{}) -> (plan: Plan,err: string) {
	plan.document.text = text
	plan.measure = text
	old: ^State
	if preview && previous != nil && previous.value.preview && previous.value.index.reusable && previous.value.document.text != "" {
		old = &previous.value
		if replace(&plan,old) { assets(&plan); return }
	}
	d,issue := kv3.parse(text)
	if issue.line != 0 { return {},fmt.aprintf("map line %d: %s",issue.line,issue.message) }
	if problem := source.check(d,preview); problem.fault != .None {
		buf: [192]byte
		return {},strings.clone(source.message(problem,buf[:]))
	}
	a := kv3.get(d,0,"brushes")
	if a < 0 || d[a].kind != .Array { return {},"missing brushes" }
	plan.document.spans = kv3.spans(d,"brushes")
	if old == nil || !splice(&plan,old) { err = expand(&plan,d,generator) }
	if err == "" { assets(&plan) }
	return
}

compile_plan :: proc(plan: ^Plan,input: ^Input,previous: ^Page(State),storage: runtime.Allocator) -> (out: Output,next: ^Page(State)) {
	if len(input.resources) != len(plan.brushes) { return {err="brush resource count mismatch"},nil }
	request := input^
	request.change = plan.change
	request.environment,request.wires = plan.document.environment,plan.document.wires
	request.resources = slice.clone(input.resources)
	for &r,i in request.resources { r.doc = plan.brushes[i] }
	out,next = compile(&request,previous,storage)
	if next != nil && input.preview && out.reusable {
		context.allocator = allocator(next)
		d := &plan.document
		next.value.document = {strings.clone(d.text),slice.clone(d.spans),slice.clone(d.ordinals),
		                       source.snapshot(d.environment),source.snapshot(d.wires)}
	}
	return
}
