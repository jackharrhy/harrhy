package fdoc

import "core:fmt"
import "core:strings"

Edge :: struct {
	lhs, rhs, label: string,
	reply: bool,
}

@(private)
resolve_diagram :: proc(r: ^Resolved, n: ^Node) {
	for c in n.children {
		body := c.text
		for raw in strings.split_lines_iterator(&body) {
			line := strings.trim_space(raw)
			if line == "" || strings.has_prefix(line, "//") { continue }
			path, _, label := strings.partition(line, ":")
			src, arrow, dst := strings.partition(path, "-->")
			reply := arrow != ""
			if !reply { src, arrow, dst = strings.partition(path, "->") }
			e := Edge{strings.trim_space(src), strings.trim_space(dst), strings.trim_space(label), reply}
			if e.lhs == "" || e.rhs == "" || strings.contains(e.rhs, "->") || n.name == "sequence" && e.label == "" {
				append(&r.errors, Parse_Error{span = n.span, message = fmt.tprintf("expected sender -> receiver : label, got '%s'", line)})
				continue
			}
			append(&n.edges, e)
		}
	}
	if len(n.edges) == 0 {
		append(&r.errors, Parse_Error{span = n.span, message = "empty diagram"})
	}
}

@(private)
mermaid :: proc(n: Node) -> string {
	b: strings.Builder
	strings.builder_init(&b, context.temp_allocator)
	sequence := n.name == "sequence"
	strings.write_string(&b, "sequenceDiagram\n" if sequence else "flowchart LR\n")
	names: map[string]int
	defer delete(names)
	for e in n.edges {
		for name in ([2]string{e.lhs, e.rhs}) {
			if name in names { continue }
			id := len(names)
			names[name] = id
			if sequence {
				fmt.sbprintf(&b, "  participant n%d as %s\n", id, name)
			} else {
				fmt.sbprintf(&b, "  n%d[\"%s\"]\n", id, name)
			}
		}
	}
	for e in n.edges {
		a, z := names[e.lhs], names[e.rhs]
		if sequence {
			fmt.sbprintf(&b, "  n%d%sn%d: %s\n", a, "-->>" if e.reply else "->>", z, e.label)
		} else {
			fmt.sbprintf(&b, "  n%d %s", a, "-.->" if e.reply else "-->")
			if e.label != "" { fmt.sbprintf(&b, "|\"%s\"|", e.label) }
			fmt.sbprintf(&b, " n%d\n", z)
		}
	}
	return strings.to_string(b)
}
