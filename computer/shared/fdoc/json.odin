// Structured JSON IR emitter for .fdoc documents.
// Consumed by Remix 3 + @harrhy/ui on computer.harrhy.xyz/spec (and any other
// downstream doc or codegen consumer) so computer/ stays 100% web-free.
package fdoc

import "core:fmt"
import "core:strings"

@(private)
write_json_str :: proc(b: ^strings.Builder, s: string) {
	strings.write_byte(b, '"')
	for i := 0; i < len(s); i += 1 {
		ch := s[i]
		switch ch {
		case '"':
			strings.write_string(b, `\"`)
		case '\\':
			strings.write_string(b, `\\`)
		case '\n':
			strings.write_string(b, `\n`)
		case '\r':
			strings.write_string(b, `\r`)
		case '\t':
			strings.write_string(b, `\t`)
		case:
			if ch < 0x20 {
				fmt.sbprintf(b, `\u%04x`, ch)
			} else {
				strings.write_byte(b, ch)
			}
		}
	}
	strings.write_byte(b, '"')
}

@(private)
Toc_Entry :: struct {
	number: string,
	id:     string,
	title:  string,
	depth:  int,
}

@(private)
collect_toc :: proc(nodes: []Node, depth: int, counters: ^[dynamic]int, toc: ^[dynamic]Toc_Entry) {
	for n in nodes {
		if n.kind != .Tag {
			continue
		}
		if n.name == "section" {
			for len(counters^) < depth {
				append(counters, 0)
			}
			counters[depth - 1] += 1
			// Reset deeper counters
			for i := depth; i < len(counters^); i += 1 {
				counters[i] = 0
			}
			nb: strings.Builder
			strings.builder_init(&nb, context.temp_allocator)
			for i := 0; i < depth; i += 1 {
				if i > 0 {
					strings.write_byte(&nb, '.')
				}
				fmt.sbprintf(&nb, "%d", counters[i])
			}
			num := strings.clone(strings.to_string(nb), context.temp_allocator)
			slug, _ := strings.replace_all(num, ".", "-", context.temp_allocator)
			id := fmt.tprintf("sec-%s", slug)
			append(toc, Toc_Entry{
				number = num,
				id     = id,
				title  = strings.trim_space(n.args),
				depth  = depth,
			})
			collect_toc(n.children[:], depth + 1, counters, toc)
			continue
		}
		collect_toc(n.children[:], depth, counters, toc)
	}
}

@(private)
write_json_nodes :: proc(b: ^strings.Builder, nodes: []Node, sec_idx: ^int, toc: []Toc_Entry) {
	strings.write_byte(b, '[')
	for n, idx in nodes {
		if idx > 0 {
			strings.write_byte(b, ',')
		}
		strings.write_byte(b, '{')
		if n.kind == .Text {
			strings.write_string(b, `"kind":"text","text":`)
			write_json_str(b, n.text)
		} else {
			strings.write_string(b, `"kind":"tag","name":`)
			write_json_str(b, n.name)
			strings.write_string(b, `,"args":`)
			write_json_str(b, n.args)
			strings.write_string(b, `,"file":`)
			write_json_str(b, n.span.file)
			fmt.sbprintf(b, `,"line":%d`, n.span.line)
			if n.name == "section" && sec_idx^ < len(toc) {
				entry := toc[sec_idx^]
				sec_idx^ += 1
				strings.write_string(b, `,"sectionId":`)
				write_json_str(b, entry.id)
				strings.write_string(b, `,"sectionNumber":`)
				write_json_str(b, entry.number)
				fmt.sbprintf(b, `,"depth":%d`, entry.depth)
			}
			strings.write_string(b, `,"children":`)
			write_json_nodes(b, n.children[:], sec_idx, toc)
		}
		strings.write_byte(b, '}')
	}
	strings.write_byte(b, ']')
}

