package panel

import "core:fmt"
import "../../core/kv3"
import "../source"

// Expand compound features once so the factory mesh and the tool planner
// see the same cuts. Leave the editable drawing and its labels intact.
@(private)
drawing :: proc(d: kv3.Document, uri: string, limits := Script_Limits) -> (kv3.Document,string) {
	list := kv3.get(d,0,"features")
	if list < 0 { return d,"" }
	compound := false
	for i := list+1; i < d[list].next; i = d[i].next {
		if kv3.text(d,i,"op") == "cross" { compound = true; break }
	}
	script := kv3.text(d,0,"gen_janet")
	if !compound && script == "" { return d,"" }
	b: kv3.Builder
	root := kv3.begin(&b,"",.Object)
	for i := 1; i < len(d); i = d[i].next {
		if i != list { kv3.put_tree(&b,d[i].key,d,i) }
	}
	features := kv3.begin(&b,"features",.Array)
	for i := list+1; i < d[list].next; i = d[i].next {
		if kv3.text(d,i,"op") != "cross" { kv3.put_tree(&b,"",d,i); continue }
		span := source.number(d,"span_mm",0,i)
		arm := source.number(d,"arm_mm",0,i)
		if !(span > arm && arm > 0) {
			return nil,fmt.aprintf("%s %s: cross requires span_mm > arm_mm > 0",uri,kv3.text(d,i,"label"))
		}
		for size in ([2][2]f64{{span,arm},{arm,span}}) {
			pocket := kv3.begin(&b,"",.Object)
			for j := i+1; j < d[i].next; j = d[j].next {
				switch d[j].key {
				case "op","size_mm","arm_mm","span_mm":
				case: kv3.put_tree(&b,d[j].key,d,j)
				}
			}
			kv3.put_text(&b,"op","pocket")
			kv3.put(&b,"size_mm",.Vec2,{vector={size.x,size.y,0,0}})
			kv3.finish(&b,pocket)
		}
	}
	if script != "" {
		if issue := pattern(&b,d,script,limits); issue != "" { return nil,fmt.aprintf("%s: %s",uri,issue) }
	}
	kv3.finish(&b,features)
	kv3.finish(&b,root)
	return b.nodes[:],""
}
