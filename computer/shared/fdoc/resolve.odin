// Xanadu-style transclusion, provenance tracking, and ABI item extraction.
// Every `@def[id]{...}` registers an addressable anchor. `@transclude[id]`
// embeds that anchor live (with cycle detection) and records a backlink.
package fdoc

import "core:fmt"
import "core:strconv"
import "core:strings"

Backlink_Kind :: enum {
	Transclude,
	Ref,
}

Backlink :: struct {
	kind: Backlink_Kind,
	from: string,
	span: Span,
}

Anchor :: struct {
	id:        string,
	span:      Span,
	node:      ^Node,
	backlinks: [dynamic]Backlink,
}

Struct_Field :: struct {
	name:   string,
	ty:     string,
	offset: int,
}

Struct_Spec :: struct {
	name:      string,
	align:     int,
	size:      int,
	doc:       string,
	anchor_id: string,
	span:      Span,
	fields:    [dynamic]Struct_Field,
}

Enum_Item :: struct {
	name:  string,
	value: u64,
	description: string,
}

Enum_Spec :: struct {
	bit_name: string, // Set elements use bit positions, ordinary enums use literal values.
	name:      string,
	backing:   string,
	doc:       string,
	anchor_id: string,
	span:      Span,
	items:     [dynamic]Enum_Item,
}

Fn_Param :: struct {
	name: string,
	ty:   string,
}

Fn_Spec :: struct {
	name:      string,
	ret:       string,
	doc:       string,
	anchor_id: string,
	span:      Span,
	params:    [dynamic]Fn_Param,
	refs:      [dynamic]string,
}

Resolved :: struct {
	title:    string,
	nodes:    [dynamic]Node,
	anchors:  map[string]Anchor,
	order:    [dynamic]string, // Anchor declaration order
	structs:  [dynamic]Struct_Spec,
	enums: [dynamic]Enum_Spec,
	fns:      [dynamic]Fn_Spec,
	errors:   [dynamic]Parse_Error,
}

destroy_resolved :: proc(r: ^Resolved) {
	for &n in r.nodes {
		destroy_node(&n)
	}
	delete(r.nodes)
	for _, &a in r.anchors {
		delete(a.backlinks)
	}
	delete(r.anchors)
	delete(r.order)
	for &s in r.structs {
		delete(s.doc)
		delete(s.fields)
	}
	delete(r.structs)
	for &b in r.enums {
		delete(b.doc)
		delete(b.items)
	}
	delete(r.enums)
	for &f in r.fns {
		delete(f.doc)
		delete(f.params)
		delete(f.refs)
	}
	delete(r.fns)
	delete(r.errors)
}

@(private)
clone_node :: proc(n: Node) -> Node {
	out := Node{
		kind = n.kind,
		span = n.span,
		name = n.name,
		args = n.args,
	}
	if n.kind == .Text {
		out.text = strings.clone(n.text)
	}
	for c in n.children {
		append(&out.children, clone_node(c))
	}
	return out
}

// Decisions explain an existing contract. A rationale cannot introduce
// another interface or a test obligation of its own.
@(private)
validate_decision :: proc(r: ^Resolved, n: Node) {
	linked := false
	for c in n.children {
		if c.kind != .Tag {
			continue
		}
		if c.name != "ref" && c.name != "transclude" {
			append(&r.errors, Parse_Error{span = c.span, message = "use prose and links inside @decision"})
			continue
		}
		for label in c.children {
			if label.kind == .Tag {
				append(&r.errors, Parse_Error{span = label.span, message = "expected plain link text"})
			}
		}
		if target, ok := r.anchors[strings.trim_space(c.args)]; ok && target.node.name != "decision" && c.name == "ref" {
			linked = true
		}
	}
	if !linked {
		append(&r.errors, Parse_Error{span = n.span, message = "@decision requires a reference to its contract"})
	}
}

@(private)
is_anchor :: proc(name: string) -> bool {
	return name == "def" || name == "require" || name == "decision"
}

