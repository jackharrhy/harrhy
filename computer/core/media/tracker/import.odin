// Native import only. The caller supplies an arena, as with media.pack.
// No libxmp pointers, playback state or editor model escape this adapter.
package tracker

import "core:fmt"
import "core:math"
import "core:strings"
import "../../xmp"
import "../song"
import "../wave"

ENABLED :: #config(COMPUTER_LIBXMP, false)

@(private)
label :: proc(bytes: []i8) -> string {
	b := cast([^]byte)raw_data(bytes)
	n := 0
	for n < len(bytes) && b[n] != 0 { n += 1 }
	return strings.clone(strings.trim_space(string(b[:n])))
}

@(private)
decode :: proc(src: ^xmp.Sample) -> (song.Sample, string) {
	s := song.Sample{rate = 8363, bus = song.MASTER}
	if src.flg & (xmp.SAMPLE_STEREO | xmp.SAMPLE_SYNTH | xmp.SAMPLE_LOOP_REVERSE | xmp.SAMPLE_SLOOP) != 0 {
		return {}, "unsupported stereo, synthesized, reverse or sustain-loop sample"
	}
	if src.len <= 0 { return s, "" }
	if src.data == nil || src.lps < 0 || src.lpe < src.lps || src.lpe > src.len { return {}, "invalid module sample" }
	s.start, s.end = u32(src.lps), u32(src.lpe)
	if src.flg & xmp.SAMPLE_LOOP != 0 && s.end > s.start {
		s.loop = .Ping_Pong if src.flg & xmp.SAMPLE_LOOP_BIDIR != 0 else .Forward
	}
	s.pcm = make([]i16, src.len)
	if src.flg & xmp.SAMPLE_16BIT != 0 {
		copy(s.pcm, (cast([^]i16)src.data)[:src.len])
	} else {
		for &v, i in s.pcm { v = i16(src.data[i]) << 8 }
	}
	return s, ""
}

@(private)
instrument :: proc(s: ^song.Song, src: ^xmp.Instrument, pcm: []song.Sample, shift, keys, base: int) -> (song.Instrument, string) {
	ins := song.instrument(label(src.name[:]))
	ins.fade = u16(clamp(src.rls/2, 0, 65535))
	if src.nsm == 0 { return ins, "" }
	if src.sub == nil || src.nsm < 0 { return {}, "invalid instrument" }
	if src.pei.flg & xmp.ENVELOPE_ON != 0 || src.fei.flg & xmp.ENVELOPE_ON != 0 {
		song.warn(s, "pan or frequency envelope skipped")
	}
	e := &src.aei
	ins.sustain, ins.start, ins.end = u8(e.sus), u8(e.lps), u8(e.lpe)
	if e.flg & xmp.ENVELOPE_ON != 0 && e.npt > 0 {
		if e.npt > len(e.data)/2 { return {}, "invalid envelope" }
		ins.mod += {.Envelope}
		if e.flg & xmp.ENVELOPE_SUS != 0 { ins.mod += {.Sustain} }
		if e.flg & xmp.ENVELOPE_LOOP != 0 { ins.mod += {.Loop} }
		ins.envelope = make([][2]u16, e.npt)
		for &pt, i in ins.envelope {
			pt = {u16(e.data[2*i]), u16(u32(clamp(e.data[2*i+1], 0, 64))*65535/64)}
		}
	}
	zones: [dynamic]song.Sample
	for lo := 0; lo < keys; {
		slot := src._map[lo+shift]
		hi := lo+1
		for hi < keys && src._map[hi+shift] == slot { hi += 1 }
		if i32(slot.ins) < src.nsm {
			sub := &src.sub[slot.ins]
			if sub.sid < 0 || int(sub.sid) >= len(pcm) { return {}, "invalid sample index" }
			v := pcm[sub.sid]
			v.low, v.high, v.base = u8(lo), u8(hi-1), u8(60-shift)
			v.transpose, v.tune = i8(clamp(sub.xpo+i32(slot.xpo), -128, 127)), i16(sub.fin)
			v.gain = song.gain(f32(sub.vol)/f32(base))
			if sub.pan >= 0 { v.pan = i16(math.round((f32(min(sub.pan, 255))/127.5-1)*32767)) }
			if sub.vde != 0 && sub.vra != 0 { song.warn(s, "auto-vibrato skipped") }
			append(&zones, v)
		}
		lo = hi
	}
	ins.samples = zones[:]
	return ins, ""
}

