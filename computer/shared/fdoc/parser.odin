// Prose-first, Scribble/Pollen-inspired document parser for Footbag (.fdoc).
// Plain text is prose by default. `@name[args]{body}` invokes a structured
// form; either `[args]` or `{body}` may be omitted. Use `\@` for a literal `@`.
package fdoc

import "core:strings"

Node_Kind :: enum {
	Text,
	Tag,
}

Span :: struct {
	file:   string,
	offset: int,
	line:   int,
	col:    int,
}

Node :: struct {
	kind:     Node_Kind,
	span:     Span,
	name:     string,        // Tag name (empty for Text)
	args:     string,        // Raw trimmed content inside [...]
	text:     string,        // Text content (for Text nodes)
	children: [dynamic]Node, // Nested body inside {...}
	edges: [dynamic]Edge,
}

Document :: struct {
	file:  string,
	nodes: [dynamic]Node,
}

Parse_Error :: struct {
	span:    Span,
	message: string,
}

@(private)
Parser :: struct {
	file:   string,
	src:    string,
	pos:    int,
	line:   int,
	col:    int,
	errors: [dynamic]Parse_Error,
}

@(private)
cur_span :: proc(p: ^Parser) -> Span {
	return Span{file = p.file, offset = p.pos, line = p.line, col = p.col}
}

@(private)
advance :: proc(p: ^Parser) -> byte {
	if p.pos >= len(p.src) {
		return 0
	}
	ch := p.src[p.pos]
	p.pos += 1
	if ch == '\n' {
		p.line += 1
		p.col = 1
	} else {
		p.col += 1
	}
	return ch
}

@(private)
peek :: proc(p: ^Parser, ahead := 0) -> byte {
	idx := p.pos + ahead
	if idx < 0 || idx >= len(p.src) {
		return 0
	}
	return p.src[idx]
}

@(private)
is_ident_start :: proc(ch: byte) -> bool {
	return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch == '_'
}

@(private)
is_ident_char :: proc(ch: byte) -> bool {
	return is_ident_start(ch) || (ch >= '0' && ch <= '9') || ch == '-' || ch == '/' || ch == '.'
}

@(private)
parse_bracketed :: proc(p: ^Parser, open_ch, close_ch: byte) -> (string, bool) {
	start_span := cur_span(p)
	advance(p) // consume open_ch
	start := p.pos
	depth := 1
	for p.pos < len(p.src) && depth > 0 {
		ch := peek(p)
		if ch == '\\' && p.pos + 1 < len(p.src) {
			advance(p)
			advance(p)
			continue
		}
		if ch == open_ch {
			depth += 1
		} else if ch == close_ch {
			depth -= 1
			if depth == 0 {
				raw := p.src[start:p.pos]
				advance(p) // consume close_ch
				return strings.trim_space(raw), true
			}
		}
		advance(p)
	}
	append(&p.errors, Parse_Error{span = start_span, message = "unclosed bracketed argument"})
	return "", false
}

@(private)
parse_nodes :: proc(p: ^Parser, stop_on_brace: bool) -> [dynamic]Node {
	out: [dynamic]Node
	buf: strings.Builder
	strings.builder_init(&buf)
	defer strings.builder_destroy(&buf)

	text_span := cur_span(p)
	flush_text :: proc(out: ^[dynamic]Node, buf: ^strings.Builder, span: Span) {
		if strings.builder_len(buf^) == 0 {
			return
		}
		append(out, Node{
			kind = .Text,
			span = span,
			text = strings.clone(strings.to_string(buf^)),
		})
		strings.builder_reset(buf)
	}

	for p.pos < len(p.src) {
		ch := peek(p)
		if stop_on_brace && ch == '}' {
			flush_text(&out, &buf, text_span)
			advance(p) // consume '}'
			return out
		}
		if ch == '`' {
			if strings.builder_len(buf) == 0 {
				text_span = cur_span(p)
			}
			strings.write_byte(&buf, advance(p))
			for p.pos < len(p.src) {
				c := advance(p)
				strings.write_byte(&buf, c)
				if c == '`' || c == '\n' {
					break
				}
			}
			continue
		}
		if ch == '\\' {
			next := peek(p, 1)
			if next == '@' || next == '{' || next == '}' || next == '\\' {
				if strings.builder_len(buf) == 0 {
					text_span = cur_span(p)
				}
				advance(p)
				strings.write_byte(&buf, advance(p))
				continue
			}
		}
		if ch == '@' && is_ident_start(peek(p, 1)) {
			flush_text(&out, &buf, text_span)
			tag_span := cur_span(p)
			advance(p) // consume '@'
			name_start := p.pos
			for is_ident_char(peek(p)) {
				advance(p)
			}
			name := p.src[name_start:p.pos]
			args := ""
			if peek(p) == '[' {
				parsed_args, ok := parse_bracketed(p, '[', ']')
				if ok {
					args = parsed_args
				}
			}
			children: [dynamic]Node
			if peek(p) == '{' {
				body_span := cur_span(p)
				advance(p) // consume '{'
				// Raw-body tags preserve their literal text without nested @ parsing
				if name == "pic" || name == "sequence" || name == "code" {
					raw_start := p.pos
					depth := 1
					for p.pos < len(p.src) && depth > 0 {
						c := peek(p)
						if c == '{' {
							depth += 1
						} else if c == '}' {
							depth -= 1
							if depth == 0 {
								raw := p.src[raw_start:p.pos]
								advance(p)
								append(&children, Node{
									kind = .Text,
									span = body_span,
									text = strings.clone(raw),
								})
								break
							}
						}
						advance(p)
					}
					if depth != 0 {
						append(&p.errors, Parse_Error{span = body_span, message = "unclosed raw tag body"})
					}
				} else {
					children = parse_nodes(p, true)
				}
			}
			append(&out, Node{
				kind     = .Tag,
				span     = tag_span,
				name     = name,
				args     = args,
				children = children,
			})
			text_span = cur_span(p)
			continue
		}
		if strings.builder_len(buf) == 0 {
			text_span = cur_span(p)
		}
		strings.write_byte(&buf, advance(p))
	}

	flush_text(&out, &buf, text_span)
	if stop_on_brace {
		append(&p.errors, Parse_Error{span = cur_span(p), message = "unexpected EOF before '}'"})
	}
	return out
}

parse :: proc(file, src: string) -> (Document, [dynamic]Parse_Error) {
	p := Parser{
		file = file,
		src  = src,
		pos  = 0,
		line = 1,
		col  = 1,
	}
	nodes := parse_nodes(&p, false)
	return Document{file = file, nodes = nodes}, p.errors
}

destroy_node :: proc(n: ^Node) {
	if n.kind == .Text {
		delete(n.text)
	}
	for &c in n.children {
		destroy_node(&c)
	}
	delete(n.children)
	delete(n.edges)
}

destroy_document :: proc(doc: ^Document) {
	for &n in doc.nodes {
		destroy_node(&n)
	}
	delete(doc.nodes)
}

// Flatten a node's text content (trimmed) for titles, docstrings, etc.
plain_text :: proc(nodes: []Node, allocator := context.allocator) -> string {
	b: strings.Builder
	strings.builder_init(&b, allocator)
	for n in nodes {
		if n.kind == .Text {
			strings.write_string(&b, n.text)
		} else {
			inner := plain_text(n.children[:], context.temp_allocator)
			strings.write_string(&b, inner)
		}
	}
	return strings.to_string(b)
}
