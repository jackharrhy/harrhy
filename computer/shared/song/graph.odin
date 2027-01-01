// A Graph owns one bank and one cursor. Prepare and destroy offline. The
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

// The sequencer emits channel changes at tick boundaries. Voices persist
// between those boundaries and feed the same bus graph for every consumer.
Graph :: struct {
    im: Image,
    live: ^Live,
    reference_mix: bool,
    using clock: Sequencer,
    using instruments: Voice_Bank,
    using mixer: Bus_Mixer,
    stats: Stats,
    trace: []Event,
    written: int,
}

Sequencer :: struct {
    playing, looping, ended: bool,
    frame, period, intro: u64,
    history: [2]Stereo,
    external: bool,
    external_step: int,
    phase: f32,
    order, row, tick: int,
    extra_periods: int,
    held: bool,
    channels: []Channel,
    row_start, row_end, jump, next_row, bpm, tpl, remaining: int,
    fraction: u64,
}

Voice_Bank :: struct {
    routes: []Sampler_Route,
    bank: []i16,
    waves: [][]i16,
    voices: []Voice,
    used: int,
    steps: []int,
}

Bus_Mixer :: struct {
    buses: []Stereo,
    processors: []Processor,
    delay: []Stereo,
    // Borrow planar track storage only for the current render call. Each
    // track has its own stereo lane, even when instruments share a sample.
    stems: []Stereo,
    stride, offset, span: int,
    generation:u64,
    previous: [MAX_TRACKS][2]Stereo,
    levels: [MAX_TRACKS]f32,
    muted: u32,
}

destroy :: proc(p: ^Graph) {
	delete(p.bank)
	delete(p.waves)
	delete(p.channels)
	delete(p.voices)
	delete(p.buses)
	delete(p.processors)
	delete(p.delay)
	delete(p.routes)
	delete(p.steps)
	p^ = {}
}