@(private)
event :: proc(s: ^song.Song, e: xmp.Event, shift, keys, base: int) -> song.Cell {
	c := song.Cell{instrument = e.ins}
	switch e.note {
	case xmp.KEY_OFF: c.note = song.NOTE_OFF
	case xmp.KEY_CUT: c.note = 122
	case xmp.KEY_FADE:
		c.note = song.NOTE_OFF
		song.warn(s, "key fade approximated by release")
	case 0:
	case:
		n := int(e.note)-shift
		if n > 0 && n <= keys { c.note = u8(n) } else { song.warn(s, "note out of range") }
	}
	if e.vol > 0 {
		c.volume, c.level = .Set, u8(min((int(e.vol)-1)*128/base, 128))
	}
	// libxmp normalizes column effects into a second command. The extended
	// opcodes come from the pinned libxmp src/effects.h.
	if e.f2t != 0 || e.f2p != 0 {
		if c.volume == .None && e.f2t == 0xa4 {
			c.volume = .Down if e.f2p < 16 else .Up
			c.level = 2 * (e.f2p if e.f2p < 16 else e.f2p>>4)
		} else if c.volume == .None && e.f2t == 8 {
			c.volume, c.level = .Pan, (e.f2p>>4)*17
		} else { song.warn(s, "unrepresentable secondary effect") }
	}
	switch e.fxt {
	case 0xa3, 0xab: c.effect, c.param, c.present = .Speed, e.fxp, 1
	case 0x8e: c.effect, c.param, c.present = .Break, e.fxp, 1
	case: c.effect, c.param, c.present = song.tracker_effect(e.fxt, e.fxp)
	}
	if e.fxt != 0 && c.effect == .None { song.warn(s, "unrepresentable tracker effect") }
	return c
}

read :: proc(data: []byte) -> (song.Song, string) {
	module, err := xmp.open_memory(data)
	if err < 0 { return {}, fmt.aprintf("libxmp load error %d", err) }
	defer xmp.close(&module)
	m := module.info.mod
	base := int(module.info.vol_base)
	if m.chn < 1 || m.chn > song.MAX_TRACKS || m.ins < 1 || m.ins > 255 ||
	   m.pat < 1 || m.len < 1 || m.len > len(m.xxo) || base <= 0 || m.smp < 0 {
		return {}, "module dimensions cannot be represented in the composition"
	}
	s := song.Song{title = label(m.name[:]), flags = 1, tracks = u8(m.chn), buses = 1,
	               gain = song.gain(1/math.sqrt(f32(m.chn))), bpm = u16(clamp(m.bpm, 32, 255)*100),
	               lpb = 4, tpl = u8(clamp(m.spd, 1, 31))}
	shift, keys, count := 0, 120, int(m.pat)
	if strings.has_prefix(string(data), "Extended Module: ") {
		// The XM loader adds one blank pattern and shifts key indices up an octave.
		shift, keys = 12, 96
		if count > 1 && len(data) >= 72 && count == int(song.u16_at(data, 70))+1 { count -= 1 }
	} else {
		song.warn(&s, "module uses the linear tracker pitch, channel and effect model")
	}
	if m.rst >= 0 && m.rst < m.len { s.restart = u16(m.rst) }
	s.orders = make([]song.Order, m.len)
	for &order, i in s.orders {
		if int(m.xxo[i]) >= count { return {}, "unsupported order marker or missing pattern" }
		order.pattern = u16(m.xxo[i])
	}
	s.patterns = make([]song.Pattern, count)
	for &p, pi in s.patterns {
		pat := m.xxp[pi]
		if pat == nil || pat.rows <= 0 || pat.rows > 65535 { return {}, "invalid pattern length" }
		p.rows = u16(pat.rows)
		cells: [dynamic]song.Cell
		for ch in 0..<int(m.chn) {
			for e, row in xmp.events(m, pi, ch) {
				if e == {} { continue }
				c := event(&s, e, shift, keys, base)
				if c == {} { continue }
				c.row, c.track = u16(row), u8(ch)
				append(&cells, c)
			}
		}
		p.cells = cells[:]
	}
	pcm := make([]song.Sample, m.smp)
	for &sample, i in pcm {
		v, why := decode(&m.xxs[i])
		if why != "" { return {}, why }
		sample = v
	}
	s.instruments = make([]song.Instrument, m.ins)
	for &ins, i in s.instruments {
		v, why := instrument(&s, &m.xxi[i], pcm, shift, keys, base)
		if why != "" { return {}, why }
		ins = v
	}
	return s, ""
}

// Use the same serializer and validator as the built-in readers.
pack :: proc(data: []byte, mode: wave.Mode = .Pcm16) -> song.Packed {
	s, err := read(data)
	if err != "" { return {err = err} }
	return song.pack_checked(&s, mode)
}
