// Host authoring model. Only the explicit byte writer defines the board ABI.
package song

import "core:math"
import wire "../../../shared/song"

MAX_TRACKS :: wire.MAX_TRACKS
NOTE_OFF :: wire.NOTE_OFF
Volume :: wire.Volume
Effect :: wire.Effect
Mod :: wire.Mod
Bus :: wire.Bus
DRY :: wire.DRY
MASTER :: wire.MASTER
Device :: wire.Device
Loop :: wire.Loop
New_Note :: wire.New_Note

Order :: struct { pattern: u16, muted: u32 }
Cell :: struct {
	row: u16,
	track, column, note, instrument: u8,
	volume: Volume,
	level: u8,
	effect: Effect,
	param, present: u8,
}
Pattern :: struct { rows: u16, cells: []Cell }
Sample :: struct {
	new_note: New_Note,
	pcm: []i16,
	rate, start, end: u32,
	loop: Loop,
	low, high, base: u8,
	transpose: i8,
	tune, pan: i16,
	gain: u16,
	bus: Bus,
}
Instrument :: struct {
	pan_lfo: [4]u8,
	name: string,
	gain: u16,
	bus: Bus,
	mod: bit_set[Mod; u8],
	transpose: i8,
	sustain, start, end, modes: u8,
	fade: u16,
	ahdsr: [5]u16,
	volume, pitch: [3]u16,
	lfo: [2][2]u16,
	envelope: [][2]u16,
	samples: []Sample,
}
Preset :: struct { bus: Bus, device: Device, params: [6]u16 }
Song :: struct {
	title: string,
	warnings: [dynamic]string,
	flags, bpm, gain, restart: u16,
	lpb, tpl, tracks, buses: u8,
	gains: []u16,
	orders: []Order,
	patterns: []Pattern,
	instruments: []Instrument,
	presets: []Preset,
}

instrument :: proc(name: string) -> Instrument {
	return {name=name, gain=256, ahdsr={0,0,0,65535,40}, volume={65535,65535,0}, pitch={32768,32768,0}}
}

unorm :: proc(v: f32) -> u16 { return u16(math.round(clamp(v,0,1)*65535)) }
gain :: proc(v: f32) -> u16 { return u16(math.round(clamp(v,0,255)*256)) }
ms :: proc(v: f32) -> u16 { return u16(clamp(math.round(v*1000),0,65535)) }
