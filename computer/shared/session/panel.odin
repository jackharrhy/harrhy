// FB-PIN / FPB1. Names, button counts and service pads come from the
// admitted circuit. A drive cannot select another device in the same epoch.
package stitch_session

import "core:bytes"
import le "core:encoding/endian"

Panel_Kind :: enum u32 { Keypad, Registers, Terminal, Peripheral }
Panel_Grant :: struct {
	name: [32]byte,
	kind: Panel_Kind,
	buttons, contacts: u32,
    switches: u32,
    rom: bool,
}

Panel_State :: struct {
	packets: u64,
	slot, epoch, revision: u32,
}

Panel_Drive :: struct {
	slot, buttons: u32,
	contact: u16,
	enabled, plugged, reset: bool,
	registers: [5]byte,
	keys: u32,
}

Panel_Sample :: struct {
	packets: u64,
	pins, width, height: u32,
	live, linked: bool,
	mask: u8,
	registers: [5]byte,
}

panel_grant :: proc(grants: []Panel_Grant, g: Panel_Grant) -> string {
	if g.name[0] == 0 || g.name[31] != 0 || g.buttons > 32 ||
	   (g.contacts > 0 && g.kind != .Terminal) { return "invalid panel grant" }
	for previous in grants {
		if g.name == previous.name { return "duplicate panel grant" }
		if g.kind == .Keypad && previous.kind == .Keypad { return "ambiguous panel grant" }
	}
	return ""
}

// Decode into a proposed drive. No invalid packet can advance the circuit,
// repair a wire or replace a previously admitted board.
panel_drive :: proc(grants: []Panel_Grant, state: Panel_State, epoch: u32, data: []byte, port: u32 = 0) -> (drive: Panel_Drive, error: string) {
	n := len(data)
	if epoch == 0 || (n != 12 && n < 44) { return {}, "invalid FPB1 panel frame" }
	for &g,i in grants {
		if g.kind == .Keypad {
			if n != 12 { continue }
		} else if n == 12 || !bytes.equal(g.name[:],data[12:44]) {
			continue
		}
		drive.slot, drive.reset = u32(i), epoch != state.epoch
		drive.buttons = le.unchecked_get_u32le(data)
		power := le.unchecked_get_u16le(data[4:])
		drive.enabled = power == 1
		drive.contact = le.unchecked_get_u16le(data[6:])
		if power > 1 || le.unchecked_get_u32le(data[8:]) != port ||
		   (g.buttons < 32 && drive.buttons >> g.buttons != 0) {
			return {}, "invalid panel drive"
		}
		if !drive.reset && drive.slot != state.slot { return {}, "panel changed within a room epoch" }
		if drive.contact != 0 && (drive.reset || g.contacts == 0 ||
		   (drive.contact != max(u16) && u32(drive.contact) > g.contacts)) {
			return {}, "invalid panel drive"
		}
		switch g.kind {
		case .Keypad:
		case .Registers:
			if n != 52 || data[44] > 1 || data[50] != 0 || data[51] != 0 {
				return {}, "invalid register sample"
			}
			drive.plugged = data[44] == 1
			copy(drive.registers[:],data[45:50])
            limits := [5]u8{4,1,1,1,3}
            for value,j in drive.registers { if value > limits[j] { return {}, "invalid register sample" } }
		case .Terminal:
			if n > 4096 { return {}, "terminal input overflow" }
			if drive.enabled { drive.keys = u32(n-44) }
		case .Peripheral:
			// Switch word, optional cold ROM, then length-prefixed local jack frames.
			if n < 50 { return {}, "short peripheral drive" }
			rom := int(le.unchecked_get_u16le(data[48:]))
            if (rom != 0 && !g.rom) || le.unchecked_get_u32le(data[44:]) >> g.switches != 0 { return {}, "ungranted peripheral input" }
			if rom > n-50 || n-rom > 4096 || (rom > 0 && !drive.reset) { return {}, "invalid ROM mount" }
			for at := 50+rom; at < n; {
				if n-at < 2 { return {}, "short jack frame" }
				size := int(le.unchecked_get_u16le(data[at:]))
				if size == 0 || size > 1536 || size > n-at-2 { return {}, "invalid jack frame" }
				at += size+2
			}
		}
		return
	}
	return {}, "ungranted panel"
}

// Commit one board sample. A powered-off CRT loses its image, even if the
// first scan after power returns has the same packet number.
panel_reply :: proc(state: ^Panel_State, kind: Panel_Kind, s: ^Panel_Sample, pcm: []f32, out: []byte) -> int {
	header := 8 if kind == .Keypad else 16
	if len(pcm) > 2*48000/60 || len(out) < header+4*len(pcm) { return 0 }
	if s.width > u32(max(u16)) || s.height > u32(max(u16)) { return 0 }
	for &b in out[:header] { b = 0 }
	_ = le.put_u32(out,.Little,state.epoch)
	_ = le.put_u32(out[4:],.Little,s.pins)
	switch kind {
	case .Keypad:
	case .Registers:
		out[8],out[9] = u8(s.linked),s.mask
		copy(out[10:15],s.registers[:])
	case .Terminal, .Peripheral:
		if s.live && s.packets != 0 {
			if s.packets != state.packets {
				state.packets = s.packets
				state.revision = max(1,state.revision+1)
			}
			_ = le.put_u32(out[8:],.Little,state.revision)
			_ = le.put_u16(out[12:],.Little,u16(s.width))
			_ = le.put_u16(out[14:],.Little,u16(s.height))
		} else { state.packets = 0 }
	}
	for value,i in pcm { _ = le.put_u32(out[header+4*i:],.Little,transmute(u32)value) }
	return header+4*len(pcm)
}
