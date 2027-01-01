// Multi-target emitters for resolved .fdoc documents:
//   - emit_typst:    clean print-ready Typst (.typ) with byte tables & @pic diagrams
//   - emit_c_header: C11 ABI header (.h) with transcluded doc comments & _Static_assert
//   - emit_odin:     Odin ABI bindings (.odin) with #assert size checks
//   - emit_markdown: rendered Markdown (.md) with expanded transclusions & Mermaid
//   - emit_graph:    Xanadu provenance map (every @def anchor + its backlinks)
package fdoc

import "core:fmt"
import "core:strings"

@(private)
c_type :: proc(ty: string) -> string {
	switch ty {
	case "u8":
		return "uint8_t"
	case "u16":
		return "uint16_t"
	case "u32":
		return "uint32_t"
	case "u64":
		return "uint64_t"
	case "i8":
		return "int8_t"
	case "i16":
		return "int16_t"
	case "i32":
		return "int32_t"
	case "i64":
		return "int64_t"
	case "f32":
		return "float"
	case "f64":
		return "double"
	case "bool":
		return "bool"
	case "str":
		return "const char *"
	case "bytes":
		return "const uint8_t *"
	case "mut_bytes":
		return "uint8_t *"
	case "void":
		return "void"
	}
	return ty
}

@(private)
odin_type :: proc(ty: string) -> string {
	switch ty {
	case "str":
		return "cstring"
	case "bytes":
		return "[^]u8"
	case "mut_bytes":
		return "[^]u8"
	case "void":
		return ""
	}
	return ty
}

@(private)
write_doc_comment :: proc(b: ^strings.Builder, prefix, doc, anchor: string) {
	trimmed := strings.trim_space(doc)
	if trimmed == "" && anchor == "" {
		return
	}
	if anchor != "" {
		fmt.sbprintf(b, "%s [%s]\n", prefix, anchor)
	}
	if trimmed != "" {
		rest := trimmed
		for line in strings.split_lines_iterator(&rest) {
			t := strings.trim_space(line)
			if t == "" {
				continue
			}
			fmt.sbprintf(b, "%s %s\n", prefix, t)
		}
	}
}

emit_c_header :: proc(r: ^Resolved, guard := "COMPUTERJACK_SPEC_H", allocator := context.allocator) -> string {
	b: strings.Builder
	strings.builder_init(&b, allocator)
	fmt.sbprintf(&b, "/* Generated from the ComputerJack specification. */\n")
	fmt.sbprintf(&b, "#ifndef %s\n#define %s\n\n", guard, guard)
	strings.write_string(&b, "#include <stdint.h>\n#include <stdbool.h>\n#include <stddef.h>\n\n")

	for bf in r.bitflags {
		write_doc_comment(&b, "//", bf.doc, bf.anchor_id)
		fmt.sbprintf(&b, "typedef %s %s;\n", c_type(bf.backing), bf.name)
		for item in bf.items {
			fmt.sbprintf(&b, "#define %s_%s ((%s)%dULL)\n", bf.name, item.name, bf.name, item.value)
		}
		strings.write_byte(&b, '\n')
	}

	for s in r.structs {
		write_doc_comment(&b, "//", s.doc, s.anchor_id)
		strings.write_string(&b, "typedef struct {\n")
		for f in s.fields {
			fmt.sbprintf(&b, "    %s %s; /* @ %d */\n", c_type(f.ty), f.name, f.offset)
		}
		fmt.sbprintf(&b, "} %s;\n", s.name)
		if s.align > 0 {
			fmt.sbprintf(&b, "_Static_assert(_Alignof(%s) == %d, \"%s alignment mismatch\");\n", s.name, s.align, s.name)
		}
		if s.size > 0 {
			fmt.sbprintf(&b, "_Static_assert(sizeof(%s) == %d, \"%s size mismatch\");\n", s.name, s.size, s.name)
		}
		for f in s.fields {
			fmt.sbprintf(&b, "_Static_assert(offsetof(%s, %s) == %d, \"%s.%s offset mismatch\");\n", s.name, f.name, f.offset, s.name, f.name)
		}
		strings.write_byte(&b, '\n')
	}

	for fn in r.fns {
		write_doc_comment(&b, "//", fn.doc, fn.anchor_id)
		fmt.sbprintf(&b, "%s %s(", c_type(fn.ret), fn.name)
		if len(fn.params) == 0 {
			strings.write_string(&b, "void")
		} else {
			for p, idx in fn.params {
				if idx > 0 {
					strings.write_string(&b, ", ")
				}
				fmt.sbprintf(&b, "%s %s", c_type(p.ty), p.name)
			}
		}
		strings.write_string(&b, ");\n\n")
	}

	fmt.sbprintf(&b, "#endif /* %s */\n", guard)
	return strings.to_string(b)
}

