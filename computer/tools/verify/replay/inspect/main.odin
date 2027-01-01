// Optional local import check. Keep the original file and all PCM in memory.
package main

import "core:fmt"
import "core:mem/virtual"
import "core:os"
import "core:strings"
import media "../../../../core/media"
import "../../../../core/media/song"
import "../../../../core/media/tracker"
import comp "../../../../shared/composition"
import play "../../../../shared/song"

main :: proc() {
	if len(os.args) != 2 { fmt.eprintln("expected one module"); os.exit(2) }
	arena: virtual.Arena
	defer virtual.arena_destroy(&arena)
	context.allocator = virtual.arena_allocator(&arena)
	context.temp_allocator = context.allocator
	data, err := os.read_entire_file(os.args[1], context.allocator)
	if err != nil { fmt.eprintln(err); os.exit(1) }
	score, why := tracker.read(data)
	if why != "" { fmt.eprintln(why); os.exit(1) }
	for warning in score.warnings { fmt.eprintln(warning) }
	packed := song.pack(&score, .Pcm16)
	if packed.err != "" { fmt.eprintln(packed.err); os.exit(1) }
	scratch: [play.SCRATCH_BYTES]byte
	doc, msg := play.open_document(packed.data, scratch[:])
	if msg != "" { fmt.eprintln(msg); os.exit(1) }
	fmt.println("orders", play.orders(&doc), "patterns", len(score.patterns), "channels", score.tracks,
	            "instruments", len(score.instruments), "cells", doc.im.t[.Cells].count)
	if strings.has_prefix(string(data), "Extended Module: ") {
		control := media.pack(data, "xm", "", .Pcm16)
		if control.err != "" { fmt.eprintln(control.err); os.exit(1) }
		a, issue := play.open_document(control.data, scratch[:])
		if issue != "" { fmt.eprintln(issue); os.exit(1) }
		for k in play.Section {
			x, y := a.im.t[k].data, doc.im.t[k].data
			diff := abs(len(x)-len(y))
			for v, i in x[:min(len(x),len(y))] { diff += int(v != y[i]) }
			fmt.println(k, "different bytes", diff)
			if k == .Instruments && diff > 0 {
				for j in 0..<play.STRIDES[.Instruments] {
					n := 0
					for i := j; i < min(len(x),len(y)); i += play.STRIDES[.Instruments] {
						n += int(x[i] != y[i])
					}
					if n > 0 { fmt.println("instrument field offset", j, "count", n) }
				}
			}
		}
		fmt.println("same entire bank", string(control.data) == string(packed.data))
		_, size := comp.scan(data)
		dense := make([]byte, size)
		_, written := comp.scan(data, dense)
		doc_xm, valid := comp.scan(dense, dense=true)
		if size == 0 || written != size || valid != size { os.exit(1) }
		cell := &comp.cells(&doc_xm, comp.pattern(&doc_xm, 0))[0]
		old := cell^
		if !comp.stamp(cell, 0, -1, 0, doc_xm.instruments) { os.exit(1) }
		changed := comp.compile(dense, tracker.read)
		cell^ = old
		restored := comp.compile(dense, tracker.read)
		if len(changed) == 0 || string(restored) != string(packed.data) || string(changed) == string(restored) {
			fmt.eprintln("composition edit or restoration failed")
			os.exit(1)
		}
		fmt.println("shared composition edit and recompile passed")
	}
	for i in 0..<play.orders(&doc) {
		if play.events(&doc, i) == 0 { continue }
		before := play.event(&doc, i, 0)^
		if !play.edit(&doc, i, 0, .Pitch, 1) || play.validate(doc.data) != "" ||
		   !play.edit(&doc, i, 0, .Pitch, -1) || play.event(&doc, i, 0)^ != before { os.exit(1) }
		fmt.println("edit and undo passed")
		return
	}
	fmt.eprintln("no editable events")
	os.exit(1)
}
