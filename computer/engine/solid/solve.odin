// A solve is a pure transition from one committed arrangement to the next.
// Indices refer to the current document except for Result.previous. Reuse
// depends on exact sources and the ordered set of intersecting cutters.
package solid

import "core:fmt"
import "core:slice"
import "core:strings"
import "../../core/kv3"
import "../csg"
import "../source"

Kind :: enum u32 { None, Cut, Fixed, Dynamic }
Bounds :: [2]Point
Tag :: [2]i64
Shape :: struct {
	tag: Tag,
	bounds: Bounds,
	cells, prefix: []f64,
	cuts: []int,
	count: int,
	kind: Kind,
	owner: u32,
}
Prior :: struct {
	doc: kv3.Document,
	value: Shape,
}
Input :: struct {
	doc: kv3.Document,
	glyph: []f64,
}
Result :: struct {
	shape: Shape,
	previous: int,
	base: []f64,
	bindings: []int,
	smooth: f64,
	same, dirty, repaint: bool,
}
Plan :: struct {
	items: []Result,
	active: []int,
	changed: []Bounds,
	direct: int,
	err: string,
}

@(private)
ordinal :: proc(d: kv3.Document, seen: ^map[i64]i64) -> Tag {
	id := source.integer(d,"id",0)
	seen[id] += 1
	return {id,seen[id]}
}

matches :: proc(cut,d: kv3.Document) -> bool {
	if kv3.text(cut,0,"csg_scope") != kv3.text(d,0,"csg_scope") { return false }
	a := kv3.get(cut,0,"csg_targets")
	if a < 0 || cut[a].kind != .Array { return true }
	id := source.integer(d,"id",0)
	group := kv3.text(d,0,"group")
	buf: [24]byte
	number := fmt.bprintf(buf[:],"%d",id)
	restricted := false
	for i := a+1; i < cut[a].next; i = cut[i].next {
		if name,ok := kv3.as_string(cut,i); ok {
			restricted = true
			if name == number || (group != "" && group == name) { return true }
		} else if cut[i].kind == .Int {
			restricted = true
			if cut[i].value.integer == id { return true }
		}
	}
	return !restricted
}

cell_bounds :: proc(c: []f64) -> Bounds {
	return {{c[1],c[2],c[3]},{c[4],c[5],c[6]}}
}

bounds :: proc(stream: []f64) -> Bounds {
	b := cell_bounds(stream)
	for cells := stream; len(cells) > 0; {
		r := cell_bounds(csg.next(&cells))
		for k in 0..<3 { b[0][k],b[1][k] = min(b[0][k],r[0][k]),max(b[1][k],r[1][k]) }
	}
	return b
}

intersection :: proc(a,b: Bounds) -> (v: Bounds, ok: bool) {
	for k in 0..<3 {
		v[0][k],v[1][k] = max(a[0][k],b[0][k]),min(a[1][k],b[1][k])
		if v[0][k] > v[1][k] { return {},false }
	}
	return v,true
}

@(private)
touches :: proc(cut: []f64, extent: Bounds) -> bool {
	for cells := cut; len(cells) > 0; {
		if _,ok := intersection(cell_bounds(csg.next(&cells)),extent); ok { return true }
	}
	return false
}

@(private)
depend :: proc(d: kv3.Document, area: Bounds, cuts: []int, src: []Input, items: []Result) -> []int {
	ids: [dynamic]int
	for i in cuts {
		if touches(items[i].shape.cells,area) && matches(src[i].doc,d) { append(&ids,i) }
	}
	return ids[:]
}

@(private)
cut_stream :: proc(base: []f64, ids: []int, items: []Result) -> []f64 {
	words: [dynamic]f64
	for i in ids {
		for cells := items[i].shape.cells; len(cells) > 0; {
			part := csg.next(&cells)
			for rest := base; len(rest) > 0; {
				if csg.overlap(csg.next(&rest),part) { append(&words,..part); break }
			}
		}
	}
	return words[:]
}

@(private)
invalidate :: proc(changed: ^[dynamic]Bounds, extent: Bounds, cuts: []f64) {
	for cells := cuts; len(cells) > 0; {
		if b,ok := intersection(extent,cell_bounds(csg.next(&cells))); ok { append(changed,b) }
	}
}

@(private)
shape :: proc(src: Input) -> []f64 {
	if kv3.text(src.doc,0,"kind") == "text" { return src.glyph }
	return brush(src.doc)
}

