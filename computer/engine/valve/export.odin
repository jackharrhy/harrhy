// Valve 220 serializes planes from the same solved cells as the room
// compiler. In particular a cutter contributes no solid of its own.
package valve

import "core:fmt"
import "core:math"
import "core:strings"
import "../../core/kv3"
import "../solid"
import "../source"

Export :: struct {
	text, err: string,
	world, illusionary, entities: int,
	warnings: []string,
}

@(private)
clean :: proc(s: string) -> string {
	if !strings.contains_any(s,"\"\r\n") { return s }
	buf := make([]byte,len(s))
	copy(buf,s)
	for &c in buf {
		if c == '"' { c = '\'' }
		if c == '\r' || c == '\n' { c = ' ' }
	}
	return string(buf)
}

@(private)
property :: proc(n: kv3.Node) -> string {
	v := n.value.vector
	switch n.kind {
	case .Bool: return "true" if n.value.integer != 0 else "false"
	case .Int: return fmt.aprintf("%d",n.value.integer)
	case .String, .Asset: return clean(n.value.text.x)
	case .Float: return fmt.aprintf("%g",v.x)
	case .Vec2: return fmt.aprintf("%g %g",v.x,v.y)
	case .Vec3, .Color: return fmt.aprintf("%g %g %g",v.x,v.y,v.z)
	case .Null, .Object, .Array: return ""
	}
	return ""
}

@(private)
start :: proc(out: ^strings.Builder, classname: string, pos: Point) {
	fmt.sbprintf(out,"{{\n\"classname\" \"%s\"\n\"origin\" \"%.4f %.4f %.4f\"\n",
	             clean(classname),pos.x,pos.y,pos.z)
}

@(private)
entity :: proc(out: ^strings.Builder,d: kv3.Document,scale: f64, warnings: ^[dynamic]string) -> string {
	pos,ok := source.vector(d,"pos")
	switch kv3.text(d,0,"kind") {
	case "spawn":
		if !ok { pos.y = 1 }
		start(out,"info_player_start",external(pos,scale))
		fmt.sbprintf(out,"\"angle\" \"%.4f\"\n",yaw(source.number(d,"yaw",0)))
	case "light":
		if !ok { pos.y = 2 }
		start(out,"light",external(pos,scale))
		fmt.sbprintf(out,"\"light\" \"%.0f\"\n",math.round(source.number(d,"energy",2)*150))
		if i := kv3.get(d,0,"color"); i >= 0 && d[i].kind == .Color {
			v := d[i].value.vector
			fmt.sbprintf(out,"\"_color\" \"%.4f %.4f %.4f\"\n",v.x,v.y,v.z)
		}
	case "ent":
		start(out,kv3.text(d,0,"entity_def","info_null"),external(pos,scale))
		if rot,found := source.vector(d,"rot"); found && abs(rot.y)>1e-4 {
			fmt.sbprintf(out,"\"angle\" \"%.4f\"\n",rot.y)
		}
		if at := kv3.get(d,0,"params"); at >= 0 && d[at].kind == .Object {
			for i := at+1; i < d[at].next; i = d[i].next {
				if value := property(d[i]); value != "" {
					fmt.sbprintf(out,"\"%s\" \"%s\"\n",clean(d[i].key),value)
				}
			}
		}
		children := inputs(d)
		if len(children) > 0 {
			plan := solid.solve(children,nil,-1,false,false)
			if plan.err != "" { return plan.err }
			for &item,i in plan.items {
				if item.shape.kind == .Cut { continue }
				if item.shape.kind == .None { skipped(warnings,children[i].doc); continue }
				write_cells(out,children[i].doc,&item.shape,pos,scale)
			}
		}
	}
	strings.write_string(out,"}\n")
	return ""
}

@(private)
skipped :: proc(warnings: ^[dynamic]string,d: kv3.Document) {
	append(warnings,fmt.aprintf("brush #%d (%s): no Valve 220 solid",source.integer(d,"id",0),kv3.text(d,0,"kind")))
}

@(private)
inputs :: proc(doc: kv3.Document) -> []solid.Input {
	brushes := source.elements(doc,"brushes")
	src := make([]solid.Input,len(brushes))
	for d,i in brushes { src[i].doc = d }
	return src
}

write :: proc(doc: kv3.Document,scale: f64) -> (result: Export) {
	if at := kv3.get(doc,0,"brushes"); at < 0 || doc[at].kind != .Array {
		return {err="missing 'brushes' array in .fmap"}
	}
	src := inputs(doc)
	plan := solid.solve(src,nil,-1,false,false)
	if plan.err != "" { return {err=plan.err} }
	world,detail,entities: strings.Builder
	warnings: [dynamic]string
	strings.write_string(&world,"// Game: Generic\n// Format: Valve\n{\n\"classname\" \"worldspawn\"\n")
	for &item,i in plan.items {
		d := src[i].doc
		if item.shape.kind == .Cut {
			if len(item.shape.cells) == 0 { skipped(&warnings,d) }
			continue
		}
		switch kv3.text(d,0,"kind") {
		case "spawn","light","ent":
			if err := entity(&entities,d,scale,&warnings); err != "" { return {err=err} }
			result.entities += 1
		case:
			if item.shape.kind == .None { skipped(&warnings,d); continue }
			if source.flag(d,"solid",true) {
				result.world += write_cells(&world,d,&item.shape,{},scale)
			} else {
				result.illusionary += write_cells(&detail,d,&item.shape,{},scale)
			}
		}
	}
	strings.write_string(&world,"}\n")
	if result.illusionary > 0 {
		strings.write_string(&world,"{\n\"classname\" \"func_illusionary\"\n")
		strings.write_string(&world,strings.to_string(detail))
		strings.write_string(&world,"}\n")
	}
	strings.write_string(&world,strings.to_string(entities))
	result.text,result.warnings = strings.to_string(world),warnings[:]
	return
}