@(private)
collect_anchors :: proc(r: ^Resolved, nodes: []Node) {
	for &n in nodes {
		if n.kind != .Tag {
			continue
		}
		if n.name == "title" && r.title == "" {
			raw := plain_text(n.children[:], context.temp_allocator)
			r.title = strings.trim_space(raw)
		}
		if is_anchor(n.name) {
			id := strings.trim_space(n.args)
			if id == "" {
				append(&r.errors, Parse_Error{span = n.span, message = "expected an anchor id"})
			} else if id in r.anchors {
				append(&r.errors, Parse_Error{span = n.span, message = fmt.tprintf("duplicate anchor '%s'", id)})
			} else {
				r.anchors[id] = Anchor{id = id, span = n.span, node = &n}
				append(&r.order, id)
			}
		}
		collect_anchors(r, n.children[:])
	}
}

@(private)
expand_nodes :: proc(r: ^Resolved, nodes: []Node, stack: ^[dynamic]string, out: ^[dynamic]Node, owner: string = "") {
	for n in nodes {
		if n.kind == .Tag && n.name == "ref" {
			id := strings.trim_space(n.args)
			if id == "" {
				append(&r.errors, Parse_Error{span = n.span, message = "@ref requires an anchor id"})
				continue
			}
			anchor, ok := &r.anchors[id]
			if !ok {
				append(&r.errors, Parse_Error{span = n.span, message = fmt.tprintf("unknown @ref target '%s'", id)})
				continue
			}
			append(&anchor.backlinks, Backlink{kind = .Ref, span = n.span, from = owner})
			cloned := Node{kind = .Tag, span = n.span, name = "ref", args = id}
			expand_nodes(r, n.children[:], stack, &cloned.children, owner)
			append(out, cloned)
			continue
		}
		if n.kind == .Tag && n.name == "transclude" {
			id := strings.trim_space(n.args)
			if id == "" {
				append(&r.errors, Parse_Error{span = n.span, message = "@transclude requires an anchor id"})
				continue
			}
			cyclic := false
			for active in stack^ {
				if active == id {
					append(&r.errors, Parse_Error{span = n.span, message = fmt.tprintf("cyclic @transclude for '%s'", id)})
					cyclic = true
					break
				}
			}
			if cyclic {
				continue
			}
			anchor, ok := &r.anchors[id]
			if !ok {
				append(&r.errors, Parse_Error{span = n.span, message = fmt.tprintf("unknown @transclude target '%s'", id)})
				continue
			}
			append(&anchor.backlinks, Backlink{kind = .Transclude, span = n.span, from = owner})
			// Wrap expanded content in a synthetic `transcluded` tag so emitters
			// can show provenance if desired.
			wrapper := Node{
				kind = .Tag,
				span = n.span,
				name = "transcluded",
				args = id,
			}
			append(stack, id)
			expand_nodes(r, anchor.node.children[:], stack, &wrapper.children, id)
			pop(stack)
			append(out, wrapper)
			continue
		}

		cloned := Node{
			kind = n.kind,
			span = n.span,
			name = n.name,
			args = n.args,
		}
		if n.kind == .Text {
			cloned.text = strings.clone(n.text)
		} else {
			next := strings.trim_space(n.args) if is_anchor(n.name) else owner
			expand_nodes(r, n.children[:], stack, &cloned.children, next)
			if n.name == "pic" || n.name == "sequence" {
				resolve_diagram(r, &cloned)
			}
		}
		append(out, cloned)
	}
}

// Parse `@struct[Handle align=4 size=8]{ slot: u32 @ 0 \n gen: u32 @ 4 }`
@(private)
parse_struct_spec :: proc(r: ^Resolved, n: Node, anchor_id, doc_prose: string) {
	parts := strings.fields(n.args, context.temp_allocator)
	if len(parts) == 0 {
		append(&r.errors, Parse_Error{span = n.span, message = "@struct requires a name"})
		return
	}
	spec := Struct_Spec{
		name      = parts[0],
		align     = 4,
		size      = 0,
		doc       = strings.clone(strings.trim_space(doc_prose)),
		anchor_id = anchor_id,
		span      = n.span,
	}
	for tok in parts[1:] {
		if strings.has_prefix(tok, "align=") {
			if v, ok := strconv.parse_int(tok[len("align="):]); ok {
				spec.align = v
			}
		} else if strings.has_prefix(tok, "size=") {
			if v, ok := strconv.parse_int(tok[len("size="):]); ok {
				spec.size = v
			}
		}
	}

	body := plain_text(n.children[:], context.temp_allocator)
	for raw_line in strings.split_lines_iterator(&body) {
		line := strings.trim_space(raw_line)
		if line == "" || strings.has_prefix(line, "//") {
			continue
		}
		// Expected: `name: type @ offset`
		colon := strings.index_byte(line, ':')
		at := strings.index_byte(line, '@')
		if colon < 0 || at < 0 || at < colon {
			append(&r.errors, Parse_Error{span = n.span, message = fmt.tprintf("invalid @struct field line: '%s'", line)})
			continue
		}
		fname := strings.trim_space(line[:colon])
		fty := strings.trim_space(line[colon + 1:at])
		foff_str := strings.trim_space(line[at + 1:])
		foff, ok := strconv.parse_int(foff_str)
		if !ok {
			append(&r.errors, Parse_Error{span = n.span, message = fmt.tprintf("invalid byte offset '%s' in @struct %s", foff_str, spec.name)})
			continue
		}
		append(&spec.fields, Struct_Field{name = fname, ty = fty, offset = foff})
	}
	append(&r.structs, spec)
}

