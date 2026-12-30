package stitch_session

Launch :: struct {
	port, generation, executor, flags: u32,
	size: [2]u32,
	dormant, checkpoint, remote: bool,
}
Opening :: struct {
	handle, flags, state: u32,
	size: [2]u32,
}

opening :: proc(l: Launch) -> Opening {
	if l.port >= PORTS || l.generation == 0 || l.generation > u32(max(u16)) || l.executor >= 16 { return {} }
	o := Opening{handle=(l.generation<<16) | (BASE+l.port), flags=l.flags&255, state=BOOTING}
	for &v,i in o.size { v = clamp(l.size[i],64,4096) }
	if l.dormant {
		o.state = DORMANT
		if l.checkpoint { o.flags |= 0x10000 }
		if l.remote { o.flags |= REMOTE }
	} else {
		o.flags |= ((l.executor&7)<<8) | ((l.executor&8)<<17)
	}
	return o
}

ready :: proc(flags: ^u32, paused: bool) -> u32 {
	flags^ &~= 0xf0000
	return PAUSED if paused else LIVE
}

readable :: proc(slots: ^Slots, t: ^Table, reader: i32, target: u32) -> bool {
	if target >= u32(len(slots^)) || reader >= i32(len(slots^)) || !valid(slots[target]) { return false }
	if reader == i32(target) { return true }
	if slots[target].secret { return false }
	if reader < 0 { return true }
	role := slots[reader].role
	if role == DOCS || role == LAUNCHER { return true }
	if t.count > u32(len(t.items)) { return false }
	for w in t.items[:t.count] {
		if w.src_port == target && w.dst_port == u32(reader) && w.src_pin == 1 && w.dst_pin == 2 && current(slots[:],w) { return true }
	}
	return false
}

// A nested desktop has one owner. Replacing that lease releases all held
// input before the runtime drops the previous display.
Display :: struct {
	previous, owner: [3]u32,
	before, focus: f32,
	paused, running: bool,
}
Display_Action :: struct {
	release, replace, boot, step: bool,
}

project :: proc(d: Display) -> Display_Action {
	replace := d.previous != d.owner
	step := d.owner[2] != 0 && !d.paused
	return {
		release=replace || step && d.before > 0 && d.focus <= 0,
		replace=replace, boot=step && (replace || !d.running), step=step,
	}
}

Pointer :: struct {
	viewport, display: [2]u32,
	xy, delta: [2]f32,
	focus: f32,
}
map_pointer :: proc(p: ^Pointer) -> bool {
	if min(p.viewport[0],p.viewport[1],p.display[0],p.display[1]) == 0 || !(p.focus > 0) { return false }
	scale := max(p.focus*f32(p.viewport[0])/f32(p.display[0]), 1.1920929e-7)
	for &x,i in p.xy {
		x = (x-f32(p.viewport[i])/2)/scale + f32(p.display[i])/2
		if !(x >= 0 && x < f32(p.display[i])) { return false }
		p.delta[i] /= scale
	}
	return true
}
