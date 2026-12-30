package player

import "core:unicode/utf8"
import w "../../../../core/wasm"
import "../platform"

Controls :: struct {
	events: [dynamic]w.Event,
	modifiers: u32,
	view: w.Viewport,
	armed, requested, has_text, typing: bool,
}

viewport :: proc(c: ^Controls, view: w.Viewport) {
	if view == c.view { return }
	c.view = view
	append(&c.events, w.Event(view))
}

pointer :: proc(c: ^Controls, point: w.Pointer) {
	// Adjacent motion is additive. Never collapse over a button or wheel edge.
	if point.kind == 0 && len(c.events) != 0 {
		prev := &c.events[len(c.events)-1]
		if old, ok := prev^.(w.Pointer); ok && old.kind == 0 && old.buttons == point.buttons {
			next := point
			next.delta += old.delta
			prev^ = next
			return
		}
	}
	append(&c.events, w.Event(point))
}

cancel :: proc(c: ^Controls) {
	if c.armed && c.requested { pointer(c, {kind=4}) }
	c.armed = false
}

text :: proc(c: ^Controls, src: string) {
	// SDL owns the string only until the next pump. Split between codepoints.
	for at := 0; at < len(src); {
		chunk: w.Text
		end := min(len(src), at + len(chunk.bytes))
		for end > at && end < len(src) && src[end]&0xc0 == 0x80 { end -= 1 }
		if end == at || !utf8.valid_string(src[at:end]) { return }
		chunk.count = u32(copy(chunk.bytes[:], src[at:end]))
		append(&c.events, w.Event(chunk))
		at = end
	}
}

route :: proc(c: ^Controls, event: platform.Event, relative: bool) {
	#partial switch event.kind {
	case .Key:
		if event.code == 41 && event.state == 1 { cancel(c) }
		c.modifiers = event.mods
		append(&c.events, w.Event(w.Key{event.code,event.state,event.mods}))
	case .Text:
		text(c, string(event.text))
	case .Blur:
		c.modifiers, c.armed = 0, false
		pointer(c, {kind=4})
	case .Motion:
		if relative { pointer(c, {delta=event.delta,buttons=event.code}) }
	case .Pointer:
		if event.state == 1 { c.armed = true }
		point := w.Pointer{event.pos, event.delta, event.wheel, event.code, event.state}
		if relative { point.pos, point.delta = {}, {} }
		pointer(c, point)
	}
}

consume :: proc(c: ^Controls, count: int) {
	if count < len(c.events) { copy(c.events[:], c.events[count:]) }
	resize(&c.events, len(c.events)-count)
}
