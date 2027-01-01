// Validate the entire image before sizing the player or touching a live one.
// Tables borrow the caller's immutable data, including any future stride padding.
package playback

import "core:slice"

@(private)
Table :: struct { data: []byte, count, stride: int }

@(private)
Image :: struct {
	t: [Section]Table,
	xm: bool,
	restart, bpm, lpb, tpl, tracks, columns, buses, decoded, delay: int,
	master: f32,
	gains: [MAX_TRACKS]f32,
}

@(private)
read16 :: proc(d: []byte, i: int) -> int {
	return int(d[i]) | int(d[i+1])<<8
}

@(private)
read32 :: proc(d: []byte, i: int) -> u32 {
	return u32(read16(d,i)) | u32(read16(d,i+2))<<16
}

@(private)
at :: proc(t: Table, i: int) -> []byte { return t.data[i*t.stride:][:t.stride] }

@(private)
gain :: proc(d: []byte, i: int) -> f32 { return f32(read16(d,i))/256 }

@(private)
directory :: proc(im: ^Image, d: []byte) -> string {
	if len(d) < HEADER || u64(len(d)) > u64(max(u32)) || string(d[:4]) != "FBS1" || read16(d,4) != 1 || read16(d,6) > 3 {
		return "FBS1 header, version or flags"
	}
	im.xm = d[6]&1 != 0
	im.bpm, im.lpb, im.tpl = read16(d,8), int(d[10]), int(d[11])
	im.tracks, im.columns, im.buses = int(d[12]), 1, int(d[13])
	if im.tracks < 1 || im.tracks > MAX_TRACKS || im.buses == 0 || im.bpm < 3200 || im.bpm > 40000 ||
	   im.lpb < 1 || im.lpb > 32 || im.tpl < 1 || im.tpl > 32 { return "FBS1 tracks, buses or tempo" }
	if read32(d,16) > 8*1024*1024 { return "SMP decoded bank exceeds 16 MiB" }
	im.decoded, im.master = int(read32(d,16)), gain(d,14)
	end := HEADER
	names,strides := NAMES,STRIDES
	for &t,k in im.t {
		i := 36+8*int(k)
		t.count, t.stride = read16(d,i+4), read16(d,i+6)
		if t.count == 0 {
			if k == .Orders || k == .Patterns || k == .Instruments { return names[k] }
			continue
		}
		// The compiler writes these consecutively. Bound via subtraction
		// before multiplying count by stride, including on wasm32.
		pos := int(read32(d,i))
		if pos < end || pos > len(d) || t.stride < strides[k] || t.count > (len(d)-pos)/t.stride { return names[k] }
		end = pos+t.stride*t.count
		t.data = d[pos:end]
	}
	g := int(read32(d,92))
	if g != 0 && (g < end || g > len(d)-im.tracks*2) { return "FBS1 track gains" }
	for i in 0..<im.tracks { im.gains[i] = gain(d,g+2*i) if g != 0 else 1 }
	if g != 0 { end = g+im.tracks*2 }
	if im.t[.Instruments].count > 255 { return "INS count" }
	if im.t[.DSP].count > 255 { return "DSP count" }
	if im.t[.Samples].count > 4096 { return "SMP count" }
	for i in 0..<im.t[.Samples].count {
		s := at(im.t[.Samples],i)
		n, start, stop, rate := read32(s,8), read32(s,12), read32(s,16), read32(s,20)
		if n > u32(im.decoded) || rate < 1 || rate > 384000 || s[26] > s[27] || s[27] > 119 || s[28] > 119 ||
		   s[37] > u8(New_Note.Continue) || (int(s[36]) >= im.buses && s[36] != 255) { return "SMP zone, action, rate or bus" }
		if s[25] > 2 || start > stop || stop > n || (s[25] != 0 && start == stop) { return "SMP loop" }
		size: u32
		switch s[24] {
		case 0: size = 2*n
		case 1: size = 9*((n+15)/16)
		case 2: size = n
		case: return "SMP unsupported codec"
		}
		offset := int(read32(s,0))
		if size != read32(s,4) || size > 0 && (offset < end || offset > len(d)-int(size)) { return "SMP waveform span" }
	}
	return ""
}