// Keep only the checkpoint immediately before the last cutter. Editing
// any earlier dependency invalidates it, including a newly inserted cutter.
@(private)
solve_one :: proc(p: ^Plan, src: []Input, old: []Prior, i: int, cuts: []int,
				  changed: ^[dynamic]Bounds, preview: bool) -> string {
	out := &p.items[i]
	next := &out.shape
	d := src[i].doc
	previous: Shape
	if out.previous >= 0 { previous = old[out.previous].value }
	equal := out.previous >= 0 && previous.kind == next.kind && source.same(d,old[out.previous].doc)
    finish := !equal && out.previous>=0 && previous.kind==.Fixed && next.kind==.Fixed && source.finish_only(d,old[out.previous].doc)
	base: []f64
	if equal || finish {
		next.bounds = previous.bounds
	} else {
		base = shape(src[i])
		if len(base) == 0 { next.kind = .None; return "" }
		next.bounds = bounds(base)
	}
	ids := depend(d,next.bounds,cuts,src,p.items)
	next.cuts = ids
	shared := 0
	if equal || finish {
		for shared < min(len(ids),len(previous.cuts)) {
			c := &p.items[ids[shared]]
			if !c.same || c.previous != previous.cuts[shared] { break }
			shared += 1
		}
		if shared == len(ids) && shared == len(previous.cuts) && next.kind == .Fixed {
			next.cells,next.prefix,next.count = previous.cells,previous.prefix,previous.count
			out.same,out.repaint = equal,finish
			return ""
		}
		base = shape(src[i])
	}
	if next.kind == .Fixed {
		if equal {
			for j in previous.cuts[shared:] { invalidate(changed,next.bounds,old[j].value.cells) }
			for j in ids[shared:] { invalidate(changed,next.bounds,p.items[j].shape.cells) }
		} else {
			append(changed,next.bounds)
		}
	}
	cells := base
	remaining := ids
	if preview && next.kind == .Fixed && len(ids) > 1 {
		head := ids[:len(ids)-1]
		if equal && len(ids) == len(previous.cuts) && shared == len(head) {
			next.prefix = previous.prefix
		} else {
			stream,err := subtract(base,cut_stream(base,head,p.items))
			if err != "" { return err }
			next.prefix = stream
		}
		cells,remaining = next.prefix,ids[len(head):]
	}
	result,err := subtract(cells,cut_stream(base,remaining,p.items))
	if err != "" { return err }
	next.cells = result
	for rest := result; len(rest) > 0; { csg.next(&rest); next.count += 1 }
	if len(out.bindings) > 0 && len(result) > 0 {
		out.base,out.smooth = base,smooth_limit(d)
	}
	return ""
}

@(private)
classify :: proc(out: ^Result, d: kv3.Document, src: []Input, active: []int) {
	kind := kv3.text(d,0,"kind")
	closed := source.solid_kind(kind)
	if !closed && kind != "convex" && kind != "surf_curve" && kind != "csg_mesh" { return }
	body := &out.shape
	body.owner = u32(source.flag(d,"solid",true))
	stationary := (closed || kind == "convex") && kv3.get(d,0,"actuator") < 0
	if stationary {
		body.kind = .Fixed
		for i in active {
			// Explicit convex hulls have no movable primitive binding.
			// solve_one still subtracts touching cutters on every revision.
			if closed && matches(src[i].doc,d) { body.kind = .Dynamic; break }
		}
	} else { body.kind = .Dynamic }
	if !closed || body.owner == 0 || body.kind == .Fixed || !stationary ||
	   source.identifier(d,0,"id") == 0 || kv3.get(d,0,"faces") >= 0 ||
	   strings.has_prefix(kv3.text(d,0,"csg_scope"),"generator-") { return }
	if a := kv3.get(d,0,"vpaint"); a >= 0 && d[a].kind == .Array && d[a].count > 0 { return }
	slots: [dynamic]int
	for i,j in active { if matches(src[i].doc,d) { append(&slots,j) } }
	out.bindings = slots[:]
}

@(private)
Cutter :: struct { id: i64, at: int }
@(private)
earlier :: proc(a,b: Cutter) -> bool {
	return a.id < b.id || (a.id == b.id && a.at < b.at)
}

// Recut meshes carry one set of light samples. Keep an entire matching
// scope baked if any of its solids can receive a switched light. A moving
// cutter cannot cross scopes, even when it leaves its original bounds.
@(private)
baked_scopes :: proc(src: []Input, area: Bounds) -> map[string]bool {
	blocked := make(map[string]bool)
	for item in src {
		d := item.doc
		scope := kv3.text(d,0,"csg_scope")
		if blocked[scope] || kv3.text(d,0,"csg") == "sub" ||
		   !source.solid_kind(kv3.text(d,0,"kind")) { continue }
		if touches(shape(item),area) { blocked[scope] = true }
	}
	return blocked
}

