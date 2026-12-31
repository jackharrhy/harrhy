// Host documents borrow UTF-8 input and caller arena storage. Each node
// precedes its children. The next index skips the entire subtree.
package kv3

import "core:fmt"
import "core:strings"

Span :: struct {
	start, end: int,
}

Kind :: enum u32 {
	Null, Bool, Int, Float, String, Asset, Vec2, Vec3, Color, Array, Object,
}

Value :: struct #raw_union {
	integer: i64,
	vector:  [4]f64,
	text:    [2]string, // target, then optional asset type
}

Node :: struct {
	key:   string,
	span:  Span,
	next:  int,
	count: int,
	kind:  Kind,
	value: Value,
}

Document :: []Node

Error :: struct {
	line, col: int,
	message:   string,
}

// Returns the last matching direct child, or -1 for a missing key or invalid object.
get :: proc(doc: Document, object: int, key: string) -> int {
	if object < 0 || object >= len(doc) || doc[object].kind != .Object { return -1 }
	found := -1
	for i := object + 1; i < doc[object].next; i = doc[i].next {
		if doc[i].key == key { found = i }
	}
	return found
}

as_string :: proc(doc: Document, i: int) -> (string, bool) {
	if i >= 0 && i < len(doc) && (doc[i].kind == .String || doc[i].kind == .Asset) {
		return doc[i].value.text[0], true
	}
	return "", false
}

spans :: proc(doc: Document, field: string) -> []Span {
	if field == "" { return nil }
	a := get(doc, 0, field)
	if a < 0 || doc[a].kind != .Array { return nil }
	out := make([]Span, doc[a].count)
	i := a + 1
	for &s in out {
		s = doc[i].span
		i = doc[i].next
	}
	return out
}

Reader :: struct {
	src:   string,
	pos:   int,
	nodes: [dynamic]Node,
	err:   Error,
}

Mode :: enum u32 {
	Root,
	Array_Object,
	Braced_Array_Object,
}

// A splice must consume a single object exactly. Trailing comments could
// swallow the next brush. Charge the parent array and root to its depth.
parse :: proc(src: string, mode := Mode.Root) -> (Document, Error) {
	p := Reader{src = src}
	reserve(&p.nodes, min(1+len(src)/14, 65536))
	if mode == .Root {
		if !skip(&p) { return nil, p.err }
		if !container(&p, "", .Object, 0, peek(&p) != '{') { return nil, p.err }
		if !skip(&p) { return nil, p.err }
		if p.pos != len(src) { fail(&p, "unexpected trailing token") }
	} else {
		if !container(&p, "", .Object, 1+int(mode == .Braced_Array_Object), false) {
			return nil, p.err
		}
		if p.pos != len(src) { fail(&p, "trailing bytes after array object") }
	}
	if p.err.line != 0 { return nil, p.err }
	return p.nodes[:], {}
}

fail :: proc(p: ^Reader, msg: string, at := -1) -> bool {
	err := Error{1, 1, msg}
	for r in p.src[:at if at >= 0 else p.pos] {
		if r == '\n' {
			err.line += 1
			err.col = 1
		} else {
			err.col += 1
		}
	}
	p.err = err
	return false
}

peek :: #force_inline proc(p: ^Reader) -> byte {
	return p.src[p.pos] if p.pos < len(p.src) else 0
}

// Delimiter errors point just after the unexpected Unicode character.
consume :: proc(p: ^Reader, expected: byte) -> bool {
	if p.pos == len(p.src) { return false }
	c := p.src[p.pos]
	p.pos += 1
	if c >= 128 {
		for peek(p) & 0xc0 == 0x80 { p.pos += 1 }
	}
	return c == expected
}

skip :: proc(p: ^Reader, separators := false) -> bool {
	for p.pos < len(p.src) {
		switch p.src[p.pos] {
		case ' ', '\r', '\n', '\t':
			p.pos += 1
		case ',', ';':
			if !separators { return true }
			p.pos += 1
		case '/':
			if p.pos+1 == len(p.src) { return true }
			switch p.src[p.pos+1] {
			case '/':
				p.pos += 2
				for p.pos < len(p.src) && p.src[p.pos] != '\n' { p.pos += 1 }
			case '*':
				n := strings.index(p.src[p.pos+2:], "*/")
				if n < 0 { return fail(p, "unterminated block comment") }
				p.pos += n+4
			case:
				return true
			}
		case:
			return true
		}
	}
	return true
}

ident_start :: proc(c: byte) -> bool {
	return c == '_' || ('A' <= c && c <= 'Z') || ('a' <= c && c <= 'z')
}

identifier :: proc(p: ^Reader) -> string {
	start := p.pos
	for c := peek(p); ident_start(c) || decimal(c) || c == '-' || c == '.'; c = peek(p) {
		p.pos += 1
	}
	return p.src[start:p.pos]
}

