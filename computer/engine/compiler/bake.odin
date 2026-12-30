// Retain just the packaged data. The solver, source tree and diagnostic
// views can be released immediately after each map, even for a large game.
package compiler

import "core:slice"
import "core:strings"
import "../cartridge"

bake :: proc(id, text: string, tree: int, out: ^Output) -> cartridge.Room {
	assert(out.err == "" && len(out.data) != 0)
	room := cartridge.Room{
		id = strings.clone(id),
		source = slice.clone(transmute([]byte)text),
		image = slice.clone(out.data),
		tree = tree,
		contacts = out.contact_bytes,
		faces = out.faces,
		actors = out.actors, mills = out.mills, mounts = out.mounts,
		wires = out.wires,
		traces = out.traces,
		controller = strings.clone(out.controller),
		named = out.named,
		reflectors = slice.clone(out.reflectors), sea = out.sea, fog = out.fog, optics = out.lens,
	}
	doc := &room.document
	doc.cuts = slice.clone(out.document.cuts)
	doc.brushes = slice.clone(out.document.brushes)
	for &cut in doc.cuts { cut.cells = slice.clone(cut.cells) }
	for &brush in doc.brushes {
		brush.cells = slice.clone(brush.cells)
		brush.matches = slice.clone(brush.matches)
	}
	return room
}
