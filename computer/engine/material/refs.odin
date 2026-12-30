package material

import "../../core/kv3"

@(private)
collect :: proc(d: kv3.Document, at: int, out: ^[dynamic]string) {
	if d[at].kind != .Object || kv3.text(d,at,"csg") == "sub" { return }
	for i := at+1; i < d[at].next; i = d[i].next {
		switch d[i].key {
		case "mat","shoulder_mat","dash_mat","trunk_mat","skirt_mat","body_mat","glass_mat":
			if name,ok := kv3.as_string(d,i); ok { append(out,name) }
		case "params": collect(d,i,out)
		case "brushes":
			if d[i].kind != .Array { continue }
			for j := i+1; j < d[i].next; j = d[j].next { collect(d,j,out) }
		}
	}
	faces := kv3.get(d,at,"faces")
	for key in ([6]string{"+x","-x","+y","-y","+z","-z"}) {
		i := kv3.get(d,faces,key)
		name,ok := kv3.as_string(d,i)
		if !ok { name,ok = kv3.as_string(d,kv3.get(d,i,"mat")) }
		if ok { append(out,name) }
	}
}

references :: proc(d: kv3.Document) -> []string {
	names: [dynamic]string
	if len(d) > 0 { collect(d,0,&names) }
	return names[:]
}

has :: proc(m: Meta,role: string) -> bool {
	for name in m.roles { if name == role { return true } }
	return false
}
walkable :: proc(m: Meta) -> bool {
	return has(m,"floor") && m.metallic <= 0.15 && m.roughness >= 0.55
}
