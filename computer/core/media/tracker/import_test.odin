package tracker

import "core:mem/virtual"
import "core:testing"
import "core:strings"
import play "../../../shared/song"
import "../../xmp"

// A plain four-channel MOD, one calibration pulse and two orders sharing a pattern.
@(test)
mod_import :: proc(t: ^testing.T) {
	arena: virtual.Arena
	defer virtual.arena_destroy(&arena)
	context.allocator = virtual.arena_allocator(&arena)
	context.temp_allocator = context.allocator
	data: [1084+1024+32]byte
	copy(data[:], "Probe")
	copy(data[20:], "Pulse")
	data[43], data[45], data[49] = 16, 64, 1
	data[950] = 2
	copy(data[1080:], "M.K.")
	data[1084], data[1085], data[1086] = 1, 172, 16
	data[2108] = 64
	packed := pack(data[:])
	testing.expect(t, packed.err == "", packed.err)
	if packed.err != "" { return }
	data = {}
	scratch: [play.SCRATCH_BYTES]byte
	d, why := play.open_document(packed.data, scratch[:])
	testing.expect(t, why == "", why)
	if why != "" { return }
	testing.expect(t, strings.trim_space(d.title) == "Probe" && play.orders(&d) == 2)
	testing.expect(t, play.events(&d, 0) == 1 && play.events(&d, 1) == 1)
	a, b := play.event(&d, 0, 0), play.event(&d, 1, 0)
	testing.expect(t, a != nil && a == b)
	if a == nil { return }
	note := a.note
	testing.expect(t, play.edit(&d, 1, 0, .Pitch, 1) && a.note == note+1)
	testing.expect(t, play.edit(&d, 0, 0, .Pitch, -1) && b.note == note)
	g: play.Graph
	defer play.destroy(&g)
	testing.expect(t, play.prepare(&g, d.data) == "")
	play.play(&g)
	buf: [128]play.Stereo
	play.render(&g, buf[:])
	testing.expect(t, buf[0] != {})
}

@(test)
reject_garbage :: proc(t: ^testing.T) {
	_, empty := xmp.open_memory(nil)
	testing.expect(t, empty == -xmp.ERROR_INVALID)
	junk: [1500]byte
	_, err := xmp.open_memory(junk[:])
	testing.expect(t, err < 0)
}
