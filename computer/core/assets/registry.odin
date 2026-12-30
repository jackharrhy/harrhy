package assets

import "core:strings"

Listing :: struct {
	category, size, flags: u32,
	id, title, summary, path: string,
	sha256: [32]byte,
}
Registry :: struct { host: string, chains: []string, entries: []Listing }

valid_host :: proc(host: string) -> bool {
	if len(host) < 4 || len(host) > 47 { return false }
	start := 0
	alpha := true
	for c, i in host {
		if c == '.' {
			if i == start || host[i-1] == '-' { return false }
			start, alpha = i+1, true
			continue
		}
		if c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' { continue }
		if c == '-' && i == start || c != '-' && (c < '0' || c > '9') { return false }
		alpha = false
	}
	return start > 0 && alpha && len(host)-start >= 2
}

valid_id :: proc(id: string) -> bool {
	if len(id) == 0 || len(id) >= 24 { return false }
	for c in id {
		if c != '-' && c != '_' && !(c >= 'a' && c <= 'z') && !(c >= '0' && c <= '9') { return false }
	}
	return true
}

valid_path :: proc(path: string) -> bool {
	if len(path) < 2 || len(path) >= 56 || path[0] != '/' { return false }
	for c, i in path {
		if c <= ' ' || c >= 127 || c == '\\' || c == '?' || c == '#' { return false }
		if (c == '.' || c == '/') && i != 0 && path[i-1] == byte(c) { return false }
	}
	return true
}

@(private)
Source :: struct { doc: int, depth, flags, count: u32, host: string }
@(private)
Selected :: struct { source: int, item: ^Listing }

// Breadth-first union. First occurrence of an id wins. Keep the queue bounded
// even for a manifest with an arbitrary number of outbound links.
registry :: proc(docs: []Registry, root: int, dest := Destination{}) -> []byte {
	queue: [16]Source
	list: [64]Selected
	n, used := 0, 0
	defer for s in queue[:n] { delete(s.host) }
	if root >= 0 && root < len(docs) && valid_host(docs[root].host) {
		queue[0] = {root, 0, 4, 0, strings.to_lower(docs[root].host)}
		n = 1
	}
	for i := 0; i < n; i += 1 {
		src := &queue[i]
		doc := docs[src.doc]
		entries: for &entry in doc.entries {
			if used == len(list) { src.flags |= 1; break }
			if entry.category > 5 || !valid_id(entry.id) || !valid_path(entry.path) { continue }
			for prev in list[:used] {
				if prev.item.id == entry.id { continue entries }
			}
			list[used] = {i, &entry}
			used += 1
			src.count += 1
		}
		links: for name in doc.chains {
			if !valid_host(name) { continue }
			for prev in queue[:n] {
				if strings.equal_fold(prev.host, name) { src.flags |= 2; continue links }
			}
			if src.depth >= 4 { src.flags |= 1; continue }
			if n == len(queue) { continue }
			for candidate, j in docs {
				if valid_host(candidate.host) && strings.equal_fold(candidate.host, name) {
					queue[n] = {j, src.depth+1, 4, 0, strings.to_lower(name)}
					n += 1
					break
				}
			}
		}
	}
	w := header(dest, "FBR1", n*64 + used*256, u32(used), u32(n))
	if w.bytes == nil { return nil }
	for s in queue[:n] {
		words(&w, s.depth, s.flags, s.count, 0)
		ascii(&w, 48, s.host)
	}
	for record in list[:used] {
		e, src := record.item, queue[record.source]
		flags := e.flags
		if src.depth > 0 { flags |= 4 }
		words(&w, e.category, u32(record.source), min(e.size, 32<<20), flags)
		ascii(&w, 24, e.id)
		ascii(&w, 32, e.title)
		ascii(&w, 48, e.summary)
		ascii(&w, 48, src.host)
		ascii(&w, 56, e.path)
		w.at += copy(w.bytes[w.at:], e.sha256[:])
	}
	return w.bytes
}
