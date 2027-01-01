package playback

import "core:math"

@(private)
Channel :: struct {
	instrument, key, generation, loop_row, repeats: int,
	retrig_count: int,
	memory: [Effect]u8,
	level, pan, pitch, target, phase, modulation: f32,
	panned: bool,
}

@(private)
Voice :: struct {
	channel, generation, track, bus, slot: int,
	ins, zone: []byte,
	pcm: []i16,
	position, step: f64,
	start, stop: int,
	loop: Loop,
	age, release, env_tick, point, segment: int,
	released, dead: bool,
	pan, base, velocity, pitch, level, envelope, fade: f32,
	amplitude: Stereo,
}

@(private)
end_note :: proc(p: ^Graph, index: int, cut, replaced: bool) {
	c := &p.channels[index]
	for &v in p.voices[:p.used] {
		if v.channel != index || v.generation != c.generation || v.dead { continue }
		action := New_Note(v.zone[37])
		if replaced && !p.im.xm && action == .Continue { continue }
		if cut || replaced && (p.im.xm || action == .Cut) {
			v.dead = true
		} else if !v.released {
			v.release,v.released = v.age,true
			m := transmute(bit_set[Mod;u8])v.ins[19]
			if .AHDSR not_in m && .Envelope not_in m { v.dead = true }
		}
	}
	if !replaced {
		if cut { p.stats.cuts += 1 } else { p.stats.released += 1 }
		emit(p,{kind=.Cut if cut else .Off,track=index/p.im.columns,column=index%p.im.columns})
	}
}

@(private)
prune :: proc(p: ^Graph) {
	n := 0
	for &v,i in p.voices[:p.used] {
		if v.dead { continue }
		if i != n { p.voices[n] = v }
		n += 1
	}
	p.used = n
}

@(private)
trigger :: proc(p: ^Graph, index, key, offset: int, reset: bool) {
	c := &p.channels[index]
	if c.instrument == 0 { return }
	end_note(p,index,false,true)
	prune(p)
	c.generation += 1
	c.key, c.pitch, c.target, c.phase = key,f32(key),f32(key),0
	if reset { c.level,c.panned = 1,false }
	source:=p.routes[c.instrument-1].source
    if source==0 {return}
    ins := at(p.im.t[.Instruments],source-1)
	pan := f32(0)
	if ins[27]&128 != 0 {
		step := &p.steps[c.instrument-1]
		pt := at(p.im.t[.Envelope],read16(ins,22)+step^)
		pan = f32(read16(pt,2))/32767.5-1
		step^ = (step^+int(i8(ins[25])))%%int(ins[21])
	}
	first := read16(ins,14)
	for i in first..<first+read16(ins,16) {
		s := at(p.im.t[.Samples],i)
		pcm := p.waves[i]
		if key < int(s[26]) || key > int(s[27]) || offset >= len(pcm) { continue }
		if p.used == len(p.voices) { p.stats.dropped += 1; continue }
		bus := int(s[36]) if s[36] != 255 else int(ins[18])
		g := gain(ins,12)*gain(s,32)
		if p.im.xm {
			g = gain(ins,12)
			if reset { c.level = gain(s,32) }
		}
		fine := i16(read16(s,30))
        if p.im.xm { fine &= ~i16(7) } // FT2 period table has 16 steps per semitone.
        base := f32(int(s[28])-int(i8(ins[20]))-int(i8(s[29])))-f32(fine)/128
		p.voices[p.used] = {
			slot=c.instrument-1,channel=index,generation=c.generation,track=index/p.im.columns,bus=bus,
			start=int(read32(s,12)),stop=int(read32(s,16)),loop=Loop(s[25]),
			ins=ins,zone=s,pcm=pcm,position=f64(offset),base=base,velocity=g/32768,
			pan=pan+f32(i16(read16(s,34)))/32767,fade=1,
		}
		p.used += 1
		p.stats.peak_voices = max(p.stats.peak_voices,p.used)
		p.stats.notes += 1
		emit(p,{kind=.Note,track=index/p.im.columns,column=index%p.im.columns,instrument=c.instrument,sample=i,key=key})
	}
}

@(private)
retrigger :: proc(p: ^Graph, index, mode: int) {
	c := &p.channels[index]
	active := false
	for &v in p.voices[:p.used] {
		if v.channel != index || v.generation != c.generation || v.released { continue }
		active = true
		v.position, v.age = 0,0
	}
	// Short XM one-shots can finish between two retriggers.
	if !active && p.im.xm && c.generation != 0 {
		trigger(p,index,c.key,0,false)
	}
	switch mode {
	case 1..=5: c.level -= f32(int(1)<<uint(mode-1))/64
	case 6: c.level *= 2.0/3.0
	case 7: c.level *= 0.5
	case 9..=13: c.level += f32(int(1)<<uint(mode-9))/64
	case 14: c.level *= 1.5
	case 15: c.level *= 2
	}
	p.stats.retriggers += 1
	emit(p,{kind=.Retrig,track=index/p.im.columns,column=index%p.im.columns})
}