emit_odin :: proc(r: ^Resolved, pkg := "spec", allocator := context.allocator) -> string {
	b: strings.Builder
	strings.builder_init(&b, allocator)
	fmt.sbprintf(&b, "// Generated from the ComputerJack specification.\npackage %s\n\n", pkg)

	for bf in r.bitflags {
		write_doc_comment(&b, "//", bf.doc, bf.anchor_id)
		fmt.sbprintf(&b, "%s :: distinct %s\n", bf.name, bf.backing)
		for item in bf.items {
			fmt.sbprintf(&b, "%s_%s :: %s(%d)\n", bf.name, item.name, bf.name, item.value)
		}
		strings.write_byte(&b, '\n')
	}

	for s in r.structs {
		write_doc_comment(&b, "//", s.doc, s.anchor_id)
		fmt.sbprintf(&b, "%s :: struct #align(%d) {{\n", s.name, s.align)
		for f in s.fields {
			fmt.sbprintf(&b, "\t%s: %s, // @ %d\n", f.name, odin_type(f.ty), f.offset)
		}
		strings.write_string(&b, "}\n")
		if s.align > 0 {
			fmt.sbprintf(&b, "#assert(align_of(%s) == %d)\n", s.name, s.align)
		}
		if s.size > 0 {
			fmt.sbprintf(&b, "#assert(size_of(%s) == %d)\n", s.name, s.size)
		}
		for f in s.fields {
			fmt.sbprintf(&b, "#assert(offset_of(%s, %s) == %d)\n", s.name, f.name, f.offset)
		}
		strings.write_byte(&b, '\n')
	}

	if len(r.fns) > 0 {
		strings.write_string(&b, "// Control-plane host interface signatures:\n")
		for fn in r.fns {
			write_doc_comment(&b, "//", fn.doc, fn.anchor_id)
			fmt.sbprintf(&b, "%s_Proc :: #type proc \"c\" (", fn.name)
			for p, idx in fn.params {
				if idx > 0 {
					strings.write_string(&b, ", ")
				}
				fmt.sbprintf(&b, "%s: %s", p.name, odin_type(p.ty))
			}
			ret := odin_type(fn.ret)
			if ret != "" {
				fmt.sbprintf(&b, ") -> %s\n\n", ret)
			} else {
				strings.write_string(&b, ")\n\n")
			}
		}
	}

	return strings.to_string(b)
}

@(private)
pic_to_mermaid :: proc(raw: string, b: ^strings.Builder) {
	strings.write_string(b, "```mermaid\nflowchart LR\n")
	rest := strings.trim_space(raw)
	node_idx := 0
	for line in strings.split_lines_iterator(&rest) {
		t := strings.trim_space(line)
		if t == "" || strings.has_prefix(t, "//") {
			continue
		}
		// Simple `A -> B : label` or `A -> B` syntax
		if arrow := strings.index(t, "->"); arrow >= 0 {
			lhs := strings.trim_space(t[:arrow])
			rhs_all := strings.trim_space(t[arrow + 2:])
			label := ""
			rhs := rhs_all
			if colon := strings.index_byte(rhs_all, ':'); colon >= 0 {
				rhs = strings.trim_space(rhs_all[:colon])
				label = strings.trim_space(rhs_all[colon + 1:])
			}
			node_idx += 1
			if label != "" {
				fmt.sbprintf(b, "  n%d[\"%s\"] -->|\"%s\"| m%d[\"%s\"]\n", node_idx, lhs, label, node_idx, rhs)
			} else {
				fmt.sbprintf(b, "  n%d[\"%s\"] --> m%d[\"%s\"]\n", node_idx, lhs, node_idx, rhs)
			}
		}
	}
	strings.write_string(b, "```\n")
}