// The immutable image must stay alive until destroy or successful replacement.
// On failure the old cursor, playing state and borrowed image are untouched.
prepare :: proc(p: ^Graph, data: []byte) -> string {
	im, sorted, issue := inspect(data)
	if issue != "" { return issue }
	defer delete(sorted)
	next := Graph{im=im}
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
allocate :: proc(p: ^Graph) -> string {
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
	p.routes,err = make([]Sampler_Route,im.t[.Instruments].count)
    if err != nil { return "INS route allocation" }
    for &r,i in p.routes {r.source=i+1;r.gain=1}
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
pattern :: proc(p: ^Graph, order: int) -> []byte {
	return at(p.im.t[.Patterns],read16(at(p.im.t[.Orders],order),0))
}

// Seek starts a clean audition at the specified row. The clock restarts at
// zero and the initial tempo applies until changed by the new position.
seek :: proc(p: ^Graph, order, row: int) -> bool {
	if order < 0 || order >= p.im.t[.Orders].count || row < 0 || row >= read16(pattern(p,order),0) { return false }
	p.order, p.row, p.tick, p.remaining = order,row,0,0
	p.extra_periods, p.held = 0,false
	p.period, p.intro, p.history, p.external = 0,0,{},false
	p.previous = {}
	p.frame, p.fraction, p.used, p.written, p.stats, p.ended = 0,1<<31,0,0,{},false
	p.bpm, p.tpl, p.levels = p.im.bpm,p.im.tpl,p.im.gains
	for &c in p.channels { c = {level=1} }
	for &x in p.steps { x = 0 }
	for &fx in p.processors { fx.state = {} }
	return true
}

stop :: proc(p: ^Graph) {
	p.playing = false
	seek(p,0,0)
}

play :: proc(p: ^Graph) {
	if p.ended { stop(p) }
	p.playing = len(p.channels) > 0
}

pause :: proc(p: ^Graph) { p.playing = false }

@(private)
emit :: proc(p: ^Graph, e: Event) {
	if p.written == len(p.trace) { return }
	v := e
	v.frame, v.order, v.row, v.tick = p.frame,p.order,p.row,p.tick
	p.trace[p.written] = v
	p.written += 1
}

@(private)
begin_row :: proc(p: ^Graph) {
	if p.live!=nil { apply_live(p) }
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
advance :: proc(p: ^Graph) {
	p.tick += 1
	if p.tick < p.tpl { return }
	p.tick = 0
	// EEx extends this row without consuming a pending break or jump.
	p.held = p.extra_periods > 0
	if p.held {
		p.extra_periods -= 1
		return
	}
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
		// Restart all effect and instrument memory at the loop boundary.
		// Rejoining clients can then skip complete repetitions exactly.
		frame, stats, written, period := p.frame,p.stats,p.written,p.period
		history, external := p.history,p.external
		intro := p.intro
		seek(p,p.im.restart,0)
		p.frame,p.stats,p.written,p.history,p.external = frame,stats,written,history,external
		// A non-zero restart makes the first pass longer than subsequent ones.
        p.intro = frame if p.im.restart != 0 && stats.cycles == 1 else intro
        p.period = frame-p.intro if period == 0 else period
		return
	}
	if next != p.order || p.row == 0 && p.jump < 0 {
		for &c in p.channels { c.loop_row,c.repeats = 0,0 }
	}
	p.order = next
	if p.row >= read16(pattern(p,next),0) { p.row = 0 }
}

@(private)
begin_tick :: proc(p: ^Graph) {
	if p.tick == 0 && !p.held { begin_row(p) }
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

render :: proc(p: ^Graph, dst: []Stereo) {
    p.span=0
    p.generation+=1
	i := 0
	for i < len(dst) && p.playing {
		if p.remaining == 0 { begin_tick(p) }
		n := min(len(dst)-i,p.remaining)
		if p.live != nil && p.live.scopes != nil {
			n = min(n,SCOPE_FRAMES-p.live.scopes.filled)
		}
		mix(p,dst[i:i+n])
		if p.stems!=nil {p.offset+=n}
        p.span+=n
		i += n
		p.frame += u64(n)
		p.remaining -= n
		if p.remaining == 0 { advance(p) }
	}
	for &v in dst[i:] { v = {} }
}

// A room clock can slew back by two frames per delivery. Replay these
// from history without resetting envelopes or retriggering the current row.
render_at :: proc(p: ^Graph, dst: []Stereo, target: u64, stems: []Stereo=nil, stride:=0) {
    if stems!=nil {assert(stride>=len(dst) && len(stems)>=(p.im.tracks-1)*stride+len(dst))}
    frame := target
    out := dst
    if p.external || frame < p.frame && p.frame-frame > len(p.history) {
        stop(p)
        play(p)
    }
    if frame < p.frame {
        used := copy(out,p.history[len(p.history)-int(p.frame-frame):])
        if stems!=nil {
            for track in 0..<p.im.tracks {
                copy(stems[track*stride:][:used],p.previous[track][2-int(p.frame-frame):])
            }
        }
        out = out[used:]
        if len(out) == 0 { return }
        frame += u64(used)
    }
    // Bound the extra mix work during a late join. Never output a block
    // with the wrong sample cursors, tick memory or delay history.
    scratch: [128]Stereo
    for _ in 0..<4 {
        if !p.playing || p.frame >= frame { break }
        if p.looping && p.period != 0 {
            skip := (frame-p.frame)/p.period
            p.frame += skip*p.period
            p.stats.cycles += int(skip)
        }
        n := min(frame-p.frame, u64(len(scratch)))
        render(p,scratch[:n])
        remember(p,scratch[:n])
    }
    if frame != p.frame {
        for &x in out { x = {} }
        return
    }
    start:=len(dst)-len(out)
    p.stems,p.stride,p.offset=stems,stride,start
    render(p,out)
    p.stems=nil
    if stems!=nil {
        for track in 0..<p.im.tracks {
            data:=stems[track*stride+start:][:len(out)]
            if len(data)>=2 {copy(p.previous[track][:],data[len(data)-2:])}
            else if len(data)==1 {p.previous[track]={p.previous[track][1],data[0]}}
        }
    }
    remember(p,out)
}

@(private)
remember :: proc(p: ^Graph, data: []Stereo) {
    if len(data) >= 2 {
        copy(p.history[:],data[len(data)-2:])
    } else if len(data) == 1 {
        p.history = {p.history[1],data[0]}
    }
}

// A patched clock supplies row pulses. Pattern loops, breaks and jumps
// still decide which row plays. Tick effects follow the incoming phase.
pulse :: proc(p: ^Graph, step: int, phase: f32, stems:[]Stereo=nil,stride:=0) -> Stereo {
    if !p.external {
        stop(p)
        play(p)
        p.external = true
        begin_tick(p)
    } else if step != p.external_step || phase < p.phase {
        p.tick = p.tpl-1
        advance(p)
        if !p.playing { return {} }
        begin_tick(p)
    }
    p.external_step,p.phase = step,phase
    if !p.playing { return {} }
    for p.tick+1 < p.tpl && f32(p.tick+1) <= phase*f32(p.tpl) {
        advance(p)
        begin_tick(p)
    }
    out: [1]Stereo
    p.stems,p.stride,p.offset=stems,stride,0
    mix(p,out[:])
    p.stems=nil
    p.frame += 1
    return out[0]
}
