package xrns

import "core:encoding/xml"
import "core:math"
import "core:strconv"
import "core:strings"

// XML elements are in document order. Bound each lookup to its subtree and
// skip nested matches (e.g. Pattern in PatternSequence vs PatternPool).
@(private)
Node :: struct {
	elements: []xml.Element,
	ends: []int,
	i: int,
}

@(private)
root :: proc(data: []byte) -> (Node,bool) {
	options := xml.DEFAULT_OPTIONS
	when ODIN_VERSION < "dev-2026-12" { options.flags += {.Unbox_CDATA} }
	doc,err := xml.parse_bytes(data, options, error_handler=proc(_: xml.Pos, _: string, _: ..any) {})
	if err != .None || doc == nil || doc.element_count == 0 { return {},false }
	n := Node{doc.elements[:],make([]int,int(doc.element_count)),0}
	for i := len(n.ends)-1; i >= 0; i -= 1 {
		n.ends[i] = max(n.ends[i],i+1)
		if i > 0 {
			p := int(n.elements[i].parent)
			if p >= i { return {},false }
			n.ends[p] = max(n.ends[p],n.ends[i])
		}
	}
	return n,true
}

@(private)
first :: proc(n: Node, tag: string) -> Node {
	if n.ends != nil {
		for i in n.i+1..<n.ends[n.i] {
			if n.elements[i].ident == tag { return {n.elements,n.ends,i} }
		}
	}
	return {}
}

@(private)
nodes :: proc(n: Node, tag: string) -> []Node {
	if n.ends == nil { return nil }
	result: [dynamic]Node
	for i := n.i+1; i < n.ends[n.i]; {
		if n.elements[i].ident == tag {
			append(&result,Node{n.elements,n.ends,i})
			i = n.ends[i]
		} else {
			i += 1
		}
	}
	return result[:]
}

@(private)
body :: proc(n: Node) -> string {
	if n.ends != nil {
		for v in n.elements[n.i].value {
			if s,ok := v.(string); ok { return strings.trim_space(s) }
		}
	}
	return ""
}

@(private)
text :: proc(n: Node, tag: string) -> string { return body(first(n,tag)) }

@(private)
integer :: proc(s: string, fallback: int) -> int {
	x,ok := strconv.parse_int(s,10)
	return ok && x >= int(min(i32)) && x <= int(max(i32)) ? x : fallback
}

@(private)
num :: proc(n: Node, tag: string, fallback: int) -> int {
	return integer(text(n,tag),fallback)
}

@(private)
knob :: proc(n: Node, tag: string, fallback: f32) -> f32 {
	v := first(n,tag)
	if nested := first(v,"Value"); nested.ends != nil { v = nested }
	x,ok := strconv.parse_f32(body(v))
	return ok && !math.is_nan(x) && !math.is_inf(x) ? x : fallback
}
