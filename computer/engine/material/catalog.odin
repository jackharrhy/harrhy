// Files arrive in mount order. A later file can shadow a shared material
// or its short name. Explicit paths always win over short names.
package material

import "core:fmt"
import "core:slice"
import "core:strings"
import "../../core/kv3"

File :: struct { path, text: string }
Catalog :: struct {
	entries: []Entry,
	names: map[string]int,
	errors: []string,
}

@(private)
stem :: proc(k: string) -> string {
	return k[strings.last_index(k,"/")+1:]
}

catalog :: proc(files: []File) -> Catalog {
	raw: map[string]string
	aliases: map[string]string
	keys: [dynamic]string
	for file in files {
		k := strings.clone(key(normalize(file.path)))
		if k not_in raw { append(&keys,k) }
		raw[k] = file.text
		aliases[stem(k)] = k
	}
	slice.sort(keys[:])
	entries := make([dynamic]Entry,0,len(keys))
	errors: [dynamic]string
	names: map[string]int
	for k in keys {
		d,err := kv3.parse(strings.clone(raw[k]))
		if err.line != 0 {
			append(&errors,fmt.aprintf("%s.fmat:%d:%d: %s",k,err.line,err.col,err.message))
			continue
		}
		names[k] = len(entries)
		append(&entries,Entry{key=k,doc=d,parent=-1})
	}
	for alias,k in aliases {
		if i,ok := names[k]; ok && alias not_in names { names[alias] = i }
	}
	for &e,i in entries {
		if base := kv3.text(e.doc,0,"base"); base != "" {
			parent,ok := names[key(normalize(base))]
			e.parent = parent if ok else -2
		}
		idx,ok := names[stem(e.key)]
		e.picker = ok && idx == i
	}
	return {entries[:],names,errors[:]}
}

compile_game :: proc(c: Catalog, game: kv3.Document, side: int) -> (Library,string) {
	if len(c.errors) != 0 { return {},strings.join(c.errors,"\n") }
	favorites: [dynamic]int
	at := kv3.get(game,0,"favorites")
	if at >= 0 && game[at].kind == .Array {
		for i := at+1; i < game[at].next; i = game[i].next {
			id,valid := kv3.as_string(game,i)
			idx,ok := c.names[key(normalize(id))]
			if !valid || !ok { return {},fmt.aprintf("unknown favorite material %s",id) }
			append(&favorites,idx)
		}
	}
	return compile(c.entries,favorites[:],game,side)
}
