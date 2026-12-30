package author

import "core:fmt"
import "core:strings"
import "../../core/janet"
import "../../core/kv3"
import "../cartridge"
import "../compiler"
import "../generator"
import "../source"
import "../heightfield"

Expansion :: struct {
	parent, definition, stock: kv3.Document,
	children: []kv3.Document,
}

@(private)
Script :: struct {
	frame: generator.Frame,
	survey: ^heightfield.Grid,
	rows: [dynamic]kv3.Document,
	remaining: int,
}

@(private)
emit :: proc(user: rawptr, id: int, values: []janet.Value) -> (janet.Value, string) {
	s := cast(^Script)user
	if id == len(source.PRIMITIVES)+1 {
		if s.survey==nil { return {},"g/survey requires a local heightmap" }
		if len(values)!=2 || janet.val_type(values[0])!=.Number || janet.val_type(values[1])!=.Number {
			return {},"g/survey expects local X and Z"
		}
		if s.frame.angles.x!=0 || s.frame.angles.z!=0 || s.frame.local { return {},"g/survey needs an upright world frame" }
		q := s.frame.origin+generator.rotate({janet.val_as_number(values[0]),0,janet.val_as_number(values[1])},s.frame.angles)
		x,z := f32(q.x),f32(q.z)
		if _,ok := heightfield.sample(s.survey,x,z); !ok { return {},"g/survey outside valid survey" }
		y,ok := heightfield.smooth_sample(s.survey,x,z)
		if !ok { return {},"g/survey missing sample" }
		return janet.val_number(f64(y)-s.frame.origin.y),""
	}
	if id < 0 || id > len(source.PRIMITIVES) { return {}, "unknown generator primitive" }
	kinds := source.PRIMITIVES
	kind := "socket" if id==len(kinds) else kinds[id]
	if kind == "text" && len(values) >= 3 && janet.val_type(values[2]) == .Buffer { return {}, "g/text needs a string" }
	args, issue := janet.decode(values, true, s.remaining)
	if issue != "" { return {},issue }
	s.remaining -= len(args)
	child: kv3.Document
	err: string
	if kind=="socket" { child,err=generator.socket(s.frame,args) } else { child,err=generator.emit(s.frame,kind,args) }
	if err != "" { return {},err }
	append(&s.rows, child)
	return janet.val_number(f64(len(s.rows))), ""
}

