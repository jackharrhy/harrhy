// A Player owns one bank and one cursor. Prepare and destroy offline. The
// transport and render calls belong to one consumer and never allocate.
package playback

RATE :: 48000
Stereo :: [2]f32

Event :: struct {
	kind: enum { Row, Note, Off, Cut, Retrig, End },
	frame: u64,
	order, row, tick, track, column, instrument, sample, key: int,
}

Stats :: struct {
	rows, ticks, notes, released, cuts, retriggers, dropped, peak_voices, cycles: int,
}

Player :: struct {
	playing, looping: bool,
	frame: u64,
	order, row, tick: int,
	stats: Stats,
	// Optional bounded event sink. Consumers can drain after each pull.
	trace: []Event,
	written: int,
	im: Image,
	bank: []i16,
	waves: [][]i16,
	channels: []Channel,
	voices: []Voice,
	used: int,
	buses: []Stereo,
	processors: []Processor,
	delay: []Stereo,
	steps: []int,
	levels: [MAX_TRACKS]f32,
	muted: u32,
	row_start, row_end, jump, next_row, bpm, tpl, remaining: int,
	fraction: u64,
	ended: bool,
}

destroy :: proc(p: ^Player) {
	delete(p.bank)
	delete(p.waves)
	delete(p.channels)
	delete(p.voices)
	delete(p.buses)
	delete(p.processors)
	delete(p.delay)
	delete(p.steps)
	p^ = {}
}

// The immutable image must stay alive until destroy or successful replacement.
// On failure the old cursor, playing state and borrowed image are untouched.
prepare :: proc(p: ^Player, data: []byte) -> string {
	im, sorted, issue := inspect(data)
	if issue != "" { return issue }
	defer delete(sorted)
	next := Player{im=im}
	defer destroy(&next)
	if err := allocate(&next); err != "" { return err }
	last, cursor := -1,0
	for s in sorted {
		if s.frames == 0 { continue }
		if s.offset != last {
			decode(next.bank[cursor:][:s.frames],data[s.offset:][:s.size],s.codec)
			cursor += s.frames
			last = s.offset
		}
		next.waves[s.slot] = next.bank[cursor-s.frames:cursor]
	}
	init_processors(&next)
	stop(&next)
	p^, next = next, p^
	return ""
}

@(private)
allocate :: proc(p: ^Player) -> string {
	im := &p.im
	bank,err := make([]i16,im.decoded)
	if err != nil { return "SMP decoded bank allocation" }
	p.bank = bank
	p.waves,err = make([][]i16,im.t[.Samples].count)
	if err != nil { return "SMP zone allocation" }
	p.channels,err = make([]Channel,im.columns*im.tracks)
	if err != nil { return "CEL channel allocation" }
	p.voices,err = make([]Voice,max(128,len(p.channels)))
	if err != nil { return "INS voice allocation" }
	p.steps,err = make([]int,im.t[.Instruments].count)
	if err != nil { return "INS modulation allocation" }
	p.buses,err = make([]Stereo,im.buses)
	if err != nil { return "DSP bus allocation" }
	p.processors,err = make([]Processor,im.t[.DSP].count)
	if err != nil { return "DSP allocation" }
	p.delay,err = make([]Stereo,im.delay)
	if err != nil { return "DSP delay allocation" }
	return ""
}

@(private)
pattern :: proc(p: ^Player, order: int) -> []byte {
	return at(p.im.t[.Patterns],read16(at(p.im.t[.Orders],order),0))
}

// Seek starts a clean audition at the specified row. The clock restarts at
// zero and the initial tempo applies until changed by the new position.
seek :: proc(p: ^Player, order, row: int) -> bool {
	if order < 0 || order >= p.im.t[.Orders].count || row < 0 || row >= read16(pattern(p,order),0) { return false }
	p.order, p.row, p.tick, p.remaining = order,row,0,0
	p.frame, p.fraction, p.used, p.written, p.stats, p.ended = 0,1<<31,0,0,{},false
	p.bpm, p.tpl, p.levels = p.im.bpm,p.im.tpl,p.im.gains
	for &c in p.channels { c = {level=1} }
	for &x in p.steps { x = 0 }
	for &fx in p.processors { fx.state = {} }
	return true
}

