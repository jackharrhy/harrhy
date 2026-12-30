// Read authored brushes before generator expansion. Both the baker and
// the editor check move links. Preview also needs stable, addressable IDs.
package source

import "core:fmt"
import "../../core/kv3"

Fault :: enum {
	None, Invalid_ID, Duplicate_ID, Missing_Kind, Inverted,
	Invalid_Parent, Missing_Parent, Invalid_Pose,
}

Issue :: struct {
	fault:   Fault,
	ordinal: int,
	id:      i64,
}

message :: proc(issue: Issue, buf: []byte) -> string {
	switch issue.fault {
	case .None: return ""
	case .Invalid_ID: return "each brush needs a positive integer id"
	case .Duplicate_ID: return fmt.bprintf(buf, "duplicate brush id %d", issue.id)
	case .Missing_Kind: return fmt.bprintf(buf, "brush %d has no kind", issue.id)
	case .Inverted: return fmt.bprintf(buf, "brush %d has inverted bounds", issue.id)
	case .Invalid_Parent: return "expected a generator ID"
	case .Missing_Parent:
		return fmt.bprintf(buf, "missing generator %d with a position. Set move_with to 0 to detach.", issue.id)
	case .Invalid_Pose: return "link a point or box with vec3 position or bounds"
	}
	unreachable()
}

number :: proc(d: kv3.Document, key: string, fallback: f64, at := 0) -> f64 {
	value, ok := kv3.as_number(d, kv3.get(d, at, key))
	return value if ok else fallback
}

flag :: proc(d: kv3.Document, key: string, fallback: bool, at := 0) -> bool {
	i := kv3.get(d, at, key)
	return d[i].value.integer != 0 if i >= 0 && d[i].kind == .Bool else fallback
}

point :: proc(doc: kv3.Document, i: int) -> (v: [3]f64, ok: bool) {
	if i < 0 { return {}, false }
	if doc[i].kind == .Vec3 {
		copy(v[:], doc[i].value.vector[:3])
		return v, true
	}
	if doc[i].kind != .Array || doc[i].count < 3 { return {}, false }
	j := i+1
	for &x in v {
		#partial switch doc[j].kind {
		case .Int:   x = f64(doc[j].value.integer)
		case .Float: x = doc[j].value.vector[0]
		case:        return {}, false
		}
		j = doc[j].next
	}
	return v, true
}

inverted :: proc(doc: kv3.Document, i: int) -> bool {
	lo, has_lo := point(doc, kv3.get(doc, i, "min"))
	hi, has_hi := point(doc, kv3.get(doc, i, "max"))
	if !has_lo || !has_hi { return false }
	for k in 0..<3 {
		if lo[k] > hi[k] { return true }
	}
	return false
}

is_vector :: proc(doc: kv3.Document, i: int) -> bool {
	return i >= 0 && doc[i].kind == .Vec3
}

// Forward references are legal. Attached brushes cannot themselves be
// anchors. This keeps the graph one level deep without a traversal.
check :: proc(doc: kv3.Document, preview: bool) -> Issue {
	a := kv3.get(doc, 0, "brushes")
	if a < 0 || doc[a].kind != .Array { return {} }
	anchors, seen: map[i64]bool
	defer delete(anchors)
	defer delete(seen)
	if preview { reserve(&seen, doc[a].count) }
	linked := false
	i := a+1
	for ordinal in 0..<doc[a].count {
		id := kv3.get(doc, i, "id")
		kind, _ := kv3.as_string(doc, kv3.get(doc, i, "kind"))
		has_id := id >= 0 && doc[id].kind == .Int
		if preview {
			if !has_id { return {.Invalid_ID, ordinal, 0} }
			n := doc[id].value.integer
			if n <= 0 || n > i64(max(u32)) { return {.Invalid_ID, ordinal, n} }
			if seen[n] { return {.Duplicate_ID, ordinal, n} }
			seen[n] = true
			if kind == "" { return {.Missing_Kind, ordinal, n} }
			if inverted(doc, i) { return {.Inverted, ordinal, n} }
		}
		if has_id && kind == "gen" && is_vector(doc, kv3.get(doc, i, "pos")) &&
		   kv3.get(doc, i, "min") < 0 && kv3.get(doc, i, "max") < 0 {
			anchors[doc[id].value.integer] = true
		}
		linked = linked || kv3.get(doc, i, "move_with") >= 0
		i = doc[i].next
	}
	if !linked { return {} }
	i = a+1
	for ordinal in 0..<doc[a].count {
		defer i = doc[i].next
		parent := kv3.get(doc, i, "move_with")
		if parent < 0 { continue }
		if doc[parent].kind != .Int { return {.Invalid_Parent, ordinal, 0} }
		id := doc[parent].value.integer
		if id == 0 { continue }
		if !anchors[id] { return {.Missing_Parent, ordinal, id} }
		pos := kv3.get(doc, i, "pos")
		lo, hi := kv3.get(doc, i, "min"), kv3.get(doc, i, "max")
		kind, _ := kv3.as_string(doc, kv3.get(doc, i, "kind"))
		pose := (is_vector(doc, pos) && lo < 0 && hi < 0) ||
		        (pos < 0 && is_vector(doc, lo) && is_vector(doc, hi))
		if kv3.get(doc,i,"socket")>=0 {
			pose = kv3.text(doc,i,"socket")!="" && pos<0 && lo<0 && hi<0
		}
		if !pose || kind == "gen" || kind == "terrain" ||
		   kv3.get(doc, i, "pts") >= 0 || kv3.get(doc, i, "verts") >= 0 {
			return {.Invalid_Pose, ordinal, id}
		}
	}
	return {}
}

identifier :: proc(d: kv3.Document, i: int, key: string) -> u32 {
	j := kv3.get(d,i,key)
	if j < 0 || d[j].kind != .Int { return 0 }
	v := d[j].value.integer
	return u32(v) if v > 0 && v <= i64(max(u32)) else 0
}

vector :: proc(d: kv3.Document, key: string, i := 0) -> ([3]f64,bool) {
	return point(d,kv3.get(d,i,key))
}

bounds :: proc(d: kv3.Document) -> ([3]f64,[3]f64,bool) {
	lo,a := vector(d,"min")
	hi,b := vector(d,"max")
	return lo,hi,a && b && lo.x < hi.x && lo.y < hi.y && lo.z < hi.z
}

position :: proc(d: kv3.Document) -> ([3]f64,bool) {
	if p,ok := vector(d,"pos"); ok { return p,true }
	lo,hi,ok := bounds(d)
	return lo+(hi-lo)*0.5,ok
}


integer :: proc(d: kv3.Document, key: string, fallback: i64, at := 0) -> i64 {
	i := kv3.get(d,at,key)
	return d[i].value.integer if i >= 0 && d[i].kind == .Int else fallback
}
