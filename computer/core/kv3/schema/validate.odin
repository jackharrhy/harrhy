// Schemas and values use the same borrowed document representation.
// Render a field path only for a diagnostic.
package schema

import "core:fmt"
import "core:strings"
import ".."

Issue :: struct {
	path, message: string,
}

Path :: struct {
	parent: ^Path,
	key:    string,
	index:  int, // -1 for a key
}

render :: proc(p: ^Path, b: ^strings.Builder) {
	if p == nil { return }
	render(p.parent, b)
	if p.index >= 0 {
		fmt.sbprintf(b, "[%d]", p.index)
	} else {
		if len(strings.to_string(b^)) != 0 { strings.write_byte(b, '.') }
		strings.write_string(b, p.key)
	}
}

Validator :: struct {
	doc, rules: kv3.Document,
	types:      int,
	errors:     [dynamic]Issue,
}

report :: proc(v: ^Validator, p: ^Path, msg: string) -> bool {
	b := strings.builder_make()
	render(p, &b)
	append(&v.errors, Issue{strings.to_string(b), msg})
	return false
}

validate :: proc(doc, rules: kv3.Document) -> []Issue {
	v := Validator{doc = doc, rules = rules, types = kv3.get(rules, 0, "types")}
	root := -1
	if name, ok := kv3.as_string(rules, kv3.get(rules, 0, "root")); ok {
		root = kv3.get(rules, v.types, name)
	}
	check(&v, 0, max(root, 0), nil, nil)
	return v.errors[:]
}

inner :: proc(ty, prefix: string) -> (string, bool) {
	if strings.has_prefix(ty, prefix) && strings.has_suffix(ty, ">") {
		return ty[len(prefix):len(ty)-1], true
	}
	return "", false
}

// An alias can recur through child values, but cannot revisit the same
// rule on the same value without consuming any input.
Alias :: struct {
	rule: int,
	prev: ^Alias,
}

expect :: proc(v: ^Validator, i: int, ty: string, path: ^Path, aliases: ^Alias) -> bool {
	n := &v.doc[i]
	elem, array := inner(ty, "array<")
	mapped, table := inner(ty, "map<")
	ok := false
	if array || table {
		if (array && n.kind == .Array) || (table && n.kind == .Object) {
			j := i+1
			for k in 0..<n.count {
				child := Path{path, v.doc[j].key, k if array else -1}
				expect(v, j, elem if array else mapped, &child, nil)
				j = v.doc[j].next
			}
			return true
		}
	} else if r := kv3.get(v.rules, v.types, ty); r >= 0 {
		for a := aliases; a != nil; a = a.prev {
			if a.rule == r { return report(v, path, fmt.aprintf("cyclic schema type '%s'", ty)) }
		}
		link := Alias{r, aliases}
		check(v, i, r, path, &link)
		return true
	} else {
		switch ty {
		case "any", "enum": return true
		case "float", "number": ok = n.kind == .Float || n.kind == .Int
		case "string": ok = n.kind == .String || n.kind == .Asset
		case "color":
			ok = n.kind == .Color
			if s, is_text := kv3.as_string(v.doc, i); is_text { _, ok = kv3.hex_color(s) }
		case "null", "bool", "int", "vec2", "vec3", "array", "object":
			ok = kv3.kind_name(n.kind) == ty
		case:
			kind, ref := inner(ty, "ref<")
			if !ref { return report(v, path, fmt.aprintf("unknown schema type '%s'", ty)) }
			ok = n.kind == .String || (n.kind == .Asset && n.value.text[1] == kind)
		}
	}
	if ok { return true }
	return report(v, path, fmt.aprintf("expected %s, got %s", ty, kv3.kind_name(n.kind)))
}

enum_list :: proc(d: kv3.Document, r: int) -> int {
	i := kv3.get(d, r, "enum")
	if i < 0 { i = kv3.get(d, r, "values") }
	return i if i >= 0 && d[i].kind == .Array else -1
}

equal :: proc(a: kv3.Document, i: int, b: kv3.Document, j: int) -> bool {
	count := a[i].next-i
	if count != b[j].next-j { return false }
	for k in 0..<count {
		x, y := &a[i+k], &b[j+k]
		if x.kind != y.kind || x.count != y.count || (k > 0 && x.key != y.key) { return false }
		switch x.kind {
		case .Bool, .Int: if x.value.integer != y.value.integer { return false }
		case .String, .Asset: if x.value.text != y.value.text { return false }
		case .Float, .Vec2, .Vec3, .Color: if x.value.vector != y.value.vector { return false }
		case .Array, .Object, .Null:
		}
	}
	return true
}

