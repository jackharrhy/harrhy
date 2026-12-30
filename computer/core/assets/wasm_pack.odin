package assets

import "core:strings"

@(private)
length :: proc(out: ^[dynamic]byte, n: int) {
	v := n
	for v >= 128 {
		append(out,byte(v&127)|128)
		v >>= 7
	}
	append(out,byte(v))
}

// Attach the same canonical source and executable digests used by inspect.
// The caller supplies an unbundled, linked module with its FBM1 declaration.
pack_wasm :: proc(code: []byte, entries: []Entry, props: []Property) -> ([]byte,string) {
	m,issue := scan(code,.Compile)
	if issue != "" { return nil,issue }
	if m.bad_import || m.start || m.exports != 255 || m.bom_end-m.bom_at != 144 || m.data_at != 0 {
		return nil,"expected an unbundled FE-POSIX Wasm module"
	}
	sources: [dynamic]Entry
	for e in entries { if strings.has_prefix(e.path,"src/") { append(&sources,e) } }
	meta := Meta{code=digest(code),props=props}
	if len(sources) != 0 {
		src,err := pack(sources[:])
		if err != "" { return nil,err }
		meta.source = digest(src)
	}
	info,err := pack_meta(meta)
	if err != "" { return nil,err }
	all := make([]Entry,len(entries)+1)
	copy(all,entries)
	all[len(entries)] = {path="info/meta.fgs1",data=info}
	body,reason := pack(all)
	if reason != "" { return nil,reason }
	out := make([dynamic]byte,0,len(code)+len(body)+14)
	append(&out,..code)
	append(&out,0)
	length(&out,len(body)+8)
	append(&out,7)
	append(&out,..transmute([]byte)string("fb_data"))
	append(&out,..body)
	return out[:],""
}