// One VM per invocation. The script receives only values and the engine's
// primitives, never project paths or handles to the editor.
generate :: proc(parent, def: kv3.Document, name: string, id: i64, limits: janet.Limits, stock: kv3.Document = nil, survey: ^heightfield.Grid = nil) -> ([]kv3.Document,string) {
	frame, params, issue := generator.parameters(parent, def, id, stock)
	if issue != "" { return nil,issue }
	s := Script{frame=frame, survey=survey, remaining=limits.memory/size_of(kv3.Node)}
	names: [len(source.PRIMITIVES)+2]string
	names[len(source.PRIMITIVES)+1]="g/survey"
	names[len(source.PRIMITIVES)]="g/socket"
	for kind, i in source.PRIMITIVES { names[i] = fmt.aprintf("g/%s", kind) }
	m: janet.Machine
	if err := janet.open(&m,limits,{&s,emit},names[:]); err != "" { return nil,err }
	defer janet.close(&m)
	if kv3.text(def,0,"layout") == "room" {
		if err := janet.eval(&m,#load("../generator/room.janet",string),"room.janet",limits.instructions); err != "" { return nil,err }
	}
	if err := janet.eval(&m, kv3.text(def,0,"script"), strings.clone_to_cstring(name), limits.instructions); err != "" { return nil,err }
	if _, err := janet.call(&m,"build",[]janet.Value{janet.encode(params,0,true)}); err != "" { return nil,err }
    if err := generator.apply_overrides(frame,parent,s.rows[:]); err != "" { return nil,err }
	if kv3.text(def,0,"joints") == "connected_boxes" {
        if err := generator.connected_boxes(frame,s.rows[:]); err != "" { return nil,err }
    }
    if !frame.local { return s.rows[:],"" }
	b: kv3.Builder
	at := kv3.begin(&b,"",.Array)
	for d in s.rows { kv3.put_tree(&b,"",d,0) }
	kv3.finish(&b,at)
	d, err := generator.attach(parent,b.nodes[:],id)
	rows := make([]kv3.Document,1)
	rows[0] = d
	return rows, err
}

@(private)
expand :: proc(user: rawptr, parent, inline_def: kv3.Document) -> ([]kv3.Document,string) {
	tx := cast(^Transaction)user
	name := kv3.text(parent,0,"generator")
	if !cartridge.valid_name(name) { return nil,"invalid generator name" }
	key := kv3.get(parent,0,"id")
	if key < 0 || parent[key].kind != .Int { return nil,"generator ID" }
	id := parent[key].value.integer
	if id in tx.inputs.value.scripts { return nil,"duplicate generator ID" }
	def := inline_def
	if len(def) == 0 {
		file := fmt.aprintf("data/defs/generators/%s.fdef",name)
		f := fetch(tx,{.Game,file})
		if f.status != .Ok { return nil,fmt.aprintf("missing generator %s",file) }
		d, err := document(f.bytes,file)
		if err != "" { return nil,err }
		def = d
	}
	// Resolve catalogue data before checking the cached expansion. Janet
	// receives the settings as values, never a filesystem capability.
	stock: kv3.Document
	if kv3.get(def,0,"stock_product") >= 0 {
		uri := kv3.text(def,0,"stock_product")
		prefix :: "res://data/defs/stock/"
		if !strings.has_prefix(uri,prefix) || !strings.has_suffix(uri,".fdef") ||
		   !cartridge.valid_name(strings.trim_suffix(uri[len(prefix):],".fdef")) {
			return nil,fmt.aprintf("%s: invalid stock_product %s",name,uri)
		}
		file := fetch(tx,{.Game,uri[len("res://"):]})
		if file.status != .Ok { return nil,fmt.aprintf("%s: missing %s",name,uri) }
		product,err := document(file.bytes,uri)
		if err!="" { return nil,err }
		stock = product
	}
	raw: []byte
	same_survey := true
	if path:=kv3.text(parent,0,"heightmap"); path!="" {
		err: string
		raw,err=height(tx,parent)
		if err!="" { return nil,err }
		if tx.previous!=nil {
			prior:=tx.previous.value.files[{.Room,height_name(path)}]
			same_survey=string(prior.bytes)==string(raw)
		}
	}
	p: ^compiler.Page(Expansion)
	if tx.previous != nil && same_survey {
		old := tx.previous.value.scripts[id]
		if old != nil && source.same(old.value.parent,parent) && source.same(old.value.definition,def) && source.same(old.value.stock,stock) {
			p = compiler.share(old)
		}
	}
	if p == nil {
		grid: heightfield.Grid
		if raw!=nil {
			header,ok:=heightfield.read_header(raw)
			if !ok { return nil,"invalid generator heightmap" }
			grid,ok=heightfield.decode(raw,make([]f32,int(header.cols)*int(header.rows)))
			if !ok { return nil,"invalid generator samples" }
		}
		children,err := generate(parent,def,name,id,tx.settings.scripts,stock,&grid if raw!=nil else nil)
		if err != "" { return nil,err }
		p = compiler.create(Expansion,tx.storage)
		context.allocator = compiler.allocator(p)
		p.value = {source.snapshot(parent),source.snapshot(def),source.snapshot(stock),make([]kv3.Document,len(children))}
		for child,i in children { p.value.children[i] = source.snapshot(child) }
	}
	context.allocator = compiler.allocator(tx.inputs)
	tx.inputs.value.scripts[id] = p
	return p.value.children,""
}
