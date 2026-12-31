// The compiler resolves names but does not say which references are calls.
// Keep byte offsets here so they join directly to -export-semantics.
package main

import "core:encoding/json"
import "core:fmt"
import "core:odin/ast"
import "core:odin/parser"
import "core:odin/tokenizer"
import "core:os"
import "core:strings"

Call :: struct {
	caller, callee, start, line: int,
	receiver: int,
	supplied: [dynamic]Binding,
}

Binding :: struct {
	argument, field, value: int,
	name: string,
}

Slot :: struct {
	owner, offset, index, type_offset: int,
}

Declaration :: struct {
	name, kind, visibility: string,
	line, offset: int,
}

Outline :: struct {
	name: string,
	needs_build: bool,
	declarations: [dynamic]Declaration,
	calls: [dynamic]Call,
	parameters, fields: [dynamic]Slot,
}

// Positional literals follow declaration order, including grouped names.
slots :: proc(out: ^[dynamic]Slot, owner: int, fields: ^ast.Field_List) {
	if fields == nil { return }
	index := 0
	for field in fields.list {
		if len(field.names) == 0 { index += 1; continue }
		for name in field.names {
			type_offset := identifier(field.type) if field.type != nil else -1
			append(out, Slot{owner, identifier(name), index, type_offset})
			index += 1
		}
	}
}

// Only bind directly supplied literals. A named argument can change
// the positional mapping, and a computed value may have many providers.
call_site :: proc(n: ^ast.Call_Expr, caller: int) -> Call {
	c := Call{caller=caller, callee=identifier(n.expr), start=n.pos.offset, line=n.pos.line, receiver=-1}
	if sel, ok := n.expr.derived.(^ast.Selector_Expr); ok {
		if id, direct := sel.expr.derived.(^ast.Ident); direct {
			c.receiver = id.pos.offset
		}
	}
	for arg, i in n.args {
		if _, named := arg.derived.(^ast.Field_Value); named { break }
		lit, ok := arg.derived.(^ast.Comp_Lit)
		if !ok { continue }
		for elem, j in lit.elems {
			b := Binding{argument = i, field = j, value = identifier(elem)}
			if field, named := elem.derived.(^ast.Field_Value); named {
				key, simple := field.field.derived.(^ast.Ident)
				if !simple { continue }
				b.name = key.name
				b.value = identifier(field.value)
			}
			if b.value >= 0 { append(&c.supplied, b) }
		}
	}
	return c
}

State :: struct {
	outline: Outline,
	caller: int,
	visibility: string,
}

visibility :: proc(attrs: []^ast.Attribute, inherited: string) -> string {
	for attr in attrs {
		for elem in attr.elems {
			if name, ok := elem.derived.(^ast.Ident); ok && name.name == "private" {
				return "internal"
			}
			if pair, ok := elem.derived.(^ast.Field_Value); ok {
				name, named := pair.field.derived.(^ast.Ident)
				value, literal := pair.value.derived.(^ast.Basic_Lit)
				if named && literal && name.name == "private" {
					return "private" if value.tok.text == `"file"` else "internal"
				}
			}
		}
	}
	return inherited
}

declare :: proc(s: ^State, n: ^ast.Value_Decl) {
	id, ok := n.names[0].derived.(^ast.Ident)
	if !ok || id.name == "_" { return }
	kind: string
	#partial switch _ in n.values[0].derived {
	case ^ast.Proc_Lit: kind = "function"
	case ^ast.Struct_Type, ^ast.Enum_Type, ^ast.Union_Type, ^ast.Distinct_Type, ^ast.Bit_Set_Type, ^ast.Bit_Field_Type, ^ast.Proc_Type:
		kind = "type"
	case: return
	}
	append(&s.outline.declarations, Declaration{id.name, kind, visibility(n.attributes[:], s.visibility), id.pos.line, id.pos.offset})
}

identifier :: proc(expr: ^ast.Expr) -> int {
	#partial switch e in expr.derived {
	case ^ast.Ident: return e.pos.offset
	case ^ast.Selector_Expr: return e.field.pos.offset
	case ^ast.Paren_Expr: return identifier(e.expr)
	case: return -1
	}
}

visit :: proc(visitor: ^ast.Visitor, node: ^ast.Node) -> ^ast.Visitor {
	if node == nil { return nil }
	s := (^State)(visitor.data)
	#partial switch n in node.derived {
	case ^ast.Import_Decl:
		path := strings.trim(n.relpath.text, "`\"")
		if strings.has_prefix(path, "direct:") || path == "engine:runtime" {
			s.outline.needs_build = true
		}
	case ^ast.Foreign_Block_Decl:
		old := s.visibility
		s.visibility = visibility(n.attributes[:], old)
		if n.body != nil { ast.walk(visitor, n.body) }
		s.visibility = old
		return nil
	case ^ast.Value_Decl:
		if len(n.names) == 1 && len(n.values) == 1 {
			if s.caller < 0 { declare(s, n) }
			if record, ok := n.values[0].derived.(^ast.Struct_Type); ok {
				slots(&s.outline.fields, identifier(n.names[0]), record.fields)
			}
			if lit, ok := n.values[0].derived.(^ast.Proc_Lit); ok {
				old := s.caller
				s.caller = identifier(n.names[0])
				slots(&s.outline.parameters, s.caller, lit.type.params)
				if lit.body != nil { ast.walk(visitor, lit.body) }
				s.caller = old
				return nil
			}
		}
	case ^ast.Proc_Lit:
		// Anonymous functions don't inherit the enclosing function's identity.
		return nil
	case ^ast.Call_Expr:
		if s.caller >= 0 {
			append(&s.outline.calls, call_site(n, s.caller))
		}
	}
	return visitor
}

main :: proc() {
	paths, err := os.read_entire_file(os.args[1], context.allocator)
	if err != nil { os.exit(1) }
	defer delete(paths)
	files: []string
	if json.unmarshal(paths, &files) != nil { os.exit(1) }
	for path in files {
		context.allocator = context.temp_allocator
		defer free_all(context.temp_allocator)
		data, read_err := os.read_entire_file(path, context.allocator)
		if read_err != nil { fmt.eprintln(path, read_err); os.exit(1) }
		file := ast.File{src = string(data), fullpath = path}
		p := parser.Parser{flags = {.Optional_Semicolons}}
		p.err = proc(pos: tokenizer.Pos, format: string, args: ..any) {
			fmt.eprintf("%s(%d:%d) ", pos.file, pos.line, pos.column)
			fmt.eprintf(format, ..args)
			fmt.eprintln()
		}
		if !parser.parse_file(&p, &file) || file.syntax_error_count != 0 { os.exit(1) }
		state := State{caller = -1, visibility = "public", outline = {name = file.pkg_name}}
		visitor := ast.Visitor{visit = visit, data = &state}
		for decl in file.decls { ast.walk(&visitor, decl) }
		line, json_err := json.marshal(state.outline)
		if json_err != nil { os.exit(1) }
		fmt.println(string(line))
	}
}