// Parse `@bitflags[Rights u16]{ Read = 1 \n Write = 2 }` (supports `1 << N` or integer literals)
@(private)
parse_enum_spec :: proc(r: ^Resolved, n: Node, anchor_id, doc_prose: string) {
	parts := strings.fields(n.args, context.temp_allocator)
	if len(parts) == 0 || len(parts) > (3 if n.name == "bitflags" else 2) {
		append(&r.errors, Parse_Error{span = n.span, message = "expected a type name, optional backing type and optional bit name for flags"})
		return
	}
	backing := "u32"
	if len(parts) >= 2 {
		backing = parts[1]
	}
	width := uint(0)
	switch backing {
	case "u8":  width = 8
	case "u16": width = 16
	case "u32": width = 32
	case "u64": width = 64
	case:
		append(&r.errors, Parse_Error{span = n.span, message = "expected an unsigned integer backing type"})
		return
	}
	bit_name := ""
	if n.name == "bitflags" {
		bit_name = parts[2] if len(parts) == 3 else fmt.tprintf("%s_Bit", parts[0])
	}
	spec := Enum_Spec{
		bit_name = bit_name,
		name      = parts[0],
		backing   = backing,
		doc       = strings.clone(strings.trim_space(doc_prose)),
		anchor_id = anchor_id,
		span      = n.span,
	}
	body := plain_text(n.children[:], context.temp_allocator)
	for raw_line in strings.split_lines_iterator(&body) {
		line := strings.trim_space(raw_line)
		if line == "" || strings.has_prefix(line, "//") {
			continue
		}
		eq := strings.index_byte(line, '=')
		if eq < 0 {
			append(&r.errors, Parse_Error{span = n.span, message = fmt.tprintf("invalid enum member: '%s'", line)})
			continue
		}
		iname := strings.trim_space(line[:eq])
		expr, _, description := strings.partition(line[eq + 1:], "//")
		val_str := strings.trim_space(expr)
		val: u64
		if shift := strings.index(val_str, "<<"); shift >= 0 {
			lhs, ok1 := strconv.parse_u64(strings.trim_space(val_str[:shift]))
			rhs, ok2 := strconv.parse_u64(strings.trim_space(val_str[shift + 2:]))
			if !ok1 || !ok2 || rhs >= 64 || lhs > (max(u64) >> rhs) {
				append(&r.errors, Parse_Error{span = n.span, message = fmt.tprintf("invalid shift expr '%s'", val_str)})
				continue
			}
			val = lhs << rhs
		} else {
			v, ok := strconv.parse_u64(val_str)
			if !ok {
				append(&r.errors, Parse_Error{span = n.span, message = fmt.tprintf("invalid integer '%s'", val_str)})
				continue
			}
			val = v
		}
		if iname == "" || val > max(u64) >> (64 - width) || bit_name != "" && (val == 0 || val & (val-1) != 0) {
			append(&r.errors, Parse_Error{span = n.span, message = fmt.tprintf("invalid %s value for %s: %s", backing, iname, val_str)})
			continue
		}
		for item in spec.items {
			if item.name == iname || item.value == val {
				append(&r.errors, Parse_Error{span = n.span, message = fmt.tprintf("duplicate name or value for %s in %s", iname, spec.name)})
				break
			}
		}
		append(&spec.items, Enum_Item{name = iname, value = val, description = strings.trim_space(description)})
	}
	if len(spec.items) == 0 {
		append(&r.errors, Parse_Error{span = n.span, message = "expected at least one enum member"})
	}
	append(&r.enums, spec)
}

