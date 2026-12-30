package janet

import "core:fmt"
import "core:math"
import "core:slice"
import "core:strings"
import "core:unicode/utf8"
import "../kv3"

str :: proc(s: string) -> Value { return val_string(raw_data(s), i32(len(s))) }
keyword :: proc(s: string) -> Value { return val_keyword(raw_data(s), i32(len(s))) }

text :: proc(v: Value) -> string {
	n: i32
	p := val_as_bytes(v, &n)
	if n <= 0 { return "" }
	return strings.clone(string(p[:n]))
}

@(private)
field :: proc(s: string, kebab: bool) -> Value {
	for c, i in s {
		if c == '_' || 'a' <= c && c <= 'z' || 'A' <= c && c <= 'Z' { continue }
		if i > 0 && (c == '-' || '0' <= c && c <= '9') { continue }
		return str(s)
	}
	if len(s) == 0 { return str(s) }
	if kebab && s[0] != '_' {
		key, _ := strings.replace_all(s, "_", "-")
		return keyword(key)
	}
	return keyword(s)
}

// Top-level script parameters use kebab-case. Values and nested KV3 keys
// keep their spelling. Root intermediate containers across GC allocations.
encode :: proc(d: kv3.Document, i := 0, kebab := false) -> Value {
	if i >= len(d) { return val_nil() }
	n := d[i]
	switch n.kind {
	case .Null: return val_nil()
	case .Bool: return val_bool(i32(n.value.integer))
	case .Int: return val_number(f64(n.value.integer))
	case .Float: return val_number(n.value.vector.x)
	case .String: return str(n.value.text[0])
	case .Vec2, .Vec3, .Color:
		count := 2 if n.kind == .Vec2 else 3 if n.kind == .Vec3 else 4
		v := val_array_new(i32(count))
		val_gcroot(v)
		defer val_gcunroot(v)
		for j in 0..<count { val_array_push(v, val_number(n.value.vector[j])) }
		return v
	case .Asset, .Object, .Array:
		array := n.kind == .Array
		dst := val_array_new(i32(n.count)) if array else val_table_new(i32(n.count)+3)
		val_gcroot(dst)
		defer val_gcunroot(dst)
		if n.kind == .Asset {
			val_table_put(dst, keyword("__kv3_type"), keyword("ref"))
			val_table_put(dst, keyword("target"), str(n.value.text[0]))
			val_table_put(dst, keyword("kind"), str(n.value.text[1]))
		}
		for j := i+1; j < n.next; j = d[j].next {
			if array { val_array_push(dst, encode(d, j)); continue }
			key := field(d[j].key, kebab)
			val_gcroot(key)
			val_table_put(dst, key, encode(d, j))
			val_gcunroot(key)
		}
		return dst
	}
	unreachable()
}

@(private)
Entry :: struct { key: string, value: Value }

@(private)
entries :: proc(v: Value) -> []Entry {
	n := val_dict_len(v)
	keys, values := make([]Value, n), make([]Value, n)
	got := val_dict_entries(v,raw_data(keys),raw_data(values),n)
	items := make([]Entry, got)
	at := 0
	for i in 0..<got {
		name: string
		#partial switch val_type(keys[i]) {
		case .Keyword, .String, .Symbol: name = text(keys[i])
		case .Number: name = fmt.aprintf("%g", val_as_number(keys[i]))
		case .Bool: name = "true" if val_as_bool(keys[i]) != 0 else "false"
		case: continue
		}
		items[at] = {name, values[i]}
		at += 1
	}
	slice.sort_by(items[:at], proc(a,b: Entry) -> bool { return a.key < b.key })
	return items[:at]
}

@(private)
typed :: proc(b: ^kv3.Builder, key: string, items: []Entry) -> bool {
	tag, kind, target := "", "res", ""
	values := val_nil()
	for e in items {
		switch e.key {
		case "__kv3_type": tag = text(e.value)
		case "kind": kind = text(e.value)
		case "target": target = text(e.value)
		case "v": values = e.value
		}
	}
	if tag == "ref" {
		kv3.put(b, key, .Asset, {text={target,kind}})
		return true
	}
	t: kv3.Kind
	n: int
	switch tag {
	case "vec2": t, n = .Vec2, 2
	case "vec3": t, n = .Vec3, 3
	case "color": t, n = .Color, 4
	case: return false
	}
	if val_type(values) not_in (bit_set[Kind]{.Array, .Tuple}) || int(val_seq_len(values)) < n { return false }
	p: [4]f64
	for i in 0..<n {
		x := val_seq_get(values,i32(i))
		if val_type(x) != .Number { return false }
		p[i] = val_as_number(x)
	}
	kv3.put(b,key,t,{vector=p})
	return true
}

@(private)
append_value :: proc(b: ^kv3.Builder, key: string, v: Value, stack: ^[48]Value, depth: int, remaining: ^int) -> string {
	if remaining^ <= 0 { return "Janet result exceeds conversion budget" }
	remaining^ -= 1
	switch val_type(v) {
	case .Nil, .Other: kv3.put(b,key,.Null,{})
	case .Bool: kv3.put(b,key,.Bool,{integer=i64(val_as_bool(v))})
	case .Number:
		x := val_as_number(v)
		if abs(x) <= 1<<53 && x == math.trunc(x) { kv3.put(b,key,.Int,{integer=i64(x)}) }
		else { kv3.put(b,key,.Float,{vector={x,0,0,0}}) }
	case .String, .Symbol, .Keyword, .Buffer:
		s := text(v)
		if !utf8.valid_string(s) { return "invalid UTF-8 in Janet value" }
		kv3.put_text(b,key,s)
	case .Array, .Tuple, .Table, .Struct:
		if depth >= len(stack) { return "Janet value nested too deeply" }
		for parent in stack[:depth] { if parent == v { return "cyclic Janet result" } }
		stack[depth] = v
		if val_type(v) in (bit_set[Kind]{.Array,.Tuple}) {
			at := kv3.begin(b,key,.Array)
			for j in 0..<val_seq_len(v) {
				if issue := append_value(b, "", val_seq_get(v,j), stack, depth+1, remaining); issue != "" { return issue }
			}
			kv3.finish(b,at)
		} else {
			rows := entries(v)
			if typed(b, key, rows) { return "" }
			at := kv3.begin(b,key,.Object)
			for row in rows {
				if issue := append_value(b, row.key, row.value, stack, depth+1, remaining); issue != "" { return issue }
			}
			kv3.finish(b,at)
		}
	}
	return ""
}

decode :: proc(args: []Value, array := true, budget := max(int)) -> (kv3.Document, string) {
	b: kv3.Builder
	at := 0
	if array { at = kv3.begin(&b, "", .Array) }
	path: [48]Value
	remaining := budget
	for v in args {
		if issue := append_value(&b, "", v, &path, 0, &remaining); issue != "" { return nil, issue }
	}
	if array { kv3.finish(&b, at) }
	return b.nodes[:], ""
}
