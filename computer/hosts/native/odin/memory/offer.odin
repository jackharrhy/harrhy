// Negotiate address ranges against a snapshot of the host's free bytes.
// Growth still requires a live lease. Ranges need not be resident together.
package memory

PAGE :: 65536
COPIES :: 2 // retained host image and potential device copy

Offer :: struct {
	cpu_floor, graphics_floor: u64,
	pages, assets_kib: u32,
}

graphics_charge :: proc "contextless"(floor: u64, bytes: u32) -> u64 {
	return max(floor, u64(bytes)*COPIES)
}

offer :: proc "contextless"(available: u64, pages, assets_kib, preferred_kib: u32) -> (o: Offer, ok: bool) {
	addressable :: min(u64(max(int)), u64(max(u32)))
	o.cpu_floor = u64(pages)*PAGE
	o.graphics_floor = u64(assets_kib)*1024*COPIES
	if o.cpu_floor + o.graphics_floor > available || o.cpu_floor > addressable ||
	   o.graphics_floor/COPIES > addressable || assets_kib > preferred_kib {
		return o, false
	}
	o.pages = u32(min(available-o.graphics_floor, addressable)/PAGE)
	image_bytes := min((available-o.cpu_floor)/COPIES, addressable)
	o.assets_kib = min(u32(image_bytes/1024), preferred_kib)
	return o, true
}
