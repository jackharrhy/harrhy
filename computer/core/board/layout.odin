package board

import "core:fmt"
import "core:strings"
import "../kv3"

// FB_PROBE_CHIP codes from the board socket.
Chip_Kind :: enum u16 {
	Cpu, Linux, Temple, Crt, Dac, Rom, Flash, Pad, Keyboard, Nic,
	Switch, Button, Led, Clock, Nand, And, Or, Xor, Not, Sram, Decoder,
	Latch, Quad_Xor, Quad_And, Quad_Or, Card_Edge, Power_Reg, Shield, Passive, Custom,
}
Chip :: struct {
	id, label, package_name: string,
	kind: Chip_Kind,
	pos, size: [2]f32,
	color: [4]f32,
}
Trace :: struct {
	from, to, layer: string,
	points: [][2]f32,
}
Layout :: struct {
	id,name: string,
	profile, jack: string,
	size: [2]f32,
	keycap: [2]f32, // Closed fascia only. The underlying switch keeps its own package.
	mask: [4]f32,
	screen: [2]u16,
	crt_pixels: [2]u16, // Physical scanout, even on boards without a local bus.
	chips: []Chip,
	wires, links: []Trace,
}

@(private)
chip_name := [Chip_Kind]string{
	.Cpu = "fb_w32", .Linux = "fb_linux", .Temple = "fb_temple", .Crt = "fb_crt", .Dac = "fb_dac", .Rom = "fb_rom", .Flash = "fb_flash",
	.Pad = "fb_pad", .Keyboard = "fb_kbd", .Nic = "fb_nic", .Switch = "switch", .Button = "button", .Led = "led", .Clock = "clock", .Nand = "nand",
	.And = "and", .Or = "or", .Xor = "xor", .Not = "not", .Sram = "sram", .Decoder = "decoder", .Latch = "latch", .Quad_Xor = "quad_xor", .Quad_And = "quad_and",
	.Quad_Or = "quad_or", .Card_Edge = "card_edge", .Power_Reg = "power_reg", .Shield = "rf_shield", .Passive = "passive", .Custom = "custom_ic",
}

@(private)
pair :: proc(d: kv3.Document, at: int, key: string) -> [2]f32 {
	i := kv3.get(d, at, key)
	if i < 0 || d[i].kind != .Vec2 { return {} }
	v := d[i].value.vector
	return {f32(v[0]), f32(v[1])}
}

@(private)
color :: proc(d: kv3.Document, at: int, key: string, fallback: [4]f32) -> [4]f32 {
	i := kv3.get(d, at, key)
	if i < 0 || d[i].kind != .Color { return fallback }
	return cast([4]f32)d[i].value.vector
}

@(private)
traces :: proc(d: kv3.Document, key: string) -> []Trace {
	a := kv3.get(d, 0, key)
	if a < 0 || d[a].kind != .Array { return nil }
	result := make([]Trace, d[a].count)
	i := a+1
	for &t in result {
		t.from = kv3.text(d, i, "from_chip")
		t.to = kv3.text(d, i, "to_chip")
		t.layer = kv3.text(d, i, "layer", "top")
		p := kv3.get(d, i, "points")
		if p >= 0 && d[p].kind == .Array {
			points := make([dynamic][2]f32, 0, d[p].count)
			for j := p+1; j < d[p].next; j = d[j].next {
				if d[j].kind != .Vec2 { continue }
				v := d[j].value.vector
				append(&points, [2]f32{f32(v[0]), f32(v[1])})
			}
			t.points = points[:]
		}
		i = d[i].next
	}
	return result
}

@(private)
dimension :: proc(d: kv3.Document, at: int, key: string, fallback, hi: i64) -> u16 {
	i := kv3.get(d, at, key)
	n := d[i].value.integer if i >= 0 && d[i].kind == .Int else fallback
	return u16(clamp(n, 64, hi))
}

// Only embedded boards may select a register circuit or expose a local bus.
// The program that simulates the board consumes the same .fboard source.
preset :: proc(id: string, document: ^kv3.Document = nil) -> (^Layout, string) {
	for file in #load_directory(#config(BOARD_PRESETS, "presets")) {
		if !strings.has_suffix(file.name, ".fboard") || strings.trim_suffix(file.name, ".fboard") != id { continue }
		return parse_preset(id, string(file.data), document)
	}
	return nil, fmt.aprintf("unknown panel board %s", id)
}

parse_preset :: proc(id, text: string, document: ^kv3.Document = nil) -> (^Layout, string) {
	d, issue := kv3.parse(text)
	if issue.message != "" { return nil, fmt.aprintf("%s: %s", id, issue.message) }
	if kv3.text(d, 0, "id") != id { return nil, "board ID mismatch" }
	b := new(Layout)
	b.id, b.name = kv3.text(d, 0, "id"), kv3.text(d, 0, "name", id)
	b.size = pair(d, 0, "size_mm")
	if kv3.get(d,0,"keycap_mm") >= 0 {
		b.keycap = pair(d,0,"keycap_mm")
		if !(b.keycap.x > 0 && b.keycap.y > 0) { return nil,"invalid keycap dimensions" }
	}
	b.mask = color(d, 0, "mask_color", {0.06, 0.22, 0.15, 1})
	b.wires, b.links = traces(d, "wires"), traces(d, "links")
	b.profile, b.jack = kv3.text(d, 0, "profile"), kv3.text(d, 0, "jack")
	a := kv3.get(d, 0, "chips")
	if a < 0 || d[a].kind != .Array { return nil, "missing board chips" }
	b.chips = make([]Chip, d[a].count)
	i := a+1
	count: [Chip_Kind]int
	screen: [2]u16
	local := true
	for &chip in b.chips {
		chip.id = kv3.text(d, i, "id")
		chip.label = kv3.text(d, i, "label", chip.id)
		chip.package_name = kv3.text(d, i, "package", "qfp")
		chip.pos, chip.size = pair(d, i, "pos_mm"), pair(d, i, "size_mm")
		if chip.size.x <= 0 || chip.size.y <= 0 { return nil, "missing chip dimensions" }
		chip.color = color(d, i, "color", {0.18, 0.92, 0.52, 1})
		name := kv3.text(d, i, "kind")
		for key, kind in chip_name {
			if key == name { chip.kind = kind; break }
		}
		if chip_name[chip.kind] != name { return nil, fmt.aprintf("unknown chip %s", name) }
		count[chip.kind] += 1
		#partial switch chip.kind {
		case .Crt:
			if count[.Crt] == 1 {
				screen = {dimension(d, i, "crt_width", 320, 640), dimension(d, i, "crt_height", 240, 480)}
			}
		case .Keyboard, .Cpu, .Switch, .Rom, .Dac, .Clock, .Button, .Led:
		case: local = false
		}
		i = d[i].next
	}
	terminal := local && count[.Crt] == 1 && count[.Keyboard] == 1 && count[.Cpu] == 1 && count[.Switch] == 1
	if count[.Crt] == 1 { b.crt_pixels = screen }
	if terminal || (kv3.flag(d, 0, "local_bus") && count[.Nic] == 1) { b.screen = screen }
	if document != nil { document^ = d }
	return b, ""
}
