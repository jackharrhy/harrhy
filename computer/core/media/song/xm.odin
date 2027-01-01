package song

import "core:fmt"
import "core:math"
import "core:strings"

@(private)
xm_volume :: proc(v: u8) -> (Volume,u8) {
	switch v {
	case 0x10..=0x50: return .Set, (v-0x10)*2
	case 0x60..=0x6f: return .Down, (v&15)*2
	case 0x70..=0x7f: return .Up, (v&15)*2
	case 0xc0..=0xcf: return .Pan, (v&15)*17
	}
	return .None,0
}

tracker_effect :: proc(op,v: u8) -> (Effect,u8,u8) {
	set := u8(v != 0)
	switch op {
	case 0: if v != 0 { return .Arpeggio,v,1 }
	case 1: return .Porta_Up,v,set
	case 2: return .Porta_Down,v,set
	case 3: return .Tone_Porta,v,set
	case 4: return .Vibrato,v,set
	case 8: return .Pan,v,1
	case 9: return .Offset,v,set
	case 10: return .Volume_Slide,v,set
	case 11: return .Jump,v,1
	case 12: return .Volume,min(v,64)*2,1
	case 13: return .Break,(v>>4)*10+(v&15),1
	case 14:
		x := v&15
		switch v>>4 {
		case 1: return .Fine_Up,x,u8(x!=0)
		case 2: return .Fine_Down,x,u8(x!=0)
		case 6: return .Pattern_Loop,x,1
		case 9: return .Retrig,x,1
		case 10: return .Volume_Up,x,u8(x!=0)
		case 11: return .Volume_Down,x,u8(x!=0)
		case 12: return .Cut,x,1
		case 13: return .Delay,x,1
		case 14: return .Pattern_Delay,x,1
		}
	case 15: return .Speed,v,1
	case 27: return .Multi_Retrig,v,set
	}
	return .None,0,0
}

XM_Cell :: [5]u8

// Preserve raw operands, even for effects the player does not yet implement.
xm_cell :: proc(bytes: []byte) -> (XM_Cell, []byte, bool) {
        if len(bytes) == 0 { return {},nil,false }
        packed := bytes
		raw: [5]u8
		mask := packed[0]
		if mask&128 == 0 {
			if len(packed) < 5 { return {},nil,false }
			copy(raw[:],packed[:5])
			packed = packed[5:]
		} else {
			packed = packed[1:]
			for &field,k in raw {
				if mask&(1<<uint(k)) != 0 {
					if len(packed) == 0 { return {},nil,false }
					field, packed = packed[0], packed[1:]
				}
			}
		}
        return raw,packed,true
}

@(private)
xm_pattern :: proc(data: []byte, tracks: int, p: ^Pattern, s: ^Song) -> (int,string) {
	if len(data) < 9 { return 0,"XM truncated pattern header" }
	header, size := int(u32_at(data,0)), int(u16_at(data,7))
	if header < 9 || header > len(data)-size { return 0,"XM truncated pattern data" }
	p.rows = max(1,u16_at(data,5))
	cells: [dynamic]Cell
	packed := data[header:header+size]
	i := 0
	for len(packed) > 0 && i < int(p.rows)*tracks {
        raw, rest, ok := xm_cell(packed)
        if !ok { return 0,"XM truncated cell" }
        packed = rest
		c := Cell{row=u16(i/tracks), track=u8(i%tracks), instrument=raw[1]}
		i += 1
		if raw[0] <= 96 { c.note = raw[0] }
		else if raw[0] == 97 { c.note = NOTE_OFF }
		c.volume, c.level = xm_volume(raw[2])
		c.effect, c.param, c.present = tracker_effect(raw[3],raw[4])
		if raw[0] > 97 { warn(s,"XM invalid note skipped") }
		if raw[2] != 0 && c.volume == .None { warn(s,fmt.aprintf("XM volume column %Xx skipped",raw[2]>>4)) }
		if raw[3] != 0 && c.effect == .None { warn(s,fmt.aprintf("XM effect %X skipped",raw[3])) }
		if c.note != 0 || c.instrument != 0 || c.volume != .None || c.effect != .None { append(&cells,c) }
	}
	p.cells = cells[:]
	return header+size,""
}

@(private)
xm_sample :: proc(s: ^Sample, h, data: []byte) {
	wide := h[14]&16 != 0
	n := len(data)>>u8(wide)
	s.pcm = make([]i16,n)
	sum: i16
	for &sample,i in s.pcm {
		// Delta accumulation wraps at the sample's original precision.
		d := i16(u16_at(data,2*i)) if wide else i16(data[i])<<8
		sum += d
		sample = sum
	}
	start := u32_at(h,4)>>u8(wide)
	length := u32_at(h,8)>>u8(wide)
	s.end = u32(min(u64(start)+u64(length), u64(n)))
	s.start = min(start,s.end)
	if length > 0 && s.end > s.start {
		switch h[14]&3 {
		case 1: s.loop = .Forward
		case 2,3: s.loop = .Ping_Pong
		}
	}
	s.rate, s.base, s.bus = 8363,48,MASTER
	s.transpose,s.tune = i8(h[16]),i16(i8(h[13]))
	s.gain = u16(min(h[12],64))*4
	s.pan = i16(math.round((f32(h[15])/127.5-1)*32767))
}

