// A handle and epoch identify one incarnation of a pane. Never carry input,
// focus, a poster or an asynchronous result over to another incarnation.
package stitch_session

import res "../resource"

EMPTY :: 0
BOOTING :: 1
LIVE :: 2
PAUSED :: 3
FAULT :: 4
REVOKED :: 5
DORMANT :: 6
BASE :: 1
REMOTE :: 0x20000
SLAB :: 4

Slot :: struct {
	handle, epoch, state, flags, app, role: u32,
	size: [2]u32,
	paused, attached, shareable, secret, retired: bool,
	pins: u32,
	inputs, name: string,
    offer: res.Offer,
}
Slots :: []Slot

Request :: struct {
	op, port, handle: u32,
	args: [3]u32,

}
Effect :: enum u32 {
	Ignore, Launch, Close, Pause, Resume, Start, Restore, Remote, Audio, Theme, Link, Unlink, Socket,
}
Decision :: struct {
	effect: Effect,
	port, app, executor: u32,
	size: [2]u32,
	state: u32,
	topology, attach, keep_poster: bool,
}

lookup :: proc(slots: ^Slots, handle, epoch: u32) -> int {
	i := int(handle&65535) - BASE
	if i < 0 || i >= len(slots^) { return -1 }
	s := slots[i]
	if s.state == EMPTY || s.handle != handle || s.epoch != epoch || epoch == 0 { return -1 }
	return i
}

wake :: proc(s: Slot, action: u32) -> Decision {
	if s.state != DORMANT { return {} }
	d := Decision{app=s.app, size=s.size, topology=true, keep_poster=true}
	if s.flags&REMOTE != 0 {
		if action == 3 { d.effect = .Start; return d }
		probe := (s.flags>>18)&3
		if action == 0 && (probe == 3 || probe == 0) { return {} }
		d.effect = .Remote
		d.attach = action == 1 || action == 0 && probe == 1
	} else {
		d.effect = .Restore
		d.attach = action != 2
	}
	return d
}

control :: proc(slots: ^Slots, r: Request) -> Decision {
	a,b,c := r.args[0],r.args[1],r.args[2]
	switch r.op {
	case 1:
		if r.port >= u32(len(slots^)) || slots[r.port].retired { return {} }

		return {effect=.Launch, port=r.port, app=a, size={b,c}, topology=true}
	case 6:
		if a >= u32(len(slots^)) && a != max(u32) { return {} }
		return {effect=.Audio, port=a}
	case 8: return {effect=.Theme}
	case 9: return {effect=.Link}
	case 10: return {effect=.Unlink}
	}
	port := lookup(slots,r.handle,a)
	if port < 0 { return {} }
	s := slots[port]
	d := Decision{port=u32(port), app=s.app, size=s.size}
	owner := ((s.flags>>8)&7) | ((s.flags>>17)&8)
	switch r.op {
	case 11:
        if s.state==LIVE && !s.secret && owner==0 && c==0 { d.effect=.Socket }
	case 2: d.effect, d.topology = .Close, true
	case 3:
		if s.state == LIVE { d.effect, d.state = .Pause, PAUSED }
	case 4:
		if s.state == DORMANT {
			d = wake(s,b)
			d.port = u32(port)
		} else if s.paused {
			d.effect = .Resume
			d.state = LIVE if s.attached else BOOTING
		}
	case 5:
		d.effect, d.executor, d.topology = .Start, owner, true
		if b >= 64 { d.size[0] = b }
		if c >= 64 { d.size[1] = c }
	case 7:
		if b == owner || b >= 16 || b != 0 && (!s.shareable || s.secret) { return {} }
		d.effect, d.executor, d.topology = .Start, b, true
	}
	return d
}

Delivery :: enum u32 { Drop, Key, Text, Pointer, Open, Resize }
Input :: struct {
	handle, epoch, kind: u32,
	args: [6]u32,
	has_text: bool,
}
Routed :: struct {
	delivery: Delivery,
	port: u32,
	args: [6]u32,
	focus, gesture, arm, cancel: bool,
}

route :: proc(slots: ^Slots, r: Input, dpr: u32) -> Routed {
	i := lookup(slots,r.handle,r.epoch)
	if i < 0 || slots[i].state == DORMANT { return {} }
	u := r.args
	d := Routed{port=u32(i), args=u}
	if r.kind == 0 {
		d.delivery = .Resize
		for j in 0..<2 { d.args[j] = clamp(u[j],64,4096) }
		if u[2] < 25 { d.args[2] = dpr }
		return d
	}
	if slots[i].paused || slots[i].state == PAUSED { return {} }
	switch r.kind {
	case 1:
		d.delivery, d.focus = .Key, true
		d.arm = u[1] == 1 && u[0] != 41 && u[0] < 224 && u[2]&14 == 0
		d.gesture = u[1] == 1 && u[0] == 6 && u[2]&10 != 0
	case 2: if r.has_text { d.delivery, d.focus = .Text, true }
	case 3: d.delivery, d.focus, d.gesture, d.arm = .Pointer, u[5]==1, u[5]==1, u[5]==1
	case 4: d.delivery, d.cancel, d.args = .Pointer, true, {0,0,0,0,0,4}
	case 5: d.delivery = .Open
	}
	return d
}

allocate :: proc(next: ^u32) -> u32 {
	if next^ == max(u32) || next^ == 0 { return 0 }
	next^ += 1
	return next^-1
}

retire :: proc(generation: ^u16) -> bool {
	if generation^ == max(u16) { return true }
	generation^ += 1
	return false
}
