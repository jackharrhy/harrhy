package inspection

import "core:fmt"
import "core:strings"
import "core:unicode/utf8"
import "../../core/kv3"
import "../../core/kv3/schema"
import "../heightfield"

Kind :: enum u32 { Terrain, Document, Plot }
File :: struct {
	data: []byte,
	err: string,
	status: enum u32 { OK, Invalid, Unmounted, Missing, Failed, Bad_Plot },
}
Files :: struct {
	user: rawptr,
	read: proc(user: rawptr,kind: Kind,path: string) -> File,
}

@(private)
fetch :: proc(s: ^State, kind: Kind, path: string) -> File {
	if s.files.read == nil { return {status=.Missing,err="missing asset reader"} }
	return s.files.read(s.files.user,kind,strings.trim_prefix(strings.trim_space(path),"res://"))
}

@(private)
heightmap :: proc(s: ^State,b: kv3.Document) {
	k :: "heightmap"
	i := kv3.get(b,0,k)
	if i < 0 { return }
	value,ok := kv3.as_string(b,i)
	if !ok { issue(s,k,"terrain heightmap must be a string path"); return }
	name := strings.trim_space(value)
	if name == "" { issue(s,k,"terrain heightmap path must not be empty"); return }
	if !strings.has_suffix(name,".fhm") {
		issue(s,k,fmt.aprintf("terrain heightmap '%s' does not use .fhm extension",name),true)
	}
	f := fetch(s,.Terrain,name)
	switch f.status {
	case .Invalid: issue(s,k,"invalid heightmap path")
	case .Unmounted: issue(s,k,"unmounted heightmap")
	case .Missing: issue(s,k,fmt.aprintf("unresolved heightmap '%s'",name),true)
	case .Failed,.Bad_Plot: issue(s,k,fmt.aprintf("could not read heightmap '%s': %s",name,f.err))
	case .OK:
		if _,good := heightfield.read_header(f.data); !good {
			issue(s,k,fmt.aprintf("invalid .fhm heightmap '%s': invalid FHM1 header or payload length",name))
		}
	}
}

@(private)
poster :: proc(s: ^State,b: kv3.Document) {
	k :: "print"
	i := kv3.get(b,0,k)
	if i < 0 {
		if strings.trim_space(kv3.text(b,0,"label")) == "" && strings.trim_space(kv3.text(b,0,"text")) == "" {
			issue(s,k,"print brush requires either 'print' (.fprint path) or inline 'label'/'text'")
		}
		return
	}
	raw,ok := kv3.as_string(b,i)
	if !ok { issue(s,k,"print brush 'print' field must be a string path"); return }
	name := strings.trim_space(raw)
	if name == "" { issue(s,k,"print brush 'print' path must not be empty"); return }
	if !strings.has_suffix(name,".fprint") { issue(s,k,fmt.aprintf("print brush path '%s' must end with .fprint",name)); return }
	file := fetch(s,.Document,name)
	if file.status == .Invalid { issue(s,k,fmt.aprintf("invalid print path '%s'",name)); return }
	if file.status != .OK { issue(s,k,fmt.aprintf("unresolved .fprint '%s': %s",name,file.err)); return }
	if !utf8.valid_string(string(file.data)) { issue(s,k,fmt.aprintf(".fprint '%s' is not valid UTF-8",name)); return }
	d,err := kv3.parse(string(file.data))
	if err.message != "" { issue(s,k,fmt.aprintf("invalid KV3 in .fprint '%s': %s",name,err.message)); return }
	if spec := fetch(s,.Document,"schemas/fprint.fschema"); spec.status == .OK && utf8.valid_string(string(spec.data)) {
		if rules,e := kv3.parse(string(spec.data)); e.message == "" {
			if issues := schema.validate(d,rules); len(issues) > 0 {
				issue(s,k,fmt.aprintf(".fprint '%s' failed fprint.fschema: %s: %s",name,issues[0].path,issues[0].message))
				return
			}
		}
	}
	plot,found := kv3.as_string(d,kv3.get(d,0,"frozen_plot"))
	if !found { issue(s,k,fmt.aprintf(".fprint '%s' missing 'frozen_plot' string",name)); return }
	f := fetch(s,.Plot,plot)
	#partial switch f.status {
	case .OK:
	case .Invalid: issue(s,k,fmt.aprintf(".fprint '%s' has invalid frozen_plot path '%s'",name,plot))
	case .Bad_Plot: issue(s,k,fmt.aprintf(".fplot '%s' referenced by '%s' failed FGS1 validation: %s",plot,name,f.err))
	case: issue(s,k,fmt.aprintf(".fprint '%s' references missing .fplot '%s': %s",name,plot,f.err))
	}
}
