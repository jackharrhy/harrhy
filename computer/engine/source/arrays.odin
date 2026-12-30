package source

import "../../core/kv3"

// Rebase child indices once. All string storage is borrowed from d.
elements :: proc(d: kv3.Document, key: string, at := 0) -> []kv3.Document {
	a := kv3.get(d,at,key)
	if a < 0 || d[a].kind != .Array { return nil }
	result := make([]kv3.Document,d[a].count)
	storage := make([]kv3.Node,d[a].next-a-1)
	copy(storage,d[a+1:d[a].next])
	i := 0
	for &item in result {
		end := storage[i].next-a-1
		item = storage[i:end]
		for &node in item { node.next -= i+a+1 }
		i = end
	}
	return result
}