check :: proc(v: ^Validator, i, rule: int, path: ^Path, aliases: ^Alias) {
	d, s := v.doc, v.rules
	if ty, ok := kv3.as_string(s, rule); ok {
		expect(v, i, ty, path, aliases)
		return
	}
	if d[i].kind == .Null && kv3.flag(s, rule, "nullable") { return }
	if ty, ok := kv3.as_string(s, kv3.get(s, rule, "type")); ok {
		if !expect(v, i, ty, path, aliases) { return }
	}
	if e := enum_list(s, rule); e >= 0 {
		match := false
		for j := e+1; j < s[e].next; j = s[j].next {
			if equal(d, i, s, j) { match = true; break }
		}
		if !match {
			name, is_text := kv3.as_string(d, i)
			if !is_text { name = kv3.kind_name(d[i].kind) }
			b := strings.builder_make()
			kv3.escaped(&b, name)
			report(v, path, fmt.aprintf("value %s is not one of the allowed enum variants", strings.to_string(b)))
		}
	}
	if x, numeric := kv3.as_number(d, i); numeric {
		@(static, rodata) limits := [?]string{"min", "max"}
		for key, k in limits {
			limit, ok := kv3.as_number(s, kv3.get(s, rule, key))
			if ok && ((k == 0 && x < limit) || (k == 1 && x > limit)) {
				a, b: [352]byte
				what := "is less than minimum" if k == 0 else "exceeds maximum"
				report(v, path, fmt.aprintf("value %s %s %s", kv3.decimal_text(a[:], x), what, kv3.decimal_text(b[:], limit)))
			}
		}
	}
	if item := kv3.get(s, rule, "items"); item >= 0 && d[i].kind == .Array {
		j := i+1
		for k in 0..<d[i].count {
			child := Path{path, "", k}
			check(v, j, item, &child, nil)
			j = d[j].next
		}
	}
	tag, tagged := kv3.as_string(s, kv3.get(s, rule, "tag"))
	variants := kv3.get(s, rule, "variants")
	tagged = tagged && variants >= 0 && s[variants].kind == .Object
	fields := kv3.get(s, rule, "fields")
	suffix := ""
	if tagged {
		if d[i].kind != .Object {
			report(v, path, fmt.aprintf("expected tagged union object, got %s", kv3.kind_name(d[i].kind)))
			return
		}
		at := Path{path, tag, -1}
		value, ok := kv3.as_string(d, kv3.get(d, i, tag))
		if !ok {
			report(v, &at, fmt.aprintf("missing required union tag '%s'", tag))
			return
		}
		fields = -1
		for j := variants+1; j < s[variants].next; j = s[j].next {
			if s[j].key == value { fields = j; break }
		}
		if fields < 0 {
			report(v, &at, fmt.aprintf("unknown union variant '%s'", value))
			return
		}
		suffix = fmt.aprintf(" for variant '%s'", value)
	}
	if fields < 0 || s[fields].kind != .Object { return }
	if d[i].kind != .Object {
		report(v, path, fmt.aprintf("expected object, got %s", kv3.kind_name(d[i].kind)))
		return
	}
	for j := fields+1; j < s[fields].next; j = s[j].next {
		key := s[j].key
		child := Path{path, key, -1}
		if k := kv3.get(d, i, key); k >= 0 {
			check(v, k, j, &child, nil)
		} else if kv3.flag(s, j, "required") {
			report(v, &child, fmt.aprintf("missing required field '%s'%s", key, suffix))
		}
	}
	if kv3.flag(s, rule, "allow_unknown") { return }
	for j := i+1; j < d[i].next; j = d[j].next {
		key := d[j].key
		if (tagged && key == tag) || kv3.get(s, fields, key) >= 0 { continue }
		child := Path{path, key, -1}
		report(v, &child, fmt.aprintf("unknown field '%s'%s", key, suffix))
	}
}

// References use the same dotted paths as schema diagnostics. The original
// node index lets callers borrow both asset strings without copying them.
Reference :: struct {
	node: int,
	path: string,
}

references :: proc(doc: kv3.Document, include_string_fields := false) -> []Reference {
	out: [dynamic]Reference
	if len(doc) != 0 { visit_refs(doc, 0, nil, &out, include_string_fields) }
	return out[:]
}

visit_refs :: proc(doc: kv3.Document, i: int, path: ^Path, out: ^[dynamic]Reference, fields: bool) {
	if doc[i].kind == .Asset || (fields && doc[i].kind == .String && path != nil && path.index < 0) {
		b := strings.builder_make()
		render(path, &b)
		append(out, Reference{i, strings.to_string(b)})
	}
	j := i+1
	for k in 0..<doc[i].count {
		child := Path{path, doc[j].key, k if doc[i].kind == .Array else -1}
		visit_refs(doc, j, &child, out, fields)
		j = doc[j].next
	}
}
