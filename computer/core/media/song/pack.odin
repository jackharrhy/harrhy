package song

import "core:fmt"
import "core:math"
import "core:slice"
import le "core:encoding/endian"
import "../wave"

Stats :: struct {
	warnings: []string,
	metadata, wavebank, unique, saved, samples: int,
	codecs: [wave.Codec]int,
	min_snr: f64,
}
Packed :: struct { data: []byte, stats: Stats, err: string }

@(private)
words :: proc(data: []byte, values: []u16) {
	for v,i in values { le.put_u16(data[2*i:],.Little,v) }
}
@(private)
word :: proc(data: []byte, value: int) { le.put_u32(data,.Little,u32(value)) }

@(private)
order :: proc(a,b: Cell) -> bool {
	if a.row != b.row { return a.row < b.row }
	if a.track != b.track { return a.track < b.track }
	return a.column < b.column
}

@(private)
encode_instrument :: proc(d: []byte, ins: ^Instrument, sample, env, points: int) {
	label(d[:12], ins.name)
	words(d[12:], {ins.gain, u16(sample), u16(len(ins.samples))})
	d[18], d[19], d[20], d[21] = u8(ins.bus), transmute(u8)ins.mod, u8(ins.transpose), u8(points)
	le.put_u16(d[22:],.Little,u16(env))
	d[24], d[25], d[26], d[27] = ins.sustain, ins.start, ins.end, ins.modes
	le.put_u16(d[28:],.Little,ins.fade)
	words(d[30:],ins.ahdsr[:])
	words(d[40:],ins.volume[:])
	words(d[46:],ins.pitch[:])
	words(d[52:],ins.lfo[0][:])
	words(d[56:],ins.lfo[1][:])
	copy(d[60:64],ins.pan_lfo[:])
}

@(private)
Blob :: struct { offset: int, encoded: wave.Encoded }

@(private)
descriptor :: proc(d: []byte, s: ^Sample, b: Blob) {
	d[37] = u8(s.new_note)
	word(d,b.offset)
	word(d[4:],len(b.encoded.data))
	word(d[8:],len(s.pcm))
	le.put_u32(d[12:],.Little,s.start)
	le.put_u32(d[16:],.Little,s.end)
	le.put_u32(d[20:],.Little,s.rate)
	d[24], d[25], d[26], d[27] = u8(b.encoded.codec), u8(s.loop), s.low, s.high
	d[28], d[29], d[36] = s.base, u8(s.transpose), u8(s.bus)
	words(d[30:],{u16(s.tune),s.gain,u16(s.pan)})
}

