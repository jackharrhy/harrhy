// The bridge owns temporary metadata. Encoders write once into caller memory.
// Decoded names and payloads borrow the source until the caller releases them.
package native

import "base:runtime"
import "core:mem/virtual"
import assets ".."

Format :: enum u32 { Archive, Overlay, Metadata, Definitions, Pak, Doom, Wad, Bsp }
Data :: struct {
	entries: []assets.Entry,
	meta: assets.Meta,
	defs: assets.Definitions,
	records: []assets.Record,
	triangles: []assets.Triangle,
}

@(export)
fb_assets_check :: proc "c"(path: string, data: []byte, kind: u32, err: ^assets.Error) {
	context = runtime.default_context()
	if kind == 0 {
		err^ = {assets.virtual_path(path),.Path}
		return
	}
	if kind == 3 || kind == 4 {
		err^ = {assets.cart_path(path) if kind==3 else assets.media_path(path),.Path}
		return
	}
	err^ = {assets.relative_path(path),.Path}
	if err.reason == "" && kind == 2 { err^ = {assets.signature(path,data),.Asset} }
}

@(export)
fb_assets_pack :: proc "c"(kind: Format, input: ^Data, dest: ^assets.Destination, err: ^assets.Error) {
	context = runtime.default_context()
	a: virtual.Arena
	defer virtual.arena_destroy(&a)
	context.allocator = virtual.arena_allocator(&a)
	context.temp_allocator = context.allocator
	err.kind = .Asset
	switch kind {
	case .Archive: _,err.reason = assets.pack(input.entries,dest^)
	case .Overlay: _,err^ = assets.encode_changes(input.entries,dest^)
	case .Metadata: _,err.reason = assets.pack_meta(input.meta,dest^)
	case .Definitions: _,err.reason = assets.pack_defs(input.defs,dest^)
	case .Pak, .Doom, .Wad, .Bsp: err.reason = "read-only format"
	}
}

@(export)
fb_assets_read :: proc "c"(kind: Format, raw: []byte, out: ^Data, err: ^assets.Error) -> ^virtual.Arena {
	context = runtime.default_context()
	a := new(virtual.Arena)
	context.allocator = virtual.arena_allocator(a)
	context.temp_allocator = context.allocator
	err.kind = .Asset
	switch kind {
	case .Archive: out.entries,err.reason = assets.mount(raw)
	case .Overlay: out.entries,err^ = assets.decode_changes(raw)
	case .Metadata: out.meta,err.reason = assets.read_meta(raw)
	case .Definitions: out.defs,err.reason = assets.read_defs(raw)
	case .Pak: out.records, err.reason = assets.directory(raw, .Pak)
	case .Doom: out.records, err.reason = assets.directory(raw, .Doom)
	case .Wad: out.records, err.reason = assets.directory(raw, .Wad)
	case .Bsp: out.triangles, err.reason = assets.bsp29(raw)
	}
	return a
}

@(export)
fb_assets_release :: proc "c"(a: ^virtual.Arena) {
	context = runtime.default_context()
	virtual.arena_destroy(a)
	free(a)
}

@(export)
fb_assets_scan :: proc "c"(bytes: []byte, profile: assets.Profile, out: ^assets.Module, err: ^assets.Error) {
	context = runtime.default_context()
	out^,err.reason = assets.scan(bytes,profile)
	err.kind = .Asset
}

@(export)
fb_assets_mip :: proc "c"(lump, palette, dst: []byte) -> bool {
	context = runtime.default_context()
	return assets.expand_mip(lump, palette, dst)
}

@(export)
fb_assets_rom :: proc "c"(rom: []byte, err: ^assets.Error) {
	context = runtime.default_context()
	err^ = {assets.normalize_rom(rom), .Asset}
}

@(export)
fb_assets_grant_pages :: proc "c"(min_kib,pref_kib,initial,maximum,policy,engine: u32, result: ^u32) -> bool {
	ok: bool
	result^,ok = assets.grant_pages(min_kib,pref_kib,initial,maximum,policy,engine)
	return ok
}
