// The live editor and the offline packer mount the same layers in the same
// order. Relative names use '/' even when the source tree lives on Windows.
package author

import "core:fmt"
import "core:os"
import "core:slice"
import "core:strings"
import "core:unicode/utf8"
import "../../core/assets/mount"
import "../material"
import "../project"

@(private)
collect :: proc(root, prefix, suffix: string, depth: int, paths: ^[dynamic]string) -> string {
	dir := root if prefix == "" else fmt.aprintf("%s/%s",root,prefix)
	items, err := os.read_directory_by_path(dir,-1,context.allocator)
	if err == .Not_Exist && prefix == "" { return "" }
	if err != nil { return fmt.aprintf("cannot read %s: %v",dir,err) }
	for item in items {
		name := item.name if prefix == "" else fmt.aprintf("%s/%s",prefix,item.name)
		if item.type == .Directory && depth > 0 {
			if strings.has_prefix(item.name,".") || item.name == "target" || item.name == "node_modules" { continue }
			if issue := collect(root,name,suffix,depth-1,paths); issue != "" { return issue }
		} else if item.type == .Regular && strings.has_suffix(strings.to_lower(item.name),suffix) {
			append(paths,name)
		}
	}
	return ""
}

sources :: proc(root, suffix: string, depth := max(int)) -> ([]string,string) {
	names: [dynamic]string
	if issue := collect(root,"",suffix,depth,&names); issue != "" { return nil,issue }
	slice.sort(names[:])
	return names[:],""
}

read_text :: proc(root, name: string, optional := false) -> (string,string) {
	bytes, status := mount.read(root,name)
	if optional && status == .Missing { return "","" }
	if status != .Ok { return "",fmt.aprintf("cannot read %s/%s",root,name) }
	if !utf8.valid_string(string(bytes)) { return "",fmt.aprintf("%s is not UTF-8",name) }
	return string(bytes),""
}

materials :: proc(shared, game: string) -> ([]material.File,string) {
	files: [dynamic]material.File
	for root in ([2]string{shared,game}) {
		dir := fmt.aprintf("%s/data/materials",root)
		names, issue := sources(dir,".fmat")
		if issue != "" { return nil,issue }
		for name in names {
			data, err := read_text(root,fmt.aprintf("data/materials/%s",name))
			if err != "" { return nil,err }
			append(&files,material.File{name,data})
		}
	}
	return files[:],""
}

open_project :: proc(root: string, side: int, shared: string) -> (project.Assets,string) {
	manifest, err := read_text(root,"program/game.kv3")
	if err != "" { return {},err }
	settings, issue := read_text(root,"game.fproj",true)
	if issue != "" { return {},issue }
	engine_dir := shared
	files, failure := materials(engine_dir,root)
	if failure != "" { return {},failure }
	return project.load(manifest,settings,files,side)
}