// Plan the tables and assign an offset to each unique waveform in first-use
// order. The PCM bytes are borrowed for exact equality until this call returns.
pack :: proc(song: ^Song, mode: wave.Mode) -> Packed {
	if len(song.orders) == 0 || len(song.patterns) == 0 || len(song.instruments) == 0 {
		return {err="song must have at least one order, pattern, and instrument"}
	}
	if song.tracks == 0 || song.tracks > MAX_TRACKS { return {err=fmt.aprintf("invalid num_tracks=%d",song.tracks)} }
	counts := [Section]int{.Cells=0,.Samples=0,.Envelope=0,.Orders=len(song.orders), .Patterns=len(song.patterns), .Instruments=len(song.instruments), .DSP=len(song.presets)}
	for p in song.patterns { counts[.Cells] += len(p.cells) }
	for &ins in song.instruments {
		counts[.Samples] += len(ins.samples)
		if len(ins.envelope) > 255 { return {err="too many envelope points per instrument"} }
		counts[.Envelope] += len(ins.envelope)
	}
	offsets: [Section]int
	size := HEADER
	for count,k in counts {
		if count > 65535 { return {err=fmt.aprintf("too many %s for FBS1 v1 (%d)",NAMES[k],count)} }
		offsets[k] = size
		size += count*STRIDES[k]
	}
	gain_at := 0
	if len(song.gains) > 0 {
		gain_at = size
		size = (size+int(song.tracks)*2+3)&~3
	}
	stats := Stats{warnings=song.warnings[:], metadata=size, min_snr=math.inf_f64(1)}
	blobs: map[string]Blob
	for &ins in song.instruments {
		for &s in ins.samples {
			if len(s.pcm) == 0 { continue }
			key := string(slice.reinterpret([]byte,s.pcm))
			if key in blobs { stats.saved += len(s.pcm); continue }
			stats.samples += len(s.pcm)
			if u64(stats.samples) > u64(max(u32)) { return {err="FBS1 sample count overflow"} }
			enc := wave.encode(s.pcm, s.rate, mode)
			size = (size+3)&~3
			blobs[key] = {size,enc}
			size += len(enc.data)
			if u64(size) > u64(max(u32)) { return {err="FBS1 wavebank overflow"} }
			stats.codecs[enc.codec] += 1
			stats.min_snr = min(stats.min_snr,enc.snr)
		}
	}
	stats.unique, stats.wavebank = len(blobs), size-stats.metadata
	data := make([]byte, size)
	copy(data,"FBS1")
	words(data[4:],{1,song.flags,song.bpm})
	data[10], data[11], data[12], data[13] = song.lpb, song.tpl, song.tracks, song.buses
	le.put_u16(data[14:],.Little,song.gain)
	word(data[16:],stats.samples)
	label(data[20:36],song.title)
	for count,k in counts {
		d := data[36+int(k)*8:]
		word(d,offsets[k])
		words(d[4:],{u16(count),u16(STRIDES[k])})
	}
	word(data[92:],gain_at)
	if gain_at > 0 {
		for i in 0..<int(song.tracks) {
			v := song.gains[i] if i < len(song.gains) else 256
			le.put_u16(data[gain_at+i*2:],.Little,v)
		}
	}
	for o,i in song.orders {
		d := data[offsets[.Orders]+8*i:]
		le.put_u16(d,.Little,o.pattern)
		// The first order's reserved word carries the XM loop destination.
		if i == 0 && int(song.restart) < len(song.orders) { le.put_u16(d[2:],.Little,song.restart) }
		le.put_u32(d[4:],.Little,o.muted)
	}
	cell := 0
	for &p,i in song.patterns {
		d := data[offsets[.Patterns]+12*i:]
		le.put_u16(d,.Little,p.rows)
		word(d[4:],cell)
		word(d[8:],len(p.cells))
		rows := slice.clone(p.cells)
		slice.stable_sort_by(rows,order)
		for c in rows {
			v := data[offsets[.Cells]+12*cell:]
			le.put_u16(v,.Little,c.row)
			v[2], v[3], v[4], v[5] = c.track, c.column, c.note, c.instrument
			v[6], v[7], v[8], v[9], v[10] = u8(c.volume), c.level, u8(c.effect), c.param, c.present
			cell += 1
		}
	}
	env, sample := 0,0
	for &ins,i in song.instruments {
		encode_instrument(data[offsets[.Instruments]+64*i:], &ins, sample, env, len(ins.envelope))
		for &point in ins.envelope {
			words(data[offsets[.Envelope]+4*env:],point[:])
			env += 1
		}
		for &s in ins.samples {
			descriptor(data[offsets[.Samples]+40*sample:], &s, blobs[string(slice.reinterpret([]byte,s.pcm))])
			sample += 1
		}
	}
	for &preset,i in song.presets {
		d := data[offsets[.DSP]+16*i:]
		d[0],d[1],d[2] = u8(preset.bus), u8(preset.device), 1
		words(d[4:],preset.params[:])
	}
	for _,b in blobs { copy(data[b.offset:],b.encoded.data) }
	return {data, stats, ""}
}

// Never publish a converted bank until the runtime reader accepts it.
pack_checked :: proc(s: ^Song, mode: wave.Mode) -> Packed {
	image := pack(s, mode)
	if image.err == "" { _, image.err = inspect(image.data) }
	return image
}
