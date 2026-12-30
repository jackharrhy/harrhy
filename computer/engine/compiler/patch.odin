// In a patch the changed row is supplied and all other rows come from
// the last accepted document. A structural splice shifts only ordinals.
// The index owns its strings independently of retained brush snapshots.
package compiler

import "core:slice"
import "../lighting"
import "../source"
import "../world"

@(private)
shift :: proc(ids: []int,at,delta: int) -> []int {
	result := slice.clone(ids)
	for &id in result { if id >= at { id += delta } }
	return result
}

@(private)
patch :: proc(b: ^Build,src: ^world.Input) -> string {
	ch := b.input.change
	at,n := ch.at,len(b.old.solids)
	delta := 1 if ch.kind == .Insert else -1 if ch.kind == .Remove else 0
	if !b.input.preview || b.old.catalog == nil || !b.old.index.reusable ||
	   len(src.brushes) != n+delta || at < 0 || at >= n+max(0,delta) {
		return "invalid brush patch"
	}
	b.catalog = share(b.old.catalog)
	b.index = b.old.index
	b.resources = slice.clone(b.resources)
	for &r,i in b.resources {
		if i == at && delta >= 0 { continue }
		old := i if i < at else i-delta
		r.doc = b.old.solids[old].value.doc
		src.brushes[i] = r.doc
	}
	if delta == 0 {
		old,next := b.old.solids[at].value.doc,src.brushes[at]
		if !source.movable(old,next) { return "invalid brush move" }
		b.index.sampling += lighting.estimate(next)-lighting.estimate(old)
		b.move = at
		return ""
	}
	d := src.brushes[at] if delta > 0 else b.old.solids[at].value.doc
	if !source.inert(d) { return "expected an inert brush" }
	if delta > 0 { b.index.sampling += lighting.estimate(d) }
	else { b.index.sampling -= lighting.estimate(d) }
	previous := b.index.items
	items := make([]world.Item,n+delta)
	copy(items[:at],previous[:at])
	copy(items[at+max(0,delta):],previous[at-min(0,delta):])
	b.index.items = items
	b.index.fields = shift(b.index.fields,at,delta)
	b.index.prints = shift(b.index.prints,at,delta)
	b.index.cuts = shift(b.index.cuts,at,delta)
	return ""
}
