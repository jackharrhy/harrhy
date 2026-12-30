// A package is a list of complete files in build order. The caller
// provides source bytes and codecs and publishes only a successful build.
package cartridge

import "core:crypto/sha2"
import "core:encoding/hex"
import "core:fmt"
import "../../core/kv3"
import "../lighting"
import "../material"
import "../project"

Room :: struct {
	id: string,
	image, source: []byte,
	contacts, tree, faces, actors, wires, traces, mills, mounts: int,
	controller: string,
	named: bool,
	sea: f32,
	fog: [2][4]f32,
	reflectors: [][7]f32,
	optics: lighting.Optics,
	document: Document,
}
Limits :: struct {
	sheets: material.Limits,
	texture, instances, commands, pcm, response, upload, print_width: int,
}
Selection :: struct { id: string, finish: material.Finish }
Project :: struct {
    stitch:string,
	rooms: []Room,
	id: string,
	game: kv3.Document,
	picker: []Selection,
    materials: []material.Binding,
	entities, images, details: []string,
	coatings: [][]material.Coating,
	layers: [5]u32,
	has_layers: bool,
	limits: Limits,
}

prepare :: proc(id: string, a: ^project.Assets, entities: []string, rooms: []Room, limits: Limits) -> Project {
	lib := &a.library
	picker: [dynamic]Selection
	for entry in lib.bindings {
		if entry.picker != "" { append(&picker,Selection{entry.picker,entry.finish}) }
	}
	return {
		id=id,game=a.game,rooms=rooms,entities=entities,limits=limits,picker=picker[:],materials=lib.bindings,
		images=lib.images,details=lib.maps,coatings=lib.sheets,layers=lib.layers,has_layers=lib.layers[0] != 0,
	}
}

// Input payloads stay valid through publication. Recordings are already
// encoded by the host codec, including the QOA file header.
File_Kind :: enum u32 { Game, Shared, Tile, Recording }
Payload :: struct { data: []byte, frames, width, height: int }
Reader :: struct {
	state: rawptr,
	read: proc(state: rawptr, kind: File_Kind, path: string) -> (Payload,string),
}
File :: struct { path: string, data: []byte }
Build :: struct {
	reader: Reader,
	profile, manifest: Text,
	files: [dynamic]File,
	err: string,
}

load :: proc(b: ^Build, kind: File_Kind, path: string) -> (p: Payload) {
	if b.err != "" { return }
	p,b.err = b.reader.read(b.reader.state,kind,path)
	if b.err != "" { b.err = fmt.aprintf("%s: %s",path,b.err) }
	return
}

document :: proc(b: ^Build, path: string) -> kv3.Document {
	raw := load(b,.Game,path)
	if b.err != "" { return nil }
	doc,err := kv3.parse(string(raw.data))
	if err.line != 0 {
		b.err = fmt.aprintf("%s:%d:%d: %s",path,err.line,err.col,err.message)
		return nil
	}
	return doc
}

write :: proc(b: ^Build, path: string, data: []byte) {
	append(&b.files,File{path,data})
}

asset :: proc(b: ^Build, key: string, data: []byte) {
	path := fmt.aprintf("assets/%s",key)
	write(b,path,data)
	h: sha2.Context_256
	digest: [32]byte
	sha2.init_256(&h)
	sha2.update(&h,data)
	sha2.final(&h,digest[:])
	fmt.sbprintf(&b.manifest,"  {{ path = \"%s\" bytes = %d sha256 = \"%s\" }}\n",path,len(data),string(hex.encode(digest[:])))
}

name :: proc(out: ^[dynamic]byte, id: string) -> bool {
	if !valid_name(id) { return false }
	data: [32]byte
	copy(data[:],id)
	append(out,..data[:])
	return true
}
