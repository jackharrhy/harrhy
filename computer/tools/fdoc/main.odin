// CLI tool for compiling .fdoc literate specifications into Typst, C headers,
// Odin bindings, Markdown, or a Xanadu provenance graph.
//
// Usage:
//   odin run tools/fdoc -- docs/00-control-plane.fdoc --graph
//   odin run tools/fdoc -- docs/00-control-plane.fdoc --typst target/fdoc/spec.typ --c-header target/fdoc/spec.h --odin target/fdoc/spec.odin --md target/fdoc/spec.md
package main

import "core:fmt"
import "core:os"
import fdoc "../../shared/fdoc"

usage :: proc() {
	fmt.eprintln("usage: fdoc <input.fdoc> [--json out.json] [--pdf out.pdf] [--font path.ttf] [--typst out.typ] [--c-header out.h] [--odin out.odin] [--md out.md] [--graph]")
}

write_out :: proc(path, content: string) -> bool {
	if err := os.write_entire_file(path, transmute([]u8)content); err != nil {
		fmt.eprintfln("fdoc: failed writing %s: %v", path, err)
		return false
	}
	fmt.printfln("wrote %s (%d bytes)", path, len(content))
	return true
}

main :: proc() {
	args := os.args[1:]
	if len(args) == 0 {
		usage()
		os.exit(1)
	}

	input_path := ""
	json_out := ""
	pdf_out := ""
	font_path := "data/fonts/inter/Inter-Regular.ttf"
	typst_out := ""
	c_out := ""
	odin_out := ""
	md_out := ""
	show_graph := false

	for i := 0; i < len(args); i += 1 {
		a := args[i]
		switch a {
		case "--json":
			if i + 1 >= len(args) { usage(); os.exit(1) }
			i += 1; json_out = args[i]
		case "--pdf":
			if i + 1 >= len(args) { usage(); os.exit(1) }
			i += 1; pdf_out = args[i]
		case "--font":
			if i + 1 >= len(args) { usage(); os.exit(1) }
			i += 1; font_path = args[i]
		case "--typst":
			if i + 1 >= len(args) { usage(); os.exit(1) }
			i += 1; typst_out = args[i]
		case "--c-header":
			if i + 1 >= len(args) { usage(); os.exit(1) }
			i += 1; c_out = args[i]
		case "--odin":
			if i + 1 >= len(args) { usage(); os.exit(1) }
			i += 1; odin_out = args[i]
		case "--md":
			if i + 1 >= len(args) { usage(); os.exit(1) }
			i += 1; md_out = args[i]
		case "--graph":
			show_graph = true
		case "-h", "--help":
			usage()
			os.exit(0)
		case:
			if input_path == "" {
				input_path = a
			} else {
				fmt.eprintfln("fdoc: unexpected argument '%s'", a)
				os.exit(1)
			}
		}
	}

	if input_path == "" {
		usage()
		os.exit(1)
	}

	doc, sources, parse_errs := fdoc.parse_file_with_includes(input_path)
	defer fdoc.destroy_document(&doc)
	defer fdoc.destroy_sources(&sources)
	defer delete(parse_errs)

	res := fdoc.resolve(&doc)
	defer fdoc.destroy_resolved(&res)

	has_err := false
	for e in parse_errs {
		fmt.eprintfln("%s:%d:%d: parse error: %s", e.span.file, e.span.line, e.span.col, e.message)
		has_err = true
	}
	for e in res.errors {
		fmt.eprintfln("%s:%d:%d: resolve error: %s", e.span.file, e.span.line, e.span.col, e.message)
		has_err = true
	}
	if has_err {
		os.exit(1)
	}

	if show_graph || (json_out == "" && pdf_out == "" && typst_out == "" && c_out == "" && odin_out == "" && md_out == "") {
		g := fdoc.emit_graph(&res)
		defer delete(g)
		fmt.print(g)
	}
	if json_out != "" {
		s := fdoc.emit_json(&res)
		defer delete(s)
		if !write_out(json_out, s) { os.exit(1) }
	}
	if pdf_out != "" {
		ttf_bytes, ttf_err := os.read_entire_file(font_path, context.allocator)
		defer if ttf_err == nil { delete(ttf_bytes) }
		metrics: fdoc.Font_Metrics
		has_font := false
		if ttf_err == nil {
			metrics, has_font = fdoc.init_font_metrics(ttf_bytes)
		}
		layout := fdoc.layout_document(&res, &metrics if has_font else nil)
		defer fdoc.destroy_layout(&layout)
		pdf_bytes := fdoc.emit_pdf(&layout, &metrics if has_font else nil, ttf_bytes if has_font else nil)
		defer delete(pdf_bytes)
		if err := os.write_entire_file(pdf_out, pdf_bytes); err != nil {
			fmt.eprintfln("fdoc: failed writing %s: %v", pdf_out, err)
			os.exit(1)
		}
		fmt.printfln("wrote %s (%d bytes, %d pages, font=%s)", pdf_out, len(pdf_bytes), len(layout.pages), font_path if has_font else "Helvetica")
	}
	if typst_out != "" {
		s := fdoc.emit_typst(&res)
		defer delete(s)
		if !write_out(typst_out, s) { os.exit(1) }
	}
	if c_out != "" {
		s := fdoc.emit_c_header(&res, "COMPUTERJACK_CONTROL_H")
		defer delete(s)
		if !write_out(c_out, s) { os.exit(1) }
	}
	if odin_out != "" {
		s := fdoc.emit_odin(&res, "control_spec")
		defer delete(s)
		if !write_out(odin_out, s) { os.exit(1) }
	}
	if md_out != "" {
		s := fdoc.emit_markdown(&res)
		defer delete(s)
		if !write_out(md_out, s) { os.exit(1) }
	}
}
