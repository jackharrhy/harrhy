package kv3

import "core:math"
import "core:math/bits"
import "core:strconv"
import "core:strings"

kind_name :: proc(k: Kind) -> string {
	@(static, rodata) names := [Kind]string{
		.Null = "null", .Bool = "bool", .Int = "int", .Float = "float", .String = "string",
		.Asset = "asset_ref", .Vec2 = "vec2", .Vec3 = "vec3", .Color = "color",
		.Array = "array", .Object = "object",
	}
	return names[k]
}

as_number :: proc(d: Document, i: int) -> (f64, bool) {
	if i >= 0 && i < len(d) {
		if d[i].kind == .Int { return f64(d[i].value.integer), true }
		if d[i].kind == .Float { return d[i].value.vector[0], true }
	}
	return 0, false
}

flag :: proc(d: Document, i: int, key: string) -> bool {
	j := get(d, i, key)
	return j >= 0 && d[j].kind == .Bool && d[j].value.integer != 0
}

text :: proc(d: Document, i: int, key: string, fallback := "") -> string {
	s, ok := as_string(d, get(d, i, key))
	return s if ok else fallback
}

// 324 decimal places down to the smallest subnormal, plus sign and integer.
decimal_text :: proc(buf: []byte, f: f64, typed := false) -> string {
	if math.is_nan(f) { return "NaN" }
	if math.is_inf(f) { return "-inf" if f < 0 else "inf" }
	prec := 1 if typed && abs(f) < 1e12 && f == math.trunc(f) else -1
	s := strconv.write_float(buf, f, 'f', prec, 64, {})
	// Existing documents round exact halfway cases away from zero. The
	// shortest printer uses ties-to-even. For k places, x*10^k is an
	// even integer plus 1/2 iff its reduced binary exponent is -1 and
	// its odd numerator is 1 mod 4 (5^k is always 1 mod 4).
	if prec < 0 && f != 0 && s[len(s)-1]%2 == 0 {
		if dot := strings.index(s, "."); dot >= 0 {
			u := transmute(u64)f
			e := int((u>>52)&2047)
			m := u & ((1<<52)-1)
			if e != 0 { m |= 1<<52 }
			z := int(bits.trailing_zeros(m))
			k := len(s)-dot-1
			if max(e, 1)-1075+z+k == -1 && (m>>uint(z))&3 == 1 {
				buf[len(s)-1] += 1
			}
		}
	}
	return s
}

bare :: proc(s: string) -> bool {
	if len(s) == 0 || !ident_start(s[0]) { return false }
	switch s {
	case "true", "false", "null", "vec2", "vec3", "color": return false
	}
	for i in 1..<len(s) {
		c := s[i]
		if !ident_start(c) && !decimal(c) && c != '-' && c != '.' { return false }
	}
	return true
}

escaped :: proc(b: ^strings.Builder, s: string) {
	strings.write_byte(b, '"')
	start := 0
	for i in 0..<len(s) {
		replacement: string
		switch s[i] {
		case '"':  replacement = "\\\""
		case '\\': replacement = "\\\\"
		case '\n': replacement = "\\n"
		case '\r': replacement = "\\r"
		case '\t': replacement = "\\t"
		case: continue
		}
		strings.write_string(b, s[start:i])
		strings.write_string(b, replacement)
		start = i+1
	}
	strings.write_string(b, s[start:])
	strings.write_byte(b, '"')
}

inline_array :: proc(doc: Document, i: int) -> bool {
	if doc[i].kind != .Array || doc[i].count > 8 { return false }
	for j := i+1; j < doc[i].next; j = doc[j].next {
		if doc[j].kind == .Object || doc[j].kind == .Array { return false }
	}
	return true
}

write_value :: proc(b: ^strings.Builder, doc: Document, i, depth: int) {
	n := &doc[i]
	put :: strings.write_string
	buf: [352]byte
	switch n.kind {
	case .Null: put(b, "null")
	case .Bool: put(b, "true" if n.value.integer != 0 else "false")
	case .Int: put(b, strconv.write_int(buf[:], n.value.integer, 10))
	case .Float: put(b, decimal_text(buf[:], n.value.vector[0], true))
	case .String:
		s := n.value.text[0]
		if strings.contains(s, "\n") && !strings.contains(s, "\"\"\"") {
			put(b, "\"\"\"\n")
			put(b, s)
			put(b, "\"\"\"")
		} else {
			escaped(b, s)
		}
	case .Asset:
		put(b, n.value.text[1])
		put(b, ":")
		escaped(b, n.value.text[0])
	case .Vec2, .Vec3, .Color:
		put(b, kind_name(n.kind))
		put(b, "(")
		size := 2 if n.kind == .Vec2 else 3 if n.kind == .Vec3 else 4
		for k in 0..<size {
			if k != 0 { put(b, ", ") }
			put(b, decimal_text(buf[:], n.value.vector[k], true))
		}
		put(b, ")")
	case .Array, .Object:
		object := n.kind == .Object
		compact := inline_array(doc, i)
		put(b, "{" if object else "[")
		for j := i+1; j < n.next; j = doc[j].next {
			if !compact {
				put(b, "\n")
				for _ in 0..=depth { strings.write_byte(b, '\t') }
			} else if j > i+1 {
				put(b, ", ")
			}
			if object {
				key := doc[j].key
				if bare(key) { put(b, key) } else { escaped(b, key) }
				put(b, " = ")
			}
			write_value(b, doc, j, depth+1)
		}
		if !compact && n.count != 0 {
			put(b, "\n")
			for _ in 0..<depth { strings.write_byte(b, '\t') }
		}
		put(b, "}" if object else "]")
	}
}

format :: proc(doc: Document) -> string {
	b := strings.builder_make()
	write_value(&b, doc, 0, 0)
	strings.write_byte(&b, '\n')
	return strings.to_string(b)
}
