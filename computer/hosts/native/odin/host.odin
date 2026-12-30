package host

import "memory"

@(export)
fb_native_offer :: proc "c"(available: u64, pages, assets, preferred: u32, out: ^memory.Offer) -> bool {
	ok: bool
	out^, ok = memory.offer(available, pages, assets, preferred)
	return ok
}

@(export)
fb_graphics_charge :: proc "c"(floor: u64, bytes: u32) -> u64 {
	return memory.graphics_charge(floor, bytes)
}