@(private)
emit_md_nodes :: proc(b: ^strings.Builder, nodes: []Node) {
	for n in nodes {
		if n.kind == .Text {
			strings.write_string(b, n.text)
			continue
		}
		switch n.name {
		case "title":
			t := strings.trim_space(plain_text(n.children[:], context.temp_allocator))
			fmt.sbprintf(b, "# %s\n", t)
		case "section":
			t := strings.trim_space(n.args)
			if t != "" {
				fmt.sbprintf(b, "\n## %s\n", t)
			}
			emit_md_nodes(b, n.children[:])
		case "def":
			fmt.sbprintf(b, "\n<!-- def:%s -->\n", strings.trim_space(n.args))
			emit_md_nodes(b, n.children[:])
		case "transcluded":
			fmt.sbprintf(b, "\n> *Transcluded from `%s`*\n\n", strings.trim_space(n.args))
			emit_md_nodes(b, n.children[:])
		case "struct":
			fmt.sbprintf(b, "\n```c\n// struct %s\n%s\n```\n", n.args, strings.trim_space(plain_text(n.children[:], context.temp_allocator)))
		case "bitflags":
			fmt.sbprintf(b, "\n```c\n// bitflags %s\n%s\n```\n", n.args, strings.trim_space(plain_text(n.children[:], context.temp_allocator)))
		case "fn":
			fmt.sbprintf(b, "\n- `%s`", strings.trim_space(n.args))
			doc := strings.trim_space(plain_text(n.children[:], context.temp_allocator))
			if doc != "" {
				fmt.sbprintf(b, " — %s", doc)
			}
			strings.write_byte(b, '\n')
		case "pic":
			pic_to_mermaid(plain_text(n.children[:], context.temp_allocator), b)
		case "code":
			lang := strings.trim_space(n.args)
			fmt.sbprintf(b, "\n```%s\n%s\n```\n", lang, strings.trim_space(plain_text(n.children[:], context.temp_allocator)))
		case "source":
			fmt.sbprintf(b, "\n[%s](%s)\n", plain_text(n.children[:], context.temp_allocator), n.args)
		case "note":
			fmt.sbprintf(b, "\n> **Note:** %s\n", strings.trim_space(plain_text(n.children[:], context.temp_allocator)))
		case:
			emit_md_nodes(b, n.children[:])
		}
	}
}

emit_markdown :: proc(r: ^Resolved, allocator := context.allocator) -> string {
	b: strings.Builder
	strings.builder_init(&b, allocator)
	emit_md_nodes(&b, r.nodes[:])
	return strings.to_string(b)
}

@(private)
typst_escape :: proc(s: string, allocator := context.temp_allocator) -> string {
	b: strings.Builder
	strings.builder_init(&b, allocator)
	for i := 0; i < len(s); i += 1 {
		ch := s[i]
		switch ch {
		case '#', '$', '*', '_', '@', '<', '>':
			strings.write_byte(&b, '\\')
			strings.write_byte(&b, ch)
		case:
			strings.write_byte(&b, ch)
		}
	}
	return strings.to_string(b)
}

