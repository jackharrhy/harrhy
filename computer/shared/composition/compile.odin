package composition

import "core:mem"
import "core:slice"
import source "../../core/media/song"

// The asset owner keeps the PCM bank alive for the renderer. None of the
// temporary authoring model, encoder tables or warnings escape this call.
compile :: proc(bytes: []byte, read: proc([]byte) -> (source.Song, string) = source.read_xm) -> []byte {
	if len(bytes) < 80 || !is_xm(bytes) { return nil }
	owner:=context.allocator
	arena:mem.Dynamic_Arena
	mem.dynamic_arena_init(&arena)
	defer mem.dynamic_arena_destroy(&arena)
	context.allocator=mem.dynamic_arena_allocator(&arena)
	context.temp_allocator=context.allocator
	xm,err:=read(bytes)
	if err!="" || len(xm.orders)!=int(source.u16_at(bytes,64)) {return nil}
	packed:=source.pack_checked(&xm,.Pcm16)
	if packed.err!="" {return nil}
	return slice.clone(packed.data,owner)
}
