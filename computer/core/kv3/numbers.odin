package kv3

import "core:fmt"
import "core:math"
import "core:strconv"

decimal :: #force_inline proc(c: byte) -> bool {
	return '0' <= c && c <= '9'
}

digit :: proc(c: byte) -> int {
	if decimal(c) { return int(c - '0') }
	if 'a' <= c && c <= 'f' { return int(c - 'a')+10 }
	if 'A' <= c && c <= 'F' { return int(c - 'A')+10 }
	return 16
}

hex_color :: proc(s: string) -> (rgba: [4]f64, ok: bool) {
	if (len(s) != 7 && len(s) != 9) || s[0] != '#' { return {}, false }
	rgba[3] = 1
	for i in 0..<len(s)/2 {
		a, b := digit(s[2*i+1]), digit(s[2*i+2])
		// The original reader accepted a leading plus on a two-byte hex pair.
		if s[2*i+1] == '+' { a = 0 }
		if a == 16 || b == 16 { return {}, false }
		rgba[i] = f64(a*16 + b)/255.0
	}
	return rgba, true
}

radix :: proc(p: ^Reader, n: ^Node, start: int, negative: bool, base: i128) -> bool {
	p.pos += 2
	v: i128
	any_digit := false
	for {
		if peek(p) == '_' {
			p.pos += 1
			continue
		}
		d := i128(digit(peek(p)))
		if d >= base { break }
		if v > (max(i128)-d)/base { return fail(p, "integer literal overflow", start) }
		v = v*base+d
		p.pos += 1
		any_digit = true
	}
	if !any_digit { return fail(p, "invalid radix integer literal", start) }
	if negative { v = -v }
	if v < i128(min(i64)) || v > i128(max(i64)) {
		return fail(p, "integer literal out of i64 range", start)
	}
	n.kind = .Int
	n.value.integer = i64(v)
	return true
}

number :: proc(p: ^Reader, n: ^Node) -> bool {
	start := p.pos
	negative := peek(p) == '-'
	if negative || peek(p) == '+' { p.pos += 1 }
	if peek(p) == '0' && p.pos+1 < len(p.src) {
		switch p.src[p.pos+1] {
		case 'x', 'X': return radix(p, n, start, negative, 16)
		case 'b', 'B': return radix(p, n, start, negative, 2)
		}
	}
	first := p.pos
	for decimal(peek(p)) { p.pos += 1 }
	digits := p.pos-first
	fraction := peek(p) == '.'
	if fraction {
		p.pos += 1
		for decimal(peek(p)) { p.pos += 1 }
		digits = p.pos-first-1
	}
	if digits == 0 { return fail(p, "invalid number", start) }
	exponent := peek(p) == 'e' || peek(p) == 'E'
	if exponent {
		p.pos += 1
		if peek(p) == '+' || peek(p) == '-' { p.pos += 1 }
		for decimal(peek(p)) { p.pos += 1 }
	}
	s := p.src[start:p.pos]
	if fraction || exponent {
		f, ok := strconv.parse_f64(s)
		// KV3 retains IEEE overflow. Individual schemas decide finiteness.
		if !ok && !math.is_inf(f) { return fail(p, fmt.aprintf("invalid float '%s'", s), start) }
		n.kind = .Float
		n.value.vector[0] = f
	} else {
		v, ok := strconv.parse_i64(s, 10)
		if !ok { return fail(p, fmt.aprintf("invalid int '%s'", s), start) }
		n.kind = .Int
		n.value.integer = v
	}
	return true
}

tuple :: proc(p: ^Reader, name: string, n: ^Node) -> bool {
	if !skip(p) { return false }
	if !consume(p, '(') { return fail(p, fmt.aprintf("expected '(' after '%s'", name)) }
	if !skip(p) { return false }
	n.kind = .Color if name == "color" else .Vec2 if name == "vec2" else .Vec3
	if n.kind == .Color && peek(p) == '"' {
		hex: string
		if !quoted(p, &hex) { return false }
		rgba, ok := hex_color(hex)
		if !ok { return fail(p, fmt.aprintf("invalid hex color '%s'", hex)) }
		n.value.vector = rgba
		if !skip(p) { return false }
		if !consume(p, ')') { return fail(p, "expected ')' after hex color") }
		return true
	}
	count := 0
	for peek(p) != ')' {
		x: Node
		if !number(p, &x) { return false }
		if count < 4 {
			n.value.vector[count] = f64(x.value.integer) if x.kind == .Int else x.value.vector[0]
		}
		count += 1
		if !skip(p) { return false }
		if peek(p) == ')' { break }
		if peek(p) != ',' { return fail(p, fmt.aprintf("expected ',' or ')' in %s(...)", name)) }
		p.pos += 1
		if !skip(p) { return false }
	}
	p.pos += 1
	if n.kind == .Color {
		if count == 3 { n.value.vector[3] = 1 }
		if count != 3 && count != 4 {
			return fail(p, fmt.aprintf("color() expects 3 or 4 components, got %d", count))
		}
	} else {
		size := 2 if n.kind == .Vec2 else 3
		if count != size {
			return fail(p, fmt.aprintf("%s() expects %d..=%d components, got %d", name, size, size, count))
		}
	}
	return true
}