// Parse `@fn[open(path: str, rights: Rights) -> Handle]{ prose }`
@(private)
parse_fn_spec :: proc(r: ^Resolved, n: Node, anchor_id, doc_prose: string) {
	sig := strings.trim_space(n.args)
	lp := strings.index_byte(sig, '(')
	rp := strings.index_byte(sig, ')')
	if lp <= 0 || rp < lp {
		append(&r.errors, Parse_Error{span = n.span, message = fmt.tprintf("invalid @fn signature: '%s'", sig)})
		return
	}
	fname := strings.trim_space(sig[:lp])
	params_str := strings.trim_space(sig[lp + 1:rp])
	ret := "void"
	suffix := strings.trim_space(sig[rp + 1:])
	if suffix != "" {
		if !strings.has_prefix(suffix, "->") || strings.trim_space(suffix[2:]) == "" {
			append(&r.errors, Parse_Error{span = n.span, message = fmt.tprintf("invalid @fn result: '%s'", suffix)})
			return
		}
		ret = strings.trim_space(suffix[2:])
	}
	body_doc := strings.trim_space(plain_text(n.children[:], context.temp_allocator))
	if body_doc == "" {
		body_doc = strings.trim_space(doc_prose)
	}
	spec := Fn_Spec{
		name      = fname,
		ret       = ret,
		doc       = strings.clone(body_doc),
		anchor_id = anchor_id,
		span      = n.span,
	}
	if params_str != "" {
		rest := params_str
		for raw_p in strings.split_iterator(&rest, ",") {
			p := strings.trim_space(raw_p)
			colon := strings.index_byte(p, ':')
			if colon <= 0 || strings.trim_space(p[colon + 1:]) == "" {
				append(&r.errors, Parse_Error{span = n.span, message = fmt.tprintf("invalid parameter '%s' in @fn %s", p, fname)})
				continue
			}
			append(&spec.params, Fn_Param{
				name = strings.trim_space(p[:colon]),
				ty   = strings.trim_space(p[colon + 1:]),
			})
		}
	}
	for child in n.children {
		if child.name == "ref" {
			append(&spec.refs, strings.trim_space(child.args))
		}
	}
	append(&r.fns, spec)
}

// Extract ABI items from canonical (non-transcluded) nodes only so every
// struct/bitflags/fn is emitted exactly once even if transcluded many times.
@(private)
extract_abi :: proc(r: ^Resolved, nodes: []Node, anchor_id: string, sibling_prose: string) {
	for n in nodes {
		if n.kind != .Tag {
			continue
		}
		if n.name == "transcluded" || n.name == "decision" {
			continue
		}
		if n.name == "def" {
			// Gather leading prose inside @def so nested @struct/@bitflags/@fn inherit it as their docstring.
			b: strings.Builder
			strings.builder_init(&b, context.temp_allocator)
			for c in n.children {
				if c.kind == .Text {
					strings.write_string(&b, c.text)
				}
			}
			extract_abi(r, n.children[:], strings.trim_space(n.args), strings.to_string(b))
			continue
		}
		switch n.name {
		case "struct":
			parse_struct_spec(r, n, anchor_id, sibling_prose)
		case "bitflags", "enum":
			parse_enum_spec(r, n, anchor_id, sibling_prose)
		case "fn":
			parse_fn_spec(r, n, anchor_id, sibling_prose)
		case:
			extract_abi(r, n.children[:], anchor_id, sibling_prose)
		}
	}
}

resolve :: proc(doc: ^Document) -> Resolved {
	r: Resolved
	collect_anchors(&r, doc.nodes[:])
	for id in r.order {
		n := r.anchors[id].node
		if n.name == "decision" {
			validate_decision(&r, n^)
		}
	}
	stack: [dynamic]string
	defer delete(stack)
	expand_nodes(&r, doc.nodes[:], &stack, &r.nodes)
	extract_abi(&r, r.nodes[:], "", "")
	return r
}