@(private)
process_cell :: proc(p: ^Graph, d: []byte) {
	track := int(d[2])
	index := track*p.im.columns+int(d[3])
	c := &p.channels[index]
	v, level, fx := Volume(d[6]),int(d[7]),Effect(d[8])
	param := int(d[9])
	first := p.tick == 0 && !p.held
	if first && d[10] != 0 {
		if fx == .Vibrato || fx == .Multi_Retrig {
			if param&15 == 0 { param |= int(c.memory[fx])&15 }
			if param>>4 == 0 { param |= int(c.memory[fx])&240 }
		}
		c.memory[fx] = u8(param)
	}
	param = int(c.memory[fx])
	f := f32(param)
	when_note := param if fx == .Delay else 0
	if p.tick == when_note && (first || when_note != 0) {
		if d[5] != 0 { c.instrument = int(d[5]) }
		switch d[4] {
		case 1..=120:
			key := int(d[4])-1
			if fx == .Tone_Porta && (p.im.xm || c.generation != 0) {
                c.target = f32(key)
                if p.im.xm && d[5] != 0 {
                    for &voice in p.voices[:p.used] {
                        if voice.channel != index { continue }
                        c.level,c.panned = gain(voice.zone,32),false
                        voice.pan = f32(i16(read16(voice.zone,34)))/32767
                        voice.env_tick,voice.point,voice.fade,voice.released = 0,0,1,false
                    }
                }
			} else {
				trigger(p,index,key,param*256 if fx == .Offset else 0,d[5] != 0 || !p.im.xm)
			}
		case NOTE_OFF,122: end_note(p,index,d[4] == 122,false)
		case 0:
			if p.im.xm && d[5] != 0 {
				for &voice in p.voices[:p.used] {
					if voice.channel == index { c.level,c.panned = gain(voice.zone,32),false }
				}
			}
		}
		if v == .Set { c.level = f32(level)/128 }
		if v == .Pan { c.pan,c.panned = f32(level)/127.5-1,true }
	}
	// FT2 uses a running counter for Rxy, but E9x counts ticks from
	// the row boundary. See OpenMPT's CSoundFile::RetrigNote.
	if fx == .Multi_Retrig {
		if first && d[5] != 0 { c.retrig_count = 1 }
		if !(first && v == .Set && level != 0) {
			if c.retrig_count >= param&15 && (!first || d[4] == 0) {
				retrigger(p,index,param>>4)
				c.retrig_count = 0
			}
			c.retrig_count += 1
		}
	}
	if first {
		#partial switch fx {
		case .Retrig:
			if p.im.xm && param == 0 && d[4] == 0 { retrigger(p,index,0) }
		case .Speed:
			if param >= 32 { p.bpm = param*100 }
			else if param > 0 { p.tpl = param }
			else { p.next_row = 0; p.jump = p.im.t[.Orders].count }
		case .Jump: p.jump = param
		case .Break: p.next_row = param
		case .Pattern_Delay: p.extra_periods = param
		case .Pattern_Loop:
			if param == 0 {
				c.loop_row = p.row
			} else {
				if c.repeats == 0 { c.repeats = param } else { c.repeats -= 1 }
				if c.repeats > 0 { p.jump,p.next_row = p.order,c.loop_row }
			}
		case .Pan: c.pan,c.panned = f/127.5-1,true
		case .Volume: c.level = f/128
		case .Track_Level: p.levels[track] = p.im.gains[track]*f/192
		case .Fine_Up: c.pitch += f/16
		case .Fine_Down: c.pitch -= f/16
		case .Volume_Up: c.level += f/64
		case .Volume_Down: c.level -= f/64
		}
	} else if p.tick != 0 {
		if v == .Down { c.level -= f32(level)/128 }
		if v == .Up { c.level += f32(level)/128 }
		if v == .Retrig && level > 0 && p.tick%level == 0 { retrigger(p,index,0) }
		unit := f/16
		if !p.im.xm { unit /= f32(p.tpl-1) }
		#partial switch fx {
		case .Porta_Up: c.pitch += unit
		case .Porta_Down: c.pitch -= unit
		case .Tone_Porta: c.pitch += clamp(c.target-c.pitch,-unit,unit)
		case .Vibrato:
			sine := math.sin(c.phase)
			// FT2 doVibrato works in integer periods. A longer linear
			// period lowers the pitch by one sixty-fourth of a semitone.
			if p.im.xm {
				c.modulation = -math.trunc(math.round(sine*255)*f32(param&15)/32)/64
			} else {
				c.modulation = sine*f32(param&15)/8
			}
			c.phase += f32(param>>4)*(2*math.PI/64)
		case .Arpeggio:
            phase := p.tick%3
            if p.im.xm {
                // FT2 indexes backwards, overrunning its 16-entry lookup at high speeds.
                left := p.tpl-p.tick
                phase = 2 if left > 16 else (0 if left == 16 else left%3)
            }
            c.modulation = f32(param>>4 if phase == 1 else (param&15 if phase == 2 else 0))
		case .Volume_Slide: c.level += f32(param>>4 if param>>4 != 0 else -(param&15))/64
		case .Retrig:
			if param&15 != 0 && p.tick%(param&15) == 0 { retrigger(p,index,param>>4) }
		case .Fade_In: c.level += f/f32(256*(p.tpl-1))
		case .Fade_Out: c.level -= f/f32(256*(p.tpl-1))
		}
	}
	if fx == .Cut && p.tick == param { end_note(p,index,true,false) }
	c.level, c.pitch = clamp(c.level,0,1),clamp(c.pitch,-128,247)
}