stop :: proc(p: ^Player) {
	p.playing = false
	seek(p,0,0)
}

play :: proc(p: ^Player) {
	if p.ended { stop(p) }
	p.playing = len(p.channels) > 0
}

pause :: proc(p: ^Player) { p.playing = false }

@(private)
emit :: proc(p: ^Player, e: Event) {
	if p.written == len(p.trace) { return }
	v := e
	v.frame, v.order, v.row, v.tick = p.frame,p.order,p.row,p.tick
	p.trace[p.written] = v
	p.written += 1
}

@(private)
begin_row :: proc(p: ^Player) {
	p.stats.rows += 1
	emit(p,{kind=.Row})
	p.muted = read32(at(p.im.t[.Orders],p.order),4)
	p.jump, p.next_row = -1,-1
	pat := pattern(p,p.order)
	first := int(read32(pat,4))
	limit := first+int(read32(pat,8))
	cells := p.im.t[.Cells]
	lo, hi := first,limit
	for lo < hi {
		mid := (lo+hi)/2
		if read16(at(cells,mid),0) < p.row { lo = mid+1 } else { hi = mid }
	}
	p.row_start = lo
	for lo < limit && read16(at(cells,lo),0) == p.row { lo += 1 }
	p.row_end = lo
}

@(private)
advance :: proc(p: ^Player) {
	p.tick += 1
	if p.tick < p.tpl { return }
	p.tick = 0
	next := p.order
	p.row += 1
	if p.jump >= 0 || p.next_row >= 0 || p.row >= read16(pattern(p,p.order),0) {
		next = p.jump if p.jump >= 0 else p.order+1
		p.row = max(p.next_row,0)
	}
	if next >= p.im.t[.Orders].count {
		p.stats.cycles += 1
		emit(p,{kind=.End})
		if !p.looping {
			p.playing, p.ended = false,true
			return
		}
		next, p.row = 0,0
	}
	if next != p.order || p.row == 0 && p.jump < 0 {
		for &c in p.channels { c.loop_row,c.repeats = 0,0 }
	}
	p.order = next
	if p.row >= read16(pattern(p,next),0) { p.row = 0 }
}

@(private)
begin_tick :: proc(p: ^Player) {
	if p.tick == 0 { begin_row(p) }
	p.stats.ticks += 1
	for &c in p.channels { c.modulation = 0 }
	for i in p.row_start..<p.row_end { process_cell(p,at(p.im.t[.Cells],i)) }
	if p.im.xm {
		// FastTracker's classic clock uses a whole sample period per tick.
		// Fractional carry here drifts from the original module playback.
		p.remaining = RATE*250/p.bpm
	} else {
		// Renoise lines follow beat time. Carry Q32 frames across ticks
		// and tempo changes and round the accumulated clock.
		p.fraction += (u64(RATE*6000)<<32)/u64(p.bpm*p.im.lpb*p.tpl)
		p.remaining = int(p.fraction>>32)
		p.fraction &= 0xffff_ffff
	}
	for &v in p.voices[:p.used] { start_tick(p,&v) }
}

render :: proc(p: ^Player, dst: []Stereo) {
	i := 0
	for i < len(dst) && p.playing {
		if p.remaining == 0 { begin_tick(p) }
		n := min(len(dst)-i,p.remaining)
		mix(p,dst[i:i+n])
		i += n
		p.frame += u64(n)
		p.remaining -= n
		if p.remaining == 0 { advance(p) }
	}
	for &v in dst[i:] { v = {} }
}
