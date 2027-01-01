// Recursive @include[path.fdoc] loader with cycle detection and relative path
// resolution. Every included node keeps its real source file and line span.
package fdoc

import "core:fmt"
import "core:os"
import "core:path/filepath"
import "core:strings"

Loaded_Sources :: struct {
	buffers: [dynamic]string,
	paths:   [dynamic]string,
}

destroy_sources :: proc(s: ^Loaded_Sources) {
	for b in s.buffers {
		delete(b)
	}
	for p in s.paths {
		delete(p)
	}
	delete(s.buffers)
	delete(s.paths)
}

@(private)
own_path :: proc(sources: ^Loaded_Sources, path: string) -> string {
	// replace_all borrows its input when there are no backslashes.
	norm, allocated := strings.replace_all(path, "\\", "/")
	if !allocated { norm = strings.clone(path) }
	append(&sources.paths, norm)
	return norm
}

@(private)
expand_includes :: proc(
	nodes: []Node,
	base_dir: string,
	active: ^[dynamic]string,
	sources: ^Loaded_Sources,
	errors: ^[dynamic]Parse_Error,
	out: ^[dynamic]Node,
) {
	for n in nodes {
		if n.kind == .Tag && n.name == "include" {
			rel := strings.trim_space(n.args)
			if rel == "" {
				append(errors, Parse_Error{span = n.span, message = "@include requires a file path"})
				continue
			}
			joined, _ := filepath.join({base_dir, rel}, context.temp_allocator)
			full_path, _ := filepath.clean(joined, context.temp_allocator)
			norm := own_path(sources, full_path)

			cyclic := false
			for seen in active^ {
				if seen == norm {
					append(errors, Parse_Error{span = n.span, message = fmt.tprintf("cyclic @include for '%s'", norm)})
					cyclic = true
					break
				}
			}
			if cyclic {
				continue
			}

			raw, read_err := os.read_entire_file(full_path, context.allocator)
			if read_err != nil {
				append(errors, Parse_Error{span = n.span, message = fmt.tprintf("failed to @include '%s': %v", rel, read_err)})
				continue
			}
			src := string(raw)
			append(&sources.buffers, src)

			sub_doc, sub_errs := parse(norm, src)
			for e in sub_errs {
				append(errors, e)
			}
			delete(sub_errs)

			sub_dir := filepath.dir(full_path)
			append(active, norm)
			expand_includes(sub_doc.nodes[:], sub_dir, active, sources, errors, out)
			pop(active)
			destroy_document(&sub_doc)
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
			expand_includes(n.children[:], base_dir, active, sources, errors, &cloned.children)
		}
		append(out, cloned)
	}
}

parse_file_with_includes :: proc(entry_path: string) -> (doc: Document, sources: Loaded_Sources, errors: [dynamic]Parse_Error) {
	cleaned, _ := filepath.clean(entry_path, context.temp_allocator)
	norm := own_path(&sources, cleaned)

	raw, read_err := os.read_entire_file(entry_path, context.allocator)
	if read_err != nil {
		append(&errors, Parse_Error{
			span    = Span{file = norm, line = 1, col = 1},
			message = fmt.tprintf("failed reading '%s': %v", entry_path, read_err),
		})
		return doc, sources, errors
	}
	src := string(raw)
	append(&sources.buffers, src)

	root_doc, root_errs := parse(norm, src)
	defer destroy_document(&root_doc)
	for e in root_errs {
		append(&errors, e)
	}
	delete(root_errs)

	active: [dynamic]string
	defer delete(active)
	append(&active, norm)

	base_dir := filepath.dir(entry_path)
	out_nodes: [dynamic]Node
	expand_includes(root_doc.nodes[:], base_dir, &active, &sources, &errors, &out_nodes)
	doc = Document{file = norm, nodes = out_nodes}
	return doc, sources, errors
}