@(private)
emit_typst_nodes :: proc(b: ^strings.Builder, nodes: []Node) {
	for n in nodes {
		if n.kind == .Text {
			strings.write_string(b, typst_escape(n.text))
			continue
		}
		switch n.name {
		case "title":
			t := strings.trim_space(plain_text(n.children[:], context.temp_allocator))
			fmt.sbprintf(b, "#align(center)[#text(size: 20pt, weight: \"bold\")[%s]]\n#v(0.8em)\n", typst_escape(t))
		case "section":
			t := strings.trim_space(n.args)
			if t != "" {
				fmt.sbprintf(b, "\n= %s\n", typst_escape(t))
			}
			emit_typst_nodes(b, n.children[:])
		case "def":
			fmt.sbprintf(b, "\n// def: %s\n", strings.trim_space(n.args))
			emit_typst_nodes(b, n.children[:])
		case "transcluded":
			id := strings.trim_space(n.args)
			fmt.sbprintf(b, "\n#block(inset: 8pt, stroke: (left: 2pt + luma(150)), fill: luma(248))[\n  #text(size: 8pt, fill: luma(100))[Transcluded from `%s`]\n  #v(0.3em)\n", id)
			emit_typst_nodes(b, n.children[:])
			strings.write_string(b, "\n]\n")
		case "struct":
			parts := strings.fields(n.args, context.temp_allocator)
			name := parts[0] if len(parts) > 0 else "Struct"
			fmt.sbprintf(b, "\n#table(columns: (auto, auto, auto), inset: 6pt, stroke: 0.5pt + luma(180),\n  [*%s Field*], [*Type*], [*Byte Offset*],\n", typst_escape(name))
			body := plain_text(n.children[:], context.temp_allocator)
			for raw_line in strings.split_lines_iterator(&body) {
				line := strings.trim_space(raw_line)
				if line == "" || strings.has_prefix(line, "//") {
					continue
				}
				colon := strings.index_byte(line, ':')
				at := strings.index_byte(line, '@')
				if colon >= 0 && at > colon {
					fmt.sbprintf(b, "  [`%s`], [`%s`], [`+%s`],\n",
						strings.trim_space(line[:colon]),
						strings.trim_space(line[colon + 1:at]),
						strings.trim_space(line[at + 1:]))
				}
			}
			strings.write_string(b, ")\n")
		case "bitflags":
			fmt.sbprintf(b, "\n```c\n// bitflags %s\n%s\n```\n", n.args, strings.trim_space(plain_text(n.children[:], context.temp_allocator)))
		case "fn":
			doc := strings.trim_space(plain_text(n.children[:], context.temp_allocator))
			fmt.sbprintf(b, "\n- `%s`", strings.trim_space(n.args))
			if doc != "" {
				fmt.sbprintf(b, " — %s", typst_escape(doc))
			}
			strings.write_byte(b, '\n')
		case "pic":
			// Clean typographic box-and-arrow block for print without external packages
			strings.write_string(b, "\n#block(inset: 8pt, stroke: 0.5pt + luma(180), radius: 3pt)[\n")
			rest := strings.trim_space(plain_text(n.children[:], context.temp_allocator))
			for line in strings.split_lines_iterator(&rest) {
				t := strings.trim_space(line)
				if t == "" || strings.has_prefix(t, "//") {
					continue
				}
				if arrow := strings.index(t, "->"); arrow >= 0 {
					lhs := strings.trim_space(t[:arrow])
					rhs_all := strings.trim_space(t[arrow + 2:])
					label := ""
					rhs := rhs_all
					if colon := strings.index_byte(rhs_all, ':'); colon >= 0 {
						rhs = strings.trim_space(rhs_all[:colon])
						label = strings.trim_space(rhs_all[colon + 1:])
					}
					if label != "" {
						fmt.sbprintf(b, "  #box(stroke: 0.5pt, inset: 4pt)[%s] $-->$ #text(size: 8pt)[(%s)] $-->$ #box(stroke: 0.5pt, inset: 4pt)[%s] \\\n",
							typst_escape(lhs), typst_escape(label), typst_escape(rhs))
					} else {
						fmt.sbprintf(b, "  #box(stroke: 0.5pt, inset: 4pt)[%s] $-->$ #box(stroke: 0.5pt, inset: 4pt)[%s] \\\n",
							typst_escape(lhs), typst_escape(rhs))
					}
				}
			}
			strings.write_string(b, "]\n")
		case "code":
			lang := strings.trim_space(n.args)
			fmt.sbprintf(b, "\n```%s\n%s\n```\n", lang, strings.trim_space(plain_text(n.children[:], context.temp_allocator)))
		case "source":
			fmt.sbprintf(b, "\n#link(\"%s\")[%s]\n", n.args, typst_escape(plain_text(n.children[:], context.temp_allocator)))
		case "note":
			fmt.sbprintf(b, "\n#block(inset: 8pt, fill: luma(242), radius: 2pt)[*Note:* %s]\n",
				typst_escape(strings.trim_space(plain_text(n.children[:], context.temp_allocator))))
		case:
			emit_typst_nodes(b, n.children[:])
		}
	}
}

emit_typst :: proc(r: ^Resolved, allocator := context.allocator) -> string {
	b: strings.Builder
	strings.builder_init(&b, allocator)
	strings.write_string(&b, "#set page(paper: \"us-letter\", margin: 1in)\n")
	strings.write_string(&b, "#set text(font: \"Inter\", size: 10.5pt)\n")
	emit_typst_nodes(&b, r.nodes[:])
	return strings.to_string(b)
}

emit_graph :: proc(r: ^Resolved, allocator := context.allocator) -> string {
	b: strings.Builder
	strings.builder_init(&b, allocator)
	strings.write_string(&b, "Xanadu provenance map:\n")
	for id in r.order {
		a := r.anchors[id]
		fmt.sbprintf(&b, "  @def[%s] (%s:%d)\n", id, a.span.file, a.span.line)
		if len(a.backlinks) == 0 {
			strings.write_string(&b, "    (no transclusions)\n")
		} else {
			for bl in a.backlinks {
				verb := "referenced" if bl.kind == .Ref else "transcluded"
				fmt.sbprintf(&b, "    <- %s at %s:%d\n", verb, bl.span.file, bl.span.line)
			}
		}
	}
	return strings.to_string(b)
}
