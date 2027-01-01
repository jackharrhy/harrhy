package author

import "core:fmt"
import "core:strings"
import "../../core/lua"
import "core:math"
import "base:runtime"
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
}

@(private)
sample :: proc "c"(user:rawptr,x,z:f64)->f64 {
    context=runtime.default_context()
    s:=cast(^Script)user
    if s.survey==nil || s.frame.angles.x!=0 || s.frame.angles.z!=0 || s.frame.local {return math.nan_f64()}
    q:=s.frame.origin+generator.rotate({x,0,z},s.frame.angles)
    if _,ok:=heightfield.sample(s.survey,f32(q.x),f32(q.z));!ok{return math.nan_f64()}
    y,ok:=heightfield.smooth_sample(s.survey,f32(q.x),f32(q.z))
    if !ok {return math.nan_f64()}
    return f64(y)-s.frame.origin.y
}

// One VM per invocation. The script receives only values and the engine's
// primitives, never project paths or handles to the editor.
generate :: proc(parent, def: kv3.Document, name: string, id: i64, limits: lua.Limits, stock: kv3.Document = nil, survey: ^heightfield.Grid = nil) -> ([]kv3.Document,string) {
	frame, params, issue := generator.parameters(parent, def, id, stock)
	if issue != "" { return nil,issue }
    s:=Script{frame=frame,survey=survey}
    program:strings.Builder
    defer strings.builder_destroy(&program)
    strings.write_string(&program,#load("../generator/build.lua",string))
    for kind in source.PRIMITIVES {fmt.sbprintf(&program,"g.%s=primitive('%s')\n",kind,kind)}
    if kv3.text(def,0,"layout")=="room" {
        strings.write_string(&program,#load("../generator/room.lua",string))
    }
    strings.write_string(&program,kv3.text(def,0,"script"))
    strings.write_string(&program,"\nbuild(")
    lua.literal(&program,params,0)
    strings.write_string(&program,")\nreturn rows")
    doc,err:=lua.run(strings.to_string(program),limits,sample,&s)
    if err!="" {return nil,fmt.aprintf("%s: %s",name,err)}
    if doc[0].kind!=.Array {return nil,"expected generator rows"}
    for i:=1;i<len(doc);i=doc[i].next {
        kind:=kv3.text(doc,i,"kind")
        at:=kv3.get(doc,i,"args")
        if at<0 || doc[at].kind!=.Array {return nil,"invalid generator arguments"}
        valid:=kind=="socket"
        for k in source.PRIMITIVES {if k==kind {valid=true}}
        if !valid{return nil,"unknown generator primitive"}
        args:kv3.Builder
        kv3.put_tree(&args,"",doc,at)
        child:kv3.Document
        if kind=="socket" {child,err=generator.socket(frame,args.nodes[:])}
        else {child,err=generator.emit(frame,kind,args.nodes[:])}
        if err!="" {return nil,err}
        append(&s.rows,child)
    }
    if err = generator.apply_overrides(frame,parent,s.rows[:]); err != "" { return nil,err }
	if kv3.text(def,0,"joints") == "connected_boxes" {
        if err = generator.connected_boxes(frame,s.rows[:]); err != "" { return nil,err }
    }
    if !frame.local { return s.rows[:],"" }
	b: kv3.Builder
	at := kv3.begin(&b,"",.Array)
	for d in s.rows { kv3.put_tree(&b,"",d,0) }
	kv3.finish(&b,at)
	d, attach_err := generator.attach(parent,b.nodes[:],id)
	rows := make([]kv3.Document,1)
	rows[0] = d
	return rows, attach_err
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
	// Resolve catalogue data before checking the cached expansion. Lua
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