@(private)
xm_instrument :: proc(d: []byte, ins: ^Instrument, project: ^Song) -> (int,string) {
	if len(d) < 29 { return 0,"XM truncated instrument header" }
	size, n := int(u32_at(d,0)), int(u16_at(d,27))
	if size < 29 || size > len(d) { return 0,"XM invalid instrument size" }
	ins^ = instrument(strings.trim(string(d[4:26])," \t\n\r\x00"))
	ins.fade = 1024
	if n == 0 { return size,"" }
	if size < 243 { return 0,"XM truncated instrument envelope" }
	stride := int(u32_at(d,29))
	if stride < 40 || n > (len(d)-size)/stride { return 0,"XM truncated sample header" }
	if d[234]&1 != 0 { warn(project,"XM panning envelope skipped") }
	if d[237] != 0 && d[238] != 0 { warn(project,"XM instrument auto-vibrato skipped") }
	if d[225] > 12 { warn(project,"XM volume envelope truncated to 12 points") }
	ins.sustain,ins.start,ins.end,ins.fade = d[227],d[228],d[229],u16_at(d,239)
	if d[233]&1 != 0 && d[225] != 0 {
		ins.mod += {.Envelope}
		if d[233]&2 != 0 { ins.mod += {.Sustain} }
		if d[233]&4 != 0 { ins.mod += {.Loop} }
		ins.envelope = make([][2]u16,min(12,int(d[225])))
		for &pt,i in ins.envelope {
			v := min(64,u32(u16_at(d,131+4*i)))
			pt = {u16_at(d,129+4*i),u16(v*65535/64)}
		}
	}
	pos := size+stride*n
	samples := make([]Sample,n)
	for &s,i in samples {
		h := d[size+i*stride:][:40]
		if h[14]&0x20 != 0 || h[17] == 0xad { return 0,"XM stereo or compressed sample not supported" }
		if h[14]&16 != 0 { warn(project,"XM 16-bit sample offsets interpreted in frames") }
		count := int(u32_at(h,0))
		if count > len(d)-pos { return 0,"XM truncated sample PCM data" }
		xm_sample(&s,h,d[pos:pos+count])
		pos += count
	}
	// XM maps each key independently. FBS1 plays every matching zone, so
	// split repeated samples into disjoint runs sharing one waveform.
	keys := d[33:129]
	zones: [dynamic]Sample
	for lo := 0; lo < len(keys); {
		slot := int(keys[lo])
		hi := lo+1
		for hi < len(keys) && keys[hi] == keys[lo] { hi += 1 }
		if slot < n {
			zone := samples[slot]
			zone.low, zone.high = u8(lo), u8(hi-1)
			append(&zones, zone)
		} else { warn(project,"XM unmapped key range skipped") }
		lo = hi
	}
	ins.samples = zones[:]
	return pos,""
}

read_xm :: proc(data: []byte) -> (Song,string) {
	if len(data) < 80 || string(data[:17]) != "Extended Module: " { return {},"not a valid FastTracker II .xm file" }
	tracks := int(u16_at(data,68))
	if tracks == 0 || tracks > MAX_TRACKS { return {},fmt.aprintf("XM has %d tracks, expected 1 to %d",tracks,MAX_TRACKS) }
	n := clamp(int(u16_at(data,64)),1,256)
	count, instruments := int(u16_at(data,70)), int(u16_at(data,72))
	pos := 60+int(u32_at(data,60))
	if pos < 80+n || pos > len(data) { return {},"XM truncated order table" }
	// Equal-power headroom for the independent XM channels. FBS1 still
	// carries the master gain explicitly, as it does for Renoise projects.
	master := gain(1/math.sqrt(f32(tracks)))
	s := Song{title=strings.trim(string(data[17:37])," \t\n\r\x00"), flags=1, tracks=u8(tracks), buses=1, gain=master,
	          bpm=clamp(u16_at(data,78),32,255)*100, lpb=4, tpl=u8(clamp(u16_at(data,76),1,31))}
	if u16_at(data,74)&1 == 0 { warn(&s,"XM Amiga pitch table approximated with linear periods") }
	if int(u16_at(data,66)) < n { s.restart = u16_at(data,66) }
	if s.title == "" { s.title = "XM MODULE" }
	orders: [dynamic]Order
	for index in data[80:80+n] {
		if int(index) < max(1,count) { append(&orders,Order{u16(index),0}) } else { warn(&s,"XM invalid order skipped") }
	}
	if len(orders) == 0 { append(&orders,Order{}) }
	s.orders = orders[:]
	if count > (len(data)-pos)/9 { return {},"XM truncated pattern header" }
	s.patterns = make([]Pattern,count)
	for &p in s.patterns {
		used,err := xm_pattern(data[pos:],tracks,&p,&s)
		if err != "" { return {},err }
		pos += used
	}
	if instruments > (len(data)-pos)/29 { return {},"XM truncated instrument header" }
	s.instruments = make([]Instrument,instruments)
	for &ins in s.instruments {
		used,err := xm_instrument(data[pos:],&ins,&s)
		if err != "" { return {},err }
		pos += used
	}
	return s,""
}
