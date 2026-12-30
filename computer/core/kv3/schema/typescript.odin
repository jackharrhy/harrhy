package schema

import "core:fmt"
import "core:strings"
import ".."

Input :: struct {
	label, source: string,
}

// Nested array/map expressions are strings in a schema. Peel the wrappers
// iteratively so their nesting never determines the size of the call stack.
type_expr :: proc(ty: string) -> string {
	t := ty
	wrappers: [dynamic]bool
	for {
		if elem, ok := inner(t, "array<"); ok {
			append(&wrappers, true)
			t = elem
		} else if value, matched := inner(t, "map<"); matched {
			append(&wrappers, false)
			t = value
		} else {
			break
		}
	}
	switch t {
	case "int", "float", "number": t = "number"
	case "bool": t = "boolean"
	case "any": t = "unknown"
	case "vec2": t = "[number, number]"
	case "vec3": t = "[number, number, number]"
	case "color": t = "[number, number, number, number]"
	case "array": t = "unknown[]"
	case "object": t = "Record<string, unknown>"
	case: if _, ok := inner(t, "ref<"); ok { t = "string" }
	}
	spaces := strings.contains(t, " ")
	b := strings.builder_make()
	last_map := -1
	for array, i in wrappers {
		if !array { last_map = i }
	}
	for array, i in wrappers {
		if !array {
			strings.write_string(&b, "Record<string, ")
		} else if spaces || i < last_map {
			strings.write_string(&b, "Array<")
		}
	}
	strings.write_string(&b, t)
	for i := len(wrappers)-1; i >= 0; i -= 1 {
		strings.write_string(&b, "[]" if wrappers[i] && !spaces && i > last_map else ">")
	}
	return strings.to_string(b)
}

literals :: proc(out: ^strings.Builder, d: kv3.Document, i: int) -> string {
	if d[i].count == 0 { strings.write_string(out, "never") }
	for j := i+1; j < d[i].next; j = d[j].next {
		if j > i+1 { strings.write_string(out, " | ") }
		#partial switch d[j].kind {
		case .Int: fmt.sbprintf(out, "%d", d[j].value.integer)
		case .String: fmt.sbprintf(out, "'%s'", d[j].value.text[0])
		case: return fmt.aprintf("unsupported enum literal of type %s", kv3.kind_name(d[j].kind))
		}
	}
	return ""
}

emit_fields :: proc(out: ^strings.Builder, d: kv3.Document, fields: int, indent: string) -> string {
	for i := fields+1; i < d[fields].next; i = d[i].next {
		opt := "" if kv3.flag(d, i, "required") else "?"
		fmt.sbprintf(out, "%s%s%s: ", indent, d[i].key, opt)
		if s, ok := kv3.as_string(d, i); ok {
			strings.write_string(out, type_expr(s))
		} else if values := enum_list(d, i); values >= 0 {
			if err := literals(out, d, values); err != "" { return err }
		} else {
			strings.write_string(out, type_expr(kv3.text(d, i, "type", "unknown")))
		}
		if kv3.flag(d, i, "nullable") { strings.write_string(out, " | null") }
		strings.write_string(out, ";\n")
	}
	return ""
}

emit_type :: proc(out: ^strings.Builder, d: kv3.Document, i: int) -> string {
	name := d[i].key
	if desc, ok := kv3.as_string(d, kv3.get(d, i, "doc")); ok {
		fmt.sbprintf(out, "/** %s */\n", desc)
	}
	if values := enum_list(d, i); values >= 0 {
		fmt.sbprintf(out, "export type %s = ", name)
		if err := literals(out, d, values); err != "" { return err }
		strings.write_string(out, ";\n")
		return ""
	}
	tag, tagged := kv3.as_string(d, kv3.get(d, i, "tag"))
	variants := kv3.get(d, i, "variants")
	if tagged && variants >= 0 && d[variants].kind == .Object {
		fmt.sbprintf(out, "export type %s =", name)
		for j := variants+1; j < d[variants].next; j = d[j].next {
			if d[j].kind != .Object || d[j].count == 0 {
				fmt.sbprintf(out, "\n  | {{ %s: '%s' }}", tag, d[j].key)
			} else {
				fmt.sbprintf(out, "\n  | {{\n      %s: '%s';\n", tag, d[j].key)
				if err := emit_fields(out, d, j, "      "); err != "" { return err }
				strings.write_string(out, "    }")
			}
		}
		strings.write_string(out, ";\n")
		return ""
	}
	if fields := kv3.get(d, i, "fields"); fields >= 0 && d[fields].kind == .Object {
		fmt.sbprintf(out, "export interface %s {{\n", name)
		if err := emit_fields(out, d, fields, "  "); err != "" { return err }
		strings.write_string(out, "}\n")
		return ""
	}
	return fmt.aprintf("TypeDef '%s' must define 'fields', 'enum', or 'tag'+'variants'", name)
}

typescript :: proc(inputs: []Input) -> (output, failure: string) {
	b := strings.builder_make()
	strings.write_string(&b, "// AUTO-GENERATED from .fschema files. DO NOT EDIT BY HAND.\n// Sources: ")
	for input, i in inputs {
		if i > 0 { strings.write_string(&b, ", ") }
		strings.write_string(&b, input.label)
	}
	strings.write_string(&b, "\n// Regenerate via: footbag export ts ...\n\n")
	emitted: map[string]bool
	for input in inputs {
		d, err := kv3.parse(input.source)
		if err.line != 0 {
			return "", fmt.aprintf("failed to parse schema '%s': %d:%d: %s", input.label, err.line, err.col, err.message)
		}
		types := kv3.get(d, 0, "types")
		if types < 0 || d[types].kind != .Object {
			return "", fmt.aprintf("schema '%s' missing top-level 'types' object", input.label)
		}
		fmt.sbprintf(&b, "// --- %s ---\n", input.label)
		for i := types+1; i < d[types].next; i = d[i].next {
			if emitted[d[i].key] { continue }
			emitted[d[i].key] = true
			if e := emit_type(&b, d, i); e != "" { return "", e }
			strings.write_byte(&b, '\n')
		}
	}
	return strings.to_string(b), ""
}