container :: proc(p: ^Reader, key: string, kind: Kind, parent_depth: int, implicit: bool) -> bool {
	i := len(p.nodes)
	node := Node{kind = kind, key = key, span = {p.pos, 0}}
	depth := parent_depth
	if !implicit {
		if kind == .Object {
			if !consume(p, '{') { return fail(p, "expected '{'") }
		} else {
			p.pos += 1
		}
		depth += 1
		if depth > 64 { return fail(p, "nesting too deep") }
	}
	if _, err := append(&p.nodes, node); err != nil { return fail(p, "cannot allocate KV3 node") }
	seen: map[string]bool
	defer if seen!=nil { delete(seen) }
	for {
		if !skip(p, true) { return false }
		if p.pos == len(p.src) {
			if implicit { break }
			if kind == .Array { return fail(p, "unterminated array, expected ']'") }
			return fail(p, "unterminated object, expected '}'")
		}
		if !implicit && peek(p) == (']' if kind == .Array else '}') {
			p.pos += 1
			break
		}
		name: string
		if kind == .Object {
			start := p.pos
			if peek(p) == '"' {
				if !quoted(p, &name) { return false }
			} else if ident_start(peek(p)) {
				name = identifier(p)
			} else {
				return fail(p, "expected object key")
			}
			if node.count == 24 {
				seen = make(map[string]bool,48)
				for j := i+1; j < len(p.nodes); j = p.nodes[j].next { seen[p.nodes[j].key] = true }
			}
			duplicate := false
			if seen!=nil {
				duplicate = seen[name]
				seen[name] = true
			} else {
				for j := i+1; j < len(p.nodes); j = p.nodes[j].next {
					if p.nodes[j].key == name { duplicate=true; break }
				}
			}
			if duplicate { return fail(p, fmt.aprintf("duplicate key '%s'", name), start) }
			if !skip(p) { return false }
			if peek(p) != '=' && peek(p) != ':' {
				return fail(p, fmt.aprintf("expected '=' after key '%s'", name))
			}
			p.pos += 1
			if !skip(p) { return false }
		}
		if !read_value(p, name, depth) { return false }
		node.count += 1
	}
	node.span.end = p.pos
	node.next = len(p.nodes)
	p.nodes[i] = node
	return true
}

read_value :: proc(p: ^Reader, key: string, depth: int) -> bool {
	n := Node{key = key, span = {p.pos, 0}}
	c := peek(p)
	switch {
	case c == '{', c == '[':
		return container(p, key, .Object if c == '{' else .Array, depth, false)
	case c == '"':
		n.kind = .String
		if !quoted(p, &n.value.text[0]) { return false }
	case c == '+', c == '-', decimal(c):
		if !number(p, &n) { return false }
	case ident_start(c):
		word := identifier(p)
		if peek(p) == ':' {
			p.pos += 1
			if peek(p) != '"' {
				return fail(p, fmt.aprintf("expected quoted string after '%s:'", word))
			}
			n.kind = .Asset
			n.value.text[1] = word
			if !quoted(p, &n.value.text[0]) { return false }
		} else {
			switch word {
			case "null":
				n.kind = .Null
			case "true", "false":
				n.kind = .Bool
				n.value.integer = i64(word == "true")
			case "vec2", "vec3", "color":
				if !tuple(p, word, &n) { return false }
			case:
				return fail(p, fmt.aprintf("unexpected identifier '%s'", word), n.span.start)
			}
		}
	case:
		return fail(p, "expected value")
	}
	n.span.end = p.pos
	n.next = len(p.nodes)+1
	if _, err := append(&p.nodes, n); err != nil { return fail(p, "cannot allocate KV3 node") }
	return true
}

quoted :: proc(p: ^Reader, out: ^string) -> bool {
	start := p.pos
	if strings.has_prefix(p.src[start:], "\"\"\"") {
		p.pos += 3
		if peek(p) == '\r' { p.pos += 1 }
		if peek(p) == '\n' { p.pos += 1 }
		n := strings.index(p.src[p.pos:], "\"\"\"")
		if n < 0 { return fail(p, "unterminated multiline string", start) }
		out^ = p.src[p.pos:p.pos+n]
		p.pos += n+3
		return true
	}
	p.pos += 1
	escaped := false
	for p.pos < len(p.src) {
		c := p.src[p.pos]
		p.pos += 1
		if c == '"' {
			raw := p.src[start+1:p.pos-1]
			out^ = unescape(raw) if escaped else raw
			return true
		}
		if c == '\\' {
			if p.pos == len(p.src) { return fail(p, "unterminated string escape", start) }
			escaped = true
			p.pos += 1
		}
	}
	return fail(p, "unterminated string", start)
}

unescape :: proc(raw: string) -> string {
	buf := make([]byte, len(raw))
	j := 0
	for i := 0; i < len(raw); i += 1 {
		c := raw[i]
		if c == '\\' {
			i += 1
			c = raw[i]
			switch c {
			case 'n': c = '\n'
			case 'r': c = '\r'
			case 't': c = '\t'
			case '\\', '"':
			case:
				buf[j] = '\\'
				j += 1
			}
		}
		buf[j] = c
		j += 1
	}
	return string(buf[:j])
}