// A tag also supplies the ordinal needed by the native editor. Keep names
// borrowed only for this solve so cached geometry never holds stale strings.
@(private)
Child_Key :: struct {
	owner: i64,
	name: string,
}

@(private)
local_name :: proc(d: kv3.Document) -> string {
	if !strings.has_prefix(kv3.text(d,0,"csg_scope"),"generator-") { return "" }
	return kv3.text(d,0,"name")
}

solve :: proc(src: []Input, old: []Prior, move: int, live, preview: bool, fault: ^int = nil, exclude: ^Bounds = nil) -> (p: Plan) {
	p.direct = -1
	p.items = make([]Result,len(src))
	if !live && move >= 0 && move < len(src) && len(src) == len(old) && old[move].value.kind == .Fixed &&
	   kv3.text(src[move].doc,0,"csg") != "sub" && local_name(src[move].doc) == "" { p.direct = move }
	candidates := make(map[Tag]int)
	named: map[Child_Key]int
	defer delete(named)
	seen := make(map[i64]i64)
	claimed := make([]bool,len(old))
	if p.direct < 0 {
		for &entry,i in old {
			if name := local_name(entry.doc); name != "" {
				named[{entry.value.tag.x,name}] = i
			} else { candidates[entry.value.tag] = i }
		}
	}
	cutters: [dynamic]Cutter
	for &item,i in src {
		d := item.doc
		r := &p.items[i]
		r.previous = -1
		if p.direct >= 0 {
			r.previous = i
			r.shape = old[i].value
			if i != p.direct {
				r.same = true
				if r.shape.kind == .Cut { append(&cutters,Cutter{r.shape.tag.x,i}) }
				continue
			}
			r.shape = {tag=old[i].value.tag}
		} else {
			r.shape.tag = ordinal(d,&seen)
			if name := local_name(d); name != "" {
				key := Child_Key{r.shape.tag.x,name}
				if j,ok := named[key]; ok {
					if j < 0 {
						p.err = fmt.aprintf("generator %d repeats child %s",key.owner,name)
						if fault != nil { fault^ = i }
						return
					}
					r.previous = j
				}
				named[key] = -1
			} else if j,ok := candidates[r.shape.tag]; ok { r.previous = j }
		}
		if len(item.glyph) > 0 && !csg.valid(item.glyph) { p.err = "invalid text cells"; return }
		if kv3.text(d,0,"csg") != "sub" { continue }
		r.shape.kind = .Cut
		if j := r.previous; j >= 0 && old[j].value.kind == .Cut && source.same(d,old[j].doc) {
			r.shape.cells,r.same = old[j].value.cells,true
		} else { r.shape.cells = shape(item) }
		append(&cutters,Cutter{r.shape.tag.x,i})
	}
	slice.sort_by(cutters[:],earlier)
	blocked: map[string]bool
	if live && exclude != nil && len(cutters) != 0 { blocked = baked_scopes(src,exclude^) }
	defer delete(blocked)
	cuts,active: [dynamic]int
	for c in cutters {
		append(&cuts,c.at)
		scope := kv3.text(src[c.at].doc,0,"csg_scope")
		if live && len(p.items[c.at].shape.cells) > 0 &&
		   !blocked[scope] && !strings.has_prefix(scope,"generator-") { append(&active,c.at) }
	}
	p.active = active[:]
	changed: [dynamic]Bounds
	for &item,i in src {
		r := &p.items[i]
		if r.shape.kind == .Cut { continue }
		if p.direct >= 0 && i != p.direct {
			claimed[i] = true
			continue
		}
		classify(r,item.doc,src,p.active)
		if r.shape.kind == .None { continue }
		p.err = solve_one(&p,src,old,i,cuts[:],&changed,preview)
		if p.err != "" { if fault != nil { fault^ = i }; return }
		j := r.previous
		if j >= 0 && r.shape.kind == .Fixed && old[j].value.kind == .Fixed &&
		   (r.same || r.repaint || source.same(item.doc,old[j].doc)) { claimed[j] = true }
	}
	for &entry,i in old {
		if !claimed[i] && entry.value.kind == .Fixed { append(&changed,entry.value.bounds) }
	}
	p.changed = changed[:]
	return
}
