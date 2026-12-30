package material

import "core:strings"
import "../../core/kv3"

Meta :: struct {
	roles:               []string,
	metallic, roughness: f64,
	dev, valid:          bool,
}

// Map diagnostics use authored values before the shader quantizes them.
inspect :: proc(entries: []Entry, out: []Meta) {
	scratch := make([]kv3.Document, len(entries))
	for _, i in entries {
		chain, _, err := ancestry(entries, i, scratch)
		if err != "" { continue }
		m := Meta{roughness = 0.88, valid = true}
		roles, metal, rough := false, false, false
		index := i
		for d in chain {
			key := entries[index].key
			index = entries[index].parent
			a := kv3.get(d, 0, "roles")
			array := a >= 0 && d[a].kind == .Array
			editor := array && d[a].count == 1 && kv3.flag(d, kv3.get(d, 0, "render"), "edit_only")
			if editor {
				s, _ := kv3.as_string(d, a+1)
				editor = s == "tool"
			}
			m.dev = m.dev || strings.has_prefix(key[strings.last_index(key, "/")+1:], "dev_") ||
			        (kv3.text(d, 0, "surface") == "dev" && !editor)
			if !roles && array {
				values: [dynamic]string
				for j := a+1; j < d[a].next; j = d[j].next {
					if s, ok := kv3.as_string(d, j); ok { append(&values, s) }
				}
				m.roles, roles = values[:], true
			}
			p := kv3.get(d, 0, "pbr")
			if !metal {
				if value, ok := kv3.as_number(d, kv3.get(d, p, "metallic")); ok {
					m.metallic, metal = value, true
				}
			}
			if !rough {
				if value, ok := kv3.as_number(d, kv3.get(d, p, "roughness")); ok {
					m.roughness, rough = value, true
				}
			}
		}
		out[i] = m
	}
}
