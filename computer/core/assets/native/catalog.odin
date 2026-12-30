package native

import "base:runtime"
import "core:hash"
import a ".."

@(export)
fb_catalog_apps :: proc "c"(dest: ^a.Destination, apps: []a.Catalog_App, peers: []a.Executor, devices: bool) {
	context = runtime.default_context()
	if devices { a.devices(apps, peers, dest^) } else { a.carts(apps, dest^) }
}

@(export)
fb_catalog_files :: proc "c"(dest: ^a.Destination, files: []a.Catalog_File) {
	context = runtime.default_context()
	a.files(files, dest^)
}

@(export)
fb_catalog_rack :: proc "c"(dest: ^a.Destination, wires: []a.Wire, slots: []a.Slot_Info, mask: u32, unplugged: bool) {
	context = runtime.default_context()
	a.rack(wires, slots, mask, unplugged, dest^)
}

@(export)
fb_catalog_registry :: proc "c"(dest: ^a.Destination, docs: []a.Registry, root: int) {
	context = runtime.default_context()
	a.registry(docs, root, dest^)
}

@(export)
fb_registry_check :: proc "c"(field: u32, value: string) -> bool {
	context = runtime.default_context()
	switch field {
	case 0: return a.valid_host(value)
	case 1: return a.valid_id(value)
	case 2: return a.valid_path(value)
	}
	return false
}

@(export)
fb_doc_index :: proc "c"(dest: ^a.Destination, rows: [][10]u32, text: []byte) {
	context = runtime.default_context()
	a.doc_index(rows, text, dest^)
}

@(export)
fb_document :: proc "c"(dest: ^a.Destination, blocks: [][6]u32, spans, toc: [][4]u32, text: []byte, offset, length: u32) {
	context = runtime.default_context()
	a.document(blocks, spans, toc, text, offset, length, dest^)
}

@(export)
fb_assets_crc :: proc "c"(data: []byte) -> u32 {
	context = runtime.default_context()
	return hash.crc32(data)
}
