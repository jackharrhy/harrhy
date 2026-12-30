package author

import "core:fmt"
import path "core:path/filepath"
import "core:strings"
import "core:unicode/utf8"
import "../../core/assets/mount"
import "../../core/kv3"
import "../compiler"

Roots :: struct { game, room: string }
Location :: enum { Game, Shared, Room }
Key :: struct { site: Location, name: string }
File :: struct { bytes: []byte, status: mount.Status }
Inputs :: struct {
	files: map[Key]File,
	scripts: map[i64]^compiler.Page(Expansion),
}
Snapshot :: compiler.Page(Inputs)

release :: proc(s: ^Snapshot) {
	if s == nil { return }
	if s.refs == 1 { for _, p in s.value.scripts { compiler.release(p) } }
	compiler.release(s)
}

@(private)
load :: proc(roots: Roots, key: Key) -> File {
	root := roots.game
	switch key.site {
	case .Game:
	case .Shared:
		if root == "" { return {status=.Missing} }
		root = path.dir(path.dir(root))
	case .Room: root = roots.room
	}
	bytes, status := mount.read(root, key.name)
	return {bytes, status}
}

// History can span changes to a shared generator, mounted job, terrain or
// print. Record missing local overrides so a newly added one invalidates it.
current :: proc(s: ^Snapshot, roots: Roots) -> bool {
	if s == nil { return false }
	for key, prior in s.value.files {
		file := load(roots, key)
		if file.status != prior.status || string(file.bytes) != string(prior.bytes) { return false }
	}
	return true
}

@(private)
fetch :: proc(tx: ^Transaction, key: Key) -> File {
	if file, ok := tx.inputs.value.files[key]; ok { return file }
	context.allocator = compiler.allocator(tx.inputs)
	file := load(tx.roots, key)
	tx.inputs.value.files[{key.site,strings.clone(key.name)}] = file
	return file
}

@(private)
document :: proc(data: []byte, name: string) -> (kv3.Document, string) {
	if !utf8.valid_string(string(data)) { return nil,fmt.aprintf("%s is not UTF-8", name) }
	d, issue := kv3.parse(string(data))
	if issue.line != 0 { return nil,fmt.aprintf("%s:%d %s", name, issue.line, issue.message) }
	return d,""
}

@(private)
device_file :: proc(user: rawptr, name: string) -> (string,string) {
	tx := cast(^Transaction)user
	f := fetch(tx,{.Game,name})
	if f.status == .Missing && strings.has_suffix(name,".fdevice") { return "{}","" }
	if f.status != .Ok || !utf8.valid_string(string(f.bytes)) { return "",fmt.aprintf("cannot read %s",name) }
	// The device page can outlive this file snapshot.
	return strings.clone(string(f.bytes)), ""
}

@(private)
height_name :: proc(key:string) -> string { return key[max(strings.last_index_byte(key,'/'),strings.last_index_byte(key,'\\'))+1:] }

@(private)
height :: proc(tx: ^Transaction, brush: kv3.Document) -> ([]byte,string) {
	name := height_name(kv3.text(brush,0,"heightmap"))
	if !strings.has_suffix(name,".fhm") { return nil,"expected a local .fhm" }
	f := fetch(tx,{.Room,name})
	if f.status != .Ok { return nil,fmt.aprintf("missing local .fhm for %s", name) }
	return f.bytes,""
}

@(private)
print_asset :: proc(tx: ^Transaction, ref, extension: string) -> ([]byte, string) {
	name := strings.trim_prefix(strings.trim_space(ref),"res://")
	if !strings.has_prefix(name,"data/prints/") || !strings.has_suffix(name,extension) {
		return nil,fmt.aprintf("expected data/prints/*%s, got %s",extension,ref)
	}
	f := fetch(tx,{.Game,name})
	if f.status == .Missing { f = fetch(tx,{.Shared,name}) }
	if f.status != .Ok { return nil,fmt.aprintf("cannot read print asset %s",ref) }
	return f.bytes,""
}
