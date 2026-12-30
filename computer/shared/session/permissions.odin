// Roles come from the trusted catalogue. A cartridge cannot acquire powers
// by naming itself after a system application or sending its event IDs.
package stitch_session

LAUNCHER :: 1
DOCS :: 2
PROBE :: 3
GLOBE :: 5

Grants :: struct {
	launch, preset, wire, network: bool,
}
Event :: struct {
	id, target: u32,
	data: []byte,
}
Operation :: enum u32 { None, Gpio, Select, Cut, Scope, Network }
Instruction :: struct {
	op: Operation,
	a, b, c: u32,
}

grants :: proc(role: u32, secret, vacancy, requested: bool) -> Grants {
	return {
		launch = role == LAUNCHER,
		preset = (role == DOCS || role == SLAB) && vacancy && !requested,
		wire = role == SLAB,
		network = role == GLOBE && !secret,
	}
}

event :: proc(role, index: u32, g: Grants, e: Event) -> Instruction {
	if index >= 16 { return {} }
	if g.network && index < 8 && e.id == 0x464e_4554 { return {op=.Network} }
	if g.wire && e.id == 0x534c_4232 && e.target < 4 && len(e.data) == 4 {
		action: u32le
		copy((cast([^]byte)&action)[:4], e.data)
		return {.Select,e.target,u32(action),0}
	}
	if len(e.data) != 12 { return {} }
	words: [3]u32le
	copy((cast([^]byte)&words)[:size_of(words)], e.data)
	a,b,c := u32(words[0]),u32(words[1]),u32(words[2])
	if g.wire && e.id == 0x534c_4231 && a < 4 { return {.Gpio,a,b,c} }
	if role == PROBE {
		switch e.id {
		case 0x3142_5250: return {.Cut,a,b,c}
		case 0x3242_5250: return {.Scope,min(a,3),b,c&1}
		}
	}
	return {}
}

can_cut :: proc(slots: ^Slots, t: ^Table, src, dst: u32) -> bool {
	if max(src,dst) >= u32(len(slots^)) || slots[src].secret || slots[dst].role != PROBE || t.count > u32(len(t.items)) { return false }
	for w in t.items[:t.count] {
		if w.src_port == src && w.dst_port == dst && w.src_pin == 1 && w.dst_pin == 2 && current(slots[:],w) { return true }
	}
	return false
}

copy_allowed :: proc(src, focus, gesture: u32, elapsed_ns: u64) -> bool {
	return src < PORTS && src == focus && src == gesture && elapsed_ns <= 1_500_000_000
}

Pair :: struct {
	board, tool: i32,
}

pair :: proc(slots: ^Slots, board: u32, slab: bool) -> Pair {
	p := Pair{-1,-1}
	role: u32 = SLAB if slab else PROBE
	for s,i in slots^ {
		if s.state < BOOTING || s.state > PAUSED { continue }
		if p.board < 0 && s.app == board { p.board = i32(i) }
		if p.tool < 0 && s.role == role { p.tool = i32(i) }
	}
	return p
}
