// Definition lookup and diagnostics are shared by project and map checks.
package inspection

import "core:fmt"
import "core:strings"
import "../../core/kv3"
import "../source"
import "../material"

Definition :: struct {
	file: string,
	doc: kv3.Document,
	generator: bool,
}

@(private)
accepts :: proc(expected: string, k: kv3.Kind) -> bool {
	switch expected {
	case "float": return k == .Float || k == .Int
	case "string": return k == .String || k == .Asset
	case "color": return k == .Color || k == .String
	case "bool","int","vec2","vec3": return expected == kv3.kind_name(k)
	}
	return true
}

@(private)
parameters :: proc(s: ^State, defs: []Definition) {
	if len(defs) == 0 { return }
	entities,generators: map[string]kv3.Document
	for &def in defs {
		id := kv3.text(def.doc,0,"id",def.file)
		if id == "" { continue }
		if def.generator { generators[id] = def.doc }
		else { entities[id] = def.doc }
	}
	for b,i in s.brushes {
		if kv3.text(b,0,"kind") != "ent" { continue }
		id := kv3.text(b,0,"entity_def")
		schema,found := entities[id]
		params := kv3.get(b,0,"params")
		if !found || params < 0 || b[params].kind != .Object { continue }
		fallback := generators[kv3.text(b,0,"generator")]
		s.at = i
		for j := params+1; j < b[params].next; j = b[j].next {
			name := b[j].key
			rule := schema
			k := kv3.get(rule,kv3.get(rule,0,"params"),name)
			if k < 0 {
				rule = fallback
				k = kv3.get(rule,kv3.get(rule,0,"params"),name)
			}
			if k < 0 {
				issue(s,fmt.aprintf("params.%s",name),fmt.aprintf("unknown param '%s' on entity '%s'",name,id),true)
				continue
			}
			expected := strings.to_lower(kv3.text(rule,k,"type","any"))
			if !accepts(expected,b[j].kind) {
				msg := fmt.aprintf("entity '%s' param '%s' expects %s, got %s",id,name,expected,kv3.kind_name(b[j].kind))
				issue(s,fmt.aprintf("params.%s",name),msg)
			}
		}
	}
}

Alias :: struct { name,key: string }

// Every local non-tool material needs a visible example. File lookup and
// overlay precedence are supplied by the caller.
showcase :: proc(zoo,schema: kv3.Document, keys: []Alias, local: []Definition) -> []Issue {
	a := kv3.get(zoo,0,"brushes")
	if a < 0 || zoo[a].kind != .Array {
		result := make([]Issue,1)
		result[0] = {id=-1,field="brushes",message="[ZOO007] missing or invalid dev_zoo showcase"}
		return result
	}
	resolved: map[string]string
	for k in keys { resolved[k.name] = k.key }
	shown: map[string]bool
	for b in source.elements(zoo,"brushes") {
		kind := kv3.text(b,0,"kind")
		if !source.solid_kind(kind) {
			switch kind {
			case "convex","terrain","ribbon","scatter","csg_mesh","surf_curve":
			case: continue
			}
		}
		for ref in material.references(b) {
			name := material.key(material.normalize(ref))
			if key,ok := resolved[name]; ok { shown[key] = true }
		}
	}
	roles: map[string]bool
	rule := kv3.get(schema,kv3.get(schema,0,"types"),"MaterialRole")
	list := kv3.get(schema,rule,"enum")
	if list >= 0 && schema[list].kind == .Array {
		for i := list+1; i < schema[list].next; i = schema[i].next {
			if v,ok := kv3.as_string(schema,i); ok { roles[v] = true }
		}
	}
	problems: [dynamic]Issue
	for &entry,i in local {
		values := source.elements(entry.doc,"roles")
		tool,valid := false,len(values) > 0
		for role in values {
			v,ok := kv3.as_string(role,0)
			tool ||= v == "tool"
			valid &&= ok && role[0].kind == .String && v in roles
		}
		field,reason: string
		if !valid || (tool && len(values) != 1) {
			field,reason = "roles","must declare valid material roles (tool is exclusive)"
		} else if !tool && entry.file not_in shown {
			field,reason = "dev_zoo","is missing from the dev_zoo showcase"
		} else { continue }
		append(&problems,Issue{id=i64(i),field=field,message=fmt.aprintf("[ZOO007] material '%s' %s",entry.file,reason)})
	}
	return problems[:]
}