emit_json :: proc(r: ^Resolved, allocator := context.allocator) -> string {
	b: strings.Builder
	strings.builder_init(&b, allocator)

	toc: [dynamic]Toc_Entry
	defer delete(toc)
	counters: [dynamic]int
	defer delete(counters)
	collect_toc(r.nodes[:], 1, &counters, &toc)

	c_hdr := emit_c_header(r, "COMPUTERJACK_SPEC_H", context.temp_allocator)
	odin_src := emit_odin(r, "spec", context.temp_allocator)

	strings.write_string(&b, `{"title":`)
	write_json_str(&b, r.title)

	// Table of contents
	strings.write_string(&b, `,"toc":[`)
	for e, idx in toc {
		if idx > 0 { strings.write_byte(&b, ',') }
		strings.write_string(&b, `{"number":`)
		write_json_str(&b, e.number)
		strings.write_string(&b, `,"id":`)
		write_json_str(&b, e.id)
		strings.write_string(&b, `,"title":`)
		write_json_str(&b, e.title)
		fmt.sbprintf(&b, `,"depth":%d}`, e.depth)
	}
	strings.write_byte(&b, ']')

	// Xanadu anchors & provenance backlinks
	strings.write_string(&b, `,"anchors":[`)
	for id, idx in r.order {
		if idx > 0 { strings.write_byte(&b, ',') }
		a := r.anchors[id]
		strings.write_string(&b, `{"id":`)
		write_json_str(&b, a.id)
		strings.write_string(&b, `,"file":`)
		write_json_str(&b, a.span.file)
		fmt.sbprintf(&b, `,"line":%d,"backlinks":[`, a.span.line)
		for bl, bidx in a.backlinks {
			if bidx > 0 { strings.write_byte(&b, ',') }
			strings.write_string(&b, `{"kind":`)
			write_json_str(&b, "ref" if bl.kind == .Ref else "transclude")
			strings.write_string(&b, `,"file":`)
			write_json_str(&b, bl.span.file)
			fmt.sbprintf(&b, `,"line":%d}`, bl.span.line)
		}
		strings.write_string(&b, `]}`)
	}
	strings.write_byte(&b, ']')

	// Extracted ABI summary + generated bindings
	strings.write_string(&b, `,"abi":{"cHeader":`)
	write_json_str(&b, c_hdr)
	strings.write_string(&b, `,"odin":`)
	write_json_str(&b, odin_src)

	strings.write_string(&b, `,"structs":[`)
	for s, idx in r.structs {
		if idx > 0 { strings.write_byte(&b, ',') }
		strings.write_string(&b, `{"name":`)
		write_json_str(&b, s.name)
		fmt.sbprintf(&b, `,"align":%d,"size":%d,"anchor":`, s.align, s.size)
		write_json_str(&b, s.anchor_id)
		strings.write_string(&b, `,"doc":`)
		write_json_str(&b, s.doc)
		strings.write_string(&b, `,"fields":[`)
		for f, fidx in s.fields {
			if fidx > 0 { strings.write_byte(&b, ',') }
			strings.write_string(&b, `{"name":`)
			write_json_str(&b, f.name)
			strings.write_string(&b, `,"type":`)
			write_json_str(&b, f.ty)
			fmt.sbprintf(&b, `,"offset":%d}`, f.offset)
		}
		strings.write_string(&b, `]}`)
	}
	strings.write_string(&b, `],"bitflags":[`)
	for bf, idx in r.bitflags {
		if idx > 0 { strings.write_byte(&b, ',') }
		strings.write_string(&b, `{"name":`)
		write_json_str(&b, bf.name)
		strings.write_string(&b, `,"backing":`)
		write_json_str(&b, bf.backing)
		strings.write_string(&b, `,"anchor":`)
		write_json_str(&b, bf.anchor_id)
		strings.write_string(&b, `,"doc":`)
		write_json_str(&b, bf.doc)
		strings.write_string(&b, `,"items":[`)
		for it, iidx in bf.items {
			if iidx > 0 { strings.write_byte(&b, ',') }
			strings.write_string(&b, `{"name":`)
			write_json_str(&b, it.name)
			fmt.sbprintf(&b, `,"value":%d}`, it.value)
		}
		strings.write_string(&b, `]}`)
	}
	strings.write_string(&b, `],"fns":[`)
	for fn, idx in r.fns {
		if idx > 0 { strings.write_byte(&b, ',') }
		strings.write_string(&b, `{"name":`)
		write_json_str(&b, fn.name)
		strings.write_string(&b, `,"ret":`)
		write_json_str(&b, fn.ret)
		strings.write_string(&b, `,"anchor":`)
		write_json_str(&b, fn.anchor_id)
		strings.write_string(&b, `,"doc":`)
		write_json_str(&b, fn.doc)
		strings.write_string(&b, `,"params":[`)
		for p, pidx in fn.params {
			if pidx > 0 { strings.write_byte(&b, ',') }
			strings.write_string(&b, `{"name":`)
			write_json_str(&b, p.name)
			strings.write_string(&b, `,"type":`)
			write_json_str(&b, p.ty)
			strings.write_byte(&b, '}')
		}
		strings.write_string(&b, `]}`)
	}
	strings.write_string(&b, `]}`)

	// Full resolved node tree
	sec_idx := 0
	strings.write_string(&b, `,"nodes":`)
	write_json_nodes(&b, r.nodes[:], &sec_idx, toc[:])
	strings.write_byte(&b, '}')

	return strings.to_string(b)
}
