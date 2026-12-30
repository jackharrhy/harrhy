// Standalone browser launch. The CLI publishes this directory only on success.
package web

import "core:encoding/hex"
import "core:encoding/json"
import "core:fmt"
import "core:hash"
import "core:os"
import "core:strings"
import "../../core/assets"

game_bundle :: proc(root, cart, out, firmware, prepared: string) -> string {
	image, err := os.read_entire_file(cart,context.allocator)
	if err != nil { return fmt.aprintf("cannot read %s, build the game first",cart) }
	m, why := assets.scan(image,.Portable)
	if why != "" { return why }
	if m.data_at == 0 { return "missing cartridge data" }
	if reason := assets.restore_cart(image[m.data_at:],cart,out,.Bundle); reason != "" { return reason }

	if reason := host_files(root,out,firmware,prepared); reason!="" { return reason }
	host := fmt.aprintf("%s/hosts/web",root)
	// The gallery and the in-world desktop use the same reviewed images as
	// their standalone counterparts. Games never supply a compositor path.
	stitch, read_error := os.read_entire_file(fmt.aprintf("%s/stitch.wasm",host),context.allocator)
	if read_error != nil || !assets.write_source(fmt.aprintf("%s/stitch.wasm",out),stitch) { return "cannot publish Stitch" }
	pin := assets.digest(stitch)

	bench := "apps/displays.wasm"
	if e := os.make_directory_all(fmt.aprintf("%s/apps",out)); e != nil && e != .Exist { return "cannot create apps directory" }
	data, issue := os.read_entire_file(fmt.aprintf("%s/%s",host,bench),context.allocator)
	if issue != nil || !assets.write_source(fmt.aprintf("%s/%s",out,bench),data) { return "cannot publish display bench" }
	index, reason := assets.split_image(cart,fmt.aprintf("%s/game.pack",out),image)
	if reason != "" { return reason }
	release := index[:32]
	index_digest := assets.digest(index)
	if !assets.write_source(fmt.aprintf("%s/game.index",out),index) { return "cannot write game.index" }
	image = image[:m.code_end]
	if !assets.write_source(fmt.aprintf("%s/game.wasm",out),image) { return "cannot write game.wasm" }
	digest := index[32:64]
	Projection :: struct { id, cart_path, cart_sha256:string, cart_bytes:int, cart_crc32:u32 }
	Boot :: struct {
		cart_path: string,
		cart_bytes: int,
		cart_crc32: u32,
		cart_sha256, index_sha256, release_sha256, options_kv3: string,
		projection: Projection,
	}
	manifest, fault := json.marshal(Boot{"game.wasm",len(image),hash.crc32(image),string(hex.encode(digest[:])),
		string(hex.encode(index_digest[:])),string(hex.encode(release[:])),"{}",
		{"stitch","stitch.wasm",string(hex.encode(pin[:])),len(stitch),hash.crc32(stitch)}})
	if fault != nil { return "cannot encode boot manifest" }
	if !assets.write_source(fmt.aprintf("%s/boot.json",out),manifest) { return "cannot write boot.json" }
	return ""

}
host_files :: proc(root,out,firmware,prepared:string) -> string {
	host := fmt.aprintf("%s/hosts/web",root)
	if prepared == "" {
		child, launch := os.process_start({working_dir = host, command = []string{"node","scripts/build.mjs"}, stdout = os.stderr, stderr = os.stderr})
		if launch != nil { return "cannot start Node to build the browser host" }
		state, wait := os.process_wait(child)
		if wait != nil || !state.success || state.exit_code != 0 { return "browser host build failed" }
	}

	files := #load("../../hosts/web/files.tsv",string)
	for row in strings.split_iterator(&files,"\n") {
		if row == "" { continue }
		name, _, mime := strings.partition(row,"\t")
		if len(mime) == 0 || assets.cart_path(name) != "" { return "invalid host file list" }
		path := fmt.aprintf("%s/core/shaders/gen/%s",root,name) if strings.has_suffix(name,".wgsl") else fmt.aprintf("%s/hosts/web/%s",root,name)
		if name == "index.html" || strings.has_suffix(name,".js") {
			path = fmt.aprintf("%s/dist/%s",host,name)
		}
		if prepared != "" { path = fmt.aprintf("%s/%s",prepared,name) }
		if firmware != "" {
			switch name {
			case "host_bios.wasm","host_validator.wasm","surfaces.wgsl": path = fmt.aprintf("%s/%s",firmware,name)
			}
		}
		data, problem := os.read_entire_file(path,context.allocator)
		if problem != nil { return fmt.aprintf("cannot read %s",path) }
		if name == "index.html" {
			html,_ := strings.replace_all(string(data),"<head>","<head><base href='./'>")
			data = transmute([]byte)html
		}
		if !assets.write_source(fmt.aprintf("%s/%s",out,name),data) { return fmt.aprintf("cannot write %s",name) }
	}
	return ""
}

publish :: proc(root, out, id_in, image: string, firmware := "", prepared := "") -> (id, why: string) {
	if out == "" { return "","empty output path" }
	parent := os.dir(out)
	if e := os.make_directory_all(parent); e != nil && e != .Exist { return "","cannot create bundle parent" }
	if _, e := os.lstat(out,context.allocator); e != .Not_Exist { return "","choose a new directory for the game bundle" }
	stage, e := os.make_directory_temp(parent,".play-",context.allocator)
	if e != nil { return "","cannot create private bundle directory" }
	defer if why != "" { os.remove_all(stage) }
	if problem := game_bundle(root,image,stage,firmware,prepared); problem != "" { return "",problem }
	if os.rename(stage,out) != nil { return "","cannot publish game bundle" }
	return id_in,""
}