@(private)
sequence :: proc(im: ^Image) -> string {
	o, pat, cells := im.t[.Orders], im.t[.Patterns], im.t[.Cells]
	if im.xm {
        im.restart = read16(at(o,0),2)
        if im.restart >= o.count { return "ORD restart position" }
    }
    for i in 0..<o.count {
		d := at(o,i)
		if read16(d,0) >= pat.count || read32(d,4)>>uint(im.tracks) != 0 { return "ORD pattern or mute mask" }
	}
	cursor := 0
	for i in 0..<pat.count {
		d := at(pat,i)
		count := int(read32(d,8))
		if read16(d,0) == 0 || read32(d,4) != u32(cursor) || count < 0 || count > cells.count-cursor {
			return "PAT rows or cells"
		}
		last := -1
		for j in cursor..<cursor+count {
			c := at(cells,j)
			key := read16(c,0)*384+int(c[2])*12+int(c[3])
			if key <= last || read16(c,0) >= read16(d,0) || int(c[2]) >= im.tracks || c[3] >= 12 {
				return "CEL order, row, track or column"
			}
			last = key
			im.columns = max(im.columns,int(c[3])+1)
			if c[4] > 122 || int(c[5]) > im.t[.Instruments].count { return "CEL note or instrument" }
			if c[6] > u8(Volume.Pan) || c[8] > u8(Effect.Multi_Retrig) || c[10] > 1 ||
			   Effect(c[8]) == .Pattern_Delay && (c[9] > 15 || c[10] != 1) ||
			   Volume(c[6]) == .Set && c[7] > 128 || Effect(c[8]) == .Volume && c[9] > 128 ||
			   Effect(c[8]) == .Jump && int(c[9]) >= o.count { return "CEL volume, effect or jump" }
		}
		cursor += count
	}
	if cursor != cells.count { return "PAT unreferenced cells" }
	return ""
}

@(private)
routing :: proc(im: ^Image) -> string {
	env, ins, dsp := im.t[.Envelope], im.t[.Instruments], im.t[.DSP]
	for i in 0..<ins.count {
		d := at(ins,i)
		if read16(d,14)+read16(d,16) > im.t[.Samples].count || int(d[18]) >= im.buses { return "INS samples or bus" }
		n, start := int(d[21]), read16(d,22)
		m := transmute(bit_set[Mod;u8])d[19]
		if start+n > env.count || d[27]&~u8(131) != 0 ||
		   (.Envelope in m || d[27]&128 != 0) && n == 0 ||
		   .Envelope in m && d[27]&128 != 0 ||
		   .Sustain in m && (.Envelope not_in m || int(d[24]) >= n) ||
		   .Loop in m && (.Envelope not_in m || d[25] > d[26] || int(d[26]) >= n) { return "INS envelope" }
		for j in start+1..<start+n {
			if read16(at(env,j),0) <= read16(at(env,j-1),0) { return "ENV point order" }
		}
	}
	for i in 0..<dsp.count {
		d := at(dsp,i)
		if d[0] != 255 && int(d[0]) >= im.buses || d[1] > u8(Device.Maximizer) || d[2] > 1 { return "DSP bus, opcode or flags" }
		if d[2] != 0 { im.delay += delay_frames(d) }
		if im.delay > 4*RATE { return "DSP delay budget" }
	}
	return ""
}

// A sorted span index makes aliases cheap and catches overlaps. Blank slots
// have no decoded storage. The same bank can back several disjoint key zones.
@(private)
Span :: struct { offset, size, frames, codec, slot: int }

@(private)
spans :: proc(im: ^Image) -> ([]Span,string) {
	t := im.t[.Samples]
	sorted,err := make([]Span,t.count)
	if err != nil { return nil,"SMP span allocation" }
	for &s,i in sorted {
		d := at(t,i)
		s = {int(read32(d,0)),int(read32(d,4)),int(read32(d,8)),int(d[24]),i}
	}
	slice.sort_by(sorted,proc(a,b: Span) -> bool { return a.offset < b.offset })
	prev := Span{offset=-1}
	total := 0
	for s in sorted {
		if s.frames == 0 { continue }
		if s.offset == prev.offset {
			if s.codec != prev.codec || s.frames != prev.frames { delete(sorted); return nil,"SMP mismatched alias" }
			continue
		}
		if s.offset < prev.offset+prev.size || s.frames > im.decoded-total { delete(sorted); return nil,"SMP overlap or sample count" }
		total += s.frames
		prev = s
	}
	if total != im.decoded { delete(sorted); return nil,"SMP decoded count" }
	return sorted,""
}

@(private)
inspect :: proc(d: []byte) -> (Image,[]Span,string) {
	im: Image
	if err := directory(&im,d); err != "" { return {},nil,err }
	if err := sequence(&im); err != "" { return {},nil,err }
	if err := routing(&im); err != "" { return {},nil,err }
	sorted,err := spans(&im)
	return im,sorted,err
}

validate :: proc(d: []byte) -> string {
	_,sorted,err := inspect(d)
	delete(sorted)
	return err
}
