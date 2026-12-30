package source

import "../../core/kv3"
import "core:slice"
import "core:strings"

// A published revision outlives its reader, including strings borrowed
// from the input file and asset type names inside KV3 unions.
snapshot :: proc(d: kv3.Document) -> kv3.Document {
	out := slice.clone(d)
	for &node in out {
		node.key = strings.clone(node.key)
		if node.kind == .String || node.kind == .Asset {
			for &part in node.value.text { part = strings.clone(part) }
		}
	}
	return out
}

same :: proc(a,b: kv3.Document) -> bool {
	if len(a) != len(b) { return false }
	if raw_data(a) == raw_data(b) { return true }
	for &x,i in a {
		y := &b[i]
		if x.kind != y.kind || x.count != y.count || x.next != y.next || x.key != y.key || !same_value(&x,y) { return false }
	}
	return true
}

@(private)
same_value :: proc(x,y: ^kv3.Node) -> bool {
	switch x.kind {
	case .Int,.Bool: return x.value.integer == y.value.integer
	case .String,.Asset: return x.value.text == y.value.text
	case .Float,.Vec2,.Vec3,.Color:
		return transmute([4]u64)x.value.vector == transmute([4]u64)y.value.vector
	case .Object,.Array,.Null: return true
	}
	return false
}

// The editor and the generator VM expose the same primitive vocabulary.
PRIMITIVES :: [?]string{"box", "ramp", "stairs", "cylinder", "prism", "cone", "sphere", "arch", "text"}

solid_kind :: proc(kind: string) -> bool {
	#unroll for name in PRIMITIVES {
		if kind == name { return true }
	}
	return false
}

// Only the top-level vector fields may change without invalidating the
// index. Preserve the sign of zero in every other numeric field.
movable :: proc(old,next: kv3.Document) -> bool {
	if len(old) == 0 || len(old) != len(next) || old[0].kind != .Object ||
	   !solid_kind(kv3.text(old,0,"kind")) || kv3.get(old,0,"actuator") >= 0 { return false }
	top := 1
	for &x,i in old {
		y := &next[i]
		if x.kind != y.kind || x.count != y.count || x.next != y.next || x.key != y.key { return false }
		if i == top {
			top = x.next
			if x.kind == .Vec3 { continue }
		}
		if !same_value(&x,y) { return false }
	}
	return !inverted(next,0)
}

inert :: proc(d: kv3.Document) -> bool {
	return kv3.text(d,0,"kind") == "box" && kv3.text(d,0,"csg") != "sub" &&
	       kv3.get(d,0,"actuator") < 0 && kv3.get(d,0,"avoid_paths") < 0 && kv3.get(d,0,"flatten_paths") < 0
}

// Compare expanded brushes, never generator parameters. A script is free to
// change geometry when a finish changes. Only the root material can differ.
finish_only :: proc(a,b: kv3.Document) -> bool {
    if len(a)!=len(b) || kv3.get(a,0,"faces")>=0 { return false }
    mat:=kv3.get(a,0,"mat")
    if mat<0 || a[mat].kind!=.String { return false }
    for &x,i in a {
        y:=&b[i]
        if x.kind!=y.kind || x.count!=y.count || x.next!=y.next || x.key!=y.key { return false }
        if i!=mat && !same_value(&x,y) { return false }
    }
    return true
}
