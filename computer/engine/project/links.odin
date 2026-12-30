package project

import "core:strings"
import "../../core/kv3"
import "../../core/kv3/schema"

Link :: struct {
	field, kind, target: string,
}

// Authored files use both typed references and plain paths. Return only
// filesystem dependencies. The caller resolves them against its mounts.
links :: proc(doc: kv3.Document, material: bool) -> []Link {
	out: [dynamic]Link
	for ref in schema.references(doc, true) {
		node := &doc[ref.node]
		target := node.value.text[0]
		if node.kind == .Asset {
			kind := node.value.text[1]
			if kind == "res" || kind == "tex" { append(&out, Link{ref.path, kind, target}) }
			continue
		}
		target = strings.trim_space(target)
		if target == "" { continue }
		is_path := strings.has_prefix(target, "res://")
		switch node.key {
		case "shader", "device", "print", "part", "part_path", "gcode_path", "default_cart", "frozen_plot":
			is_path = true
		}
		if material && len(ref.path) == len("textures.")+len(node.key) && strings.has_prefix(ref.path, "textures.") {
			is_path = true
		}
		if is_path { append(&out, Link{ref.path, "", target}) }
	}
	return out[:]
}
