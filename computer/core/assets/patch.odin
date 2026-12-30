package assets

import "core:fmt"
import "core:os"
import "core:strings"
import "core:time"

// A patch is an FGS1 directory of FMR1 pins. Its files are immutable, so
// publishing a new directory never changes pages under an in-flight read.
Patch :: struct {
	path: string,
	raw: []byte,
	media: map[string]^Paged_Archive,
	notice: [dynamic]byte,
	last_check: time.Tick,
}

patch_close :: proc(p: ^Patch) {
	for _,file in p.media {
		paged_close(file)
		free(file)
	}
	delete(p.media)
	delete(p.notice)
	delete(p.raw)
	p^ = {}
}

patch_entries :: proc(raw: []byte, base: ^Paged_Archive) -> ([]Entry,string) {
	items,err := mount(raw)
	if err != "" { return nil,err }
	matched := false
	for item in items {
		if item.path == "info/base" {
			matched = string(item.data) == string(base.image[:])
			continue
		}
		m,valid := media_open(item.data)
		span,found := base.spans[item.path]
		if !valid || !found || !strings.has_prefix(item.path,"assets/") ||
		   (!strings.has_suffix(item.path,".fbr") && m.length != i64(span.size)) {
			delete(items)
			return nil,"invalid asset patch path, pin or layout"
		}
	}
	if !matched { delete(items); return nil,"patch belongs to another release" }
	return items,""
}

// Poll only on a guest request at a transfer boundary. Names borrow raw.
// A failed update leaves the last good directory in service.
patch_refresh :: proc(p: ^Patch, base: ^Paged_Archive) -> (reason: string) {
	next := Patch{path=p.path,last_check=time.tick_now()}
	defer if next.raw != nil { patch_close(&next) }
	raw,issue := os.read_entire_file(p.path,context.allocator)
	if issue != nil { return "cannot read game.patch" }
	next.raw = raw
	if string(raw) == string(p.raw) { return "" }
	items,err := patch_entries(raw,base)
	if err != "" { return err }
	defer delete(items)
	for item in items {
		if item.path == "info/base" { continue }
		file := new(Paged_Archive)
		next.media[item.path] = file
		media,_ := media_open(item.data)
		path := companion(p.path,item.data)
		defer delete(path)
		if why := open_pages(file,path,media); why != "" { return why }
		old := p.media[item.path]
		if p.raw != nil && (old == nil || old.media != media) {
			append(&next.notice,..transmute([]byte)item.path)
			append(&next.notice,'\n')
		}
	}
	for name in p.media {
		if name not_in next.media {
			append(&next.notice,..transmute([]byte)name)
			append(&next.notice,'\n')
		}
	}
	patch_close(p)
	p^ = next
	next = {}
	return ""
}

patch_poll :: proc(p: ^Patch, base: ^Paged_Archive) {
	clear(&p.notice)
	if time.tick_since(p.last_check) < 250*time.Millisecond { return }
	p.last_check = time.tick_now()
	if err := patch_refresh(p,base); err != "" { fmt.eprintln("asset patch:",err) }
}

// A single author transaction. NAME=FILE replaces one cooked asset.
// NAME=- removes the override. No unchanged asset contents are read.
patch_write :: proc(path: string, base: ^Paged_Archive, edits: []string) -> string {
	pins: map[string]Media_Pin
	defer delete(pins)
	old,issue := os.read_entire_file(path,context.allocator)
	if issue == nil {
		items,err := patch_entries(old,base)
		if err != "" { delete(old); return err }
		defer delete(items)
		for item in items {
			if item.path == "info/base" { continue }
			pin: Media_Pin
			copy(pin[:],item.data)
			pins[item.path] = pin
		}
	} else if issue != .Not_Exist { return "cannot read old patch" }
	defer delete(old)
	dir := os.dir(path)
	if dir == "" { dir = "." }
	stage,e := os.make_directory_temp(dir,".patch-",context.allocator)
	if e != nil { return "cannot stage patch" }
	defer delete(stage)
	defer os.remove_all(stage)
	for edit,i in edits {
		key,_,src := strings.partition(edit,"=")
		if src == "" || !strings.has_prefix(key,"assets/") || key not_in base.spans { return "expected existing assets/NAME=FILE or assets/NAME=-" }
		if src == "-" { delete_key(&pins,key); continue }
		tmp := fmt.aprintf("%s/%d",stage,i)
		defer delete(tmp)
		pin,_,err := media_pack(src,tmp)
		if err != "" { return err }
		m,_ := media_open(pin[:])
		if !strings.has_suffix(key,".fbr") && m.length != i64(base.spans[key].size) {
			return "asset layout changed, republish the game"
		}
		dst := companion(path,pin[:])
		defer delete(dst)
		if !os.exists(dst) && os.rename(tmp,dst) != nil { return "cannot publish asset pages" }
		pins[key] = pin
	}
	entries := make([]Entry,len(pins)+1)
	defer delete(entries)
	entries[0] = {path="info/base",data=base.image[:]}
	i := 1
	for key,&pin in pins {
		entries[i] = {path=key,data=pin[:]}
		i += 1
	}
	data,err := pack(entries)
	if err != "" { return err }
	defer delete(data)
	check,why := patch_entries(data,base)
	defer delete(check)
	if why != "" { return why }
	if string(data) == string(old) { return "" }
	tmp := strings.concatenate({stage,"/manifest"})
	defer delete(tmp)
	if os.write_entire_file(tmp,data) != nil || os.rename(tmp,path) != nil { return "cannot publish game.patch" }
	return ""
}
