package kv3

// A document built from existing fields borrows their text. Moving a
// subtree rebases its child links and drops all source byte ranges.
Builder :: struct {
	nodes: [dynamic]Node,
}

begin :: proc(b: ^Builder, key: string, kind: Kind) -> int {
	i := len(b.nodes)
	append(&b.nodes, Node{key = key, kind = kind})
	return i
}

finish :: proc(b: ^Builder, i: int) {
	b.nodes[i].next = len(b.nodes)
	for j := i+1; j < len(b.nodes); j = b.nodes[j].next {
		b.nodes[i].count += 1
	}
}

put :: proc(b: ^Builder, key: string, kind: Kind, value: Value) {
	append(&b.nodes, Node{key = key, kind = kind, value = value, next = len(b.nodes)+1})
}

put_text :: proc(b: ^Builder, key, s: string) {
	put(b, key, .String, Value{text = {s, ""}})
}

put_point :: proc(b: ^Builder, key: string, p: [3]f64) {
	put(b, key, .Vec3, Value{vector = {p.x, p.y, p.z, 0}})
}

put_tree :: proc(b: ^Builder, key: string, d: Document, i: int) {
	at := len(b.nodes)
	for n in d[i:d[i].next] {
		x := n
		x.span = {}
		x.next = at+(n.next-i)
		append(&b.nodes, x)
	}
	b.nodes[at].key = key
}
