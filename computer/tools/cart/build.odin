// Native build for trusted engine projects. There is no fetch or loose
// project import here. The only source list comes from cartridge.build.
package cart

import "core:encoding/hex"
import "core:fmt"
import "core:os"
import "../../core/assets"
import "../../core/kv3"
import "../../engine/author"
import "../../engine/cartridge"

@(private)
properties :: proc(doc: kv3.Document) -> []assets.Property {
	out: [dynamic]assets.Property
	for i := 1; i < doc[0].next; i = doc[i].next {
		node := doc[i]
		switch node.key {
		case "id","title","category","order","summary","flags","author","docs_entry",
		     "room_ids","primary_game","board_socket","pack","default_w","default_h":
			value := node.value.text[0] if node.kind == .String else fmt.aprintf("%d",node.value.integer)
			append(&out,assets.Property{node.key,value})
		}
	}
	return out[:]
}

@(private)
media :: proc(work, out, path: string, data: []byte, index: int) -> (assets.Entry,string) {
	source := join(work,"media")
	if err := os.write_entire_file(source,data); err != nil { return {},"cannot stage media" }
	temp := join(work,fmt.aprintf("volume-%d",index))
	pin,_,err := assets.media_pack(source,temp)
	if err != "" { return {},err }
	key := assets.digest(pin[:])
	name := fmt.aprintf("%s.fbrom",string(hex.encode(key[:])))
	if e := os.rename(temp,join(out,name)); e != nil { return {},fmt.aprintf("%s: %v",name,e) }
	owned := new(assets.Media_Pin)
	owned^ = pin
	return {path=join("info/media",path),data=owned[:]},""
}

build :: proc(root,dest: string, files: []cartridge.File, profile: author.Profile) -> string {
	output,e := os.get_absolute_path(dest,context.allocator)
	if e != nil { return "cannot resolve cartridge output directory" }
	out := join(output,"target")
	if err := os.make_directory_all(out); err != nil && err != .Exist { return "cannot create cartridge directory" }
	work,err := os.make_directory_temp(out,".link-",context.allocator)
	if err != nil { return "cannot create private link directory" }
	defer os.remove_all(work)
	table: map[string][]byte
	for file in files {
		if file.path in table || assets.cart_path(file.path) != "" { return fmt.aprintf("invalid package path %s",file.path) }
		table[file.path] = file.data
	}
	doc,issue := kv3.parse(string(table["cart.kv3"]))
	if issue.line != 0 { return issue.message }
	id := kv3.text(doc,0,"id")
	request := uses(doc)
	if !cartridge.valid_name(id) { return "expected an engine cartridge" }
	names := cartridge.list(doc,"sources")
	src: [dynamic]assets.Entry
	paths := make([dynamic]string,0,len(names)+2)
	append(&paths,"cart.kv3")
	if "main.c" in table { append(&paths,"main.c") }
	append(&paths,..names)
	for name in paths {
		bytes,ok := table[name]
		if !ok { return fmt.aprintf("missing source %s",name) }
		file := join(work,"cart",name)
		if fault := os.make_directory_all(os.dir(file)); fault != nil && fault != .Exist { return "cannot create source directory" }
		if fault := os.write_entire_file(file,bytes); fault != nil { return fmt.aprintf("cannot stage %s",name) }
		append(&src,assets.Entry{path=join("src",name),data=bytes})
	}
	entries: [dynamic]assets.Entry
	append(&entries,..src[:])
	if fault := programs(id,src[:],request,&entries); fault != "" { return fault }
	space := assets.MAX_SLAB
	for f in entries { space -= len(f.data) }
	i := kv3.get(doc,0,"files")
	if i >= 0 && doc[i].kind != .Array { return "missing file directory" }
	for j := i+1; i >= 0 && j < doc[i].next; j = doc[j].next {
		name := kv3.text(doc,j,"path")
		data,ok := table[name]
		if !ok || assets.media_path(name) != "" { return fmt.aprintf("missing asset %s",name) }
		entry := assets.Entry{path=name,data=data}
		if assets.page_file(u64(len(data)),u64(max(space,0))) {
			failure: string
			entry,failure = media(work,out,name,data,j)
			if failure != "" { return failure }
		}
		space -= len(entry.data)
		append(&entries,entry)
	}
	code,fault := compile(root,work,request,names,profile)
	if fault != "" { return fault }
	cart,reason := assets.pack_wasm(code,entries[:],properties(doc))
	if reason != "" { return reason }
	tmp := join(work,"cart.wasm")
	if problem := os.write_entire_file(tmp,cart); problem != nil { return "cannot write cartridge" }
	target := join(out,fmt.aprintf("%s.wasm",id))
	if problem := os.rename(tmp,target); problem != nil { return fmt.aprintf("%s: %v",target,problem) }
	hash := assets.digest(cart)
	fmt.println(target,len(cart),"bytes",string(hex.encode(hash[:])))
	return ""
}
