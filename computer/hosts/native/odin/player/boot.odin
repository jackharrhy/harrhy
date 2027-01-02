package player

import "core:encoding/endian"
import a "../../../../core/assets"
import w "../../../../core/wasm"
import session "../../../../shared/session"
import e "../../../../core/wasm/wasmtime"
import "../memory"
import p "../presenter"

System :: struct {
	runtime: e.Runtime,
	force_portable: bool,
	validator: []byte,
	available: u64,
}

Image :: struct {
	cart: []byte,
	expected: a.Digest,
	mounts: []w.Mount,
}

boot :: proc(s: ^w.Session, sys: System, image: Image, size: [2]u32, gpu: p.Adapter, desktop: ^w.Desktop = nil, events := false, clipboard := false, graph:^session.Graph=nil) -> string {
	m, why := a.scan(image.cart,.Compile)
	if why != "" { return why }
	if m.bom_end-m.bom_at != 144 { return "missing FBM1" }
	bom := image.cart[m.bom_at:m.bom_end]
	min_ram, _ := endian.get_u32(bom[8:],.Little)
	min_assets, _ := endian.get_u32(bom[72:],.Little)
	min_pages := max(m.initial,u32((u64(min_ram)+63)/64))
	budget, fits := memory.offer(sys.available,min_pages,min_assets,max(u32)/1024)
	if !fits { return "insufficient backing for declared minima" }
	features := u32(0x3f_ffff) | gpu.features<<22
	FILES :: 8
	INTENTS :: 16
	EVENTS :: 4
	authority := u32(FILES|INTENTS) if desktop != nil || clipboard else u32(FILES)
	if events { authority |= EVENTS }
	offer := w.Offer{size.x,size.y,budget.pages,budget.assets_kib,features,authority,gpu.texture_edge,gpu.storage_bytes,gpu.device_profile}
	mount_library(s,graph)
	return w.boot(s,sys.runtime,offer,nil,sys.validator,image.cart,image.expected,image.mounts,desktop)
}
