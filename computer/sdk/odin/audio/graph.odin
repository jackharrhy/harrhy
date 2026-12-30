package audio

// Inputs borrow the previous completed board block. Outputs never alias
// inputs, so even a feedback cable has exactly one board quantum of delay.
Signal :: struct {
    id: u64,
    samples: []f32le,
}

Cable :: struct {
    source: u64,
    gain, target, step: f32,
    remaining: u32,
}

Control :: struct {
    at: u64, // absolute sample on the shared transport
    input: u32,
    source: u64, // zero disconnects
    gain: f32,
    ramp: u32,
}

connect :: proc(c: ^Cable, source: u64, gain: f32, ramp: u32) {
    if c.source == source && c.target == gain { return }
    if c.source != source { c^ = {source=source} }
    c.target, c.remaining = gain, ramp
    if ramp==0 { c.gain=gain; return }
    c.step=(gain-c.gain)/f32(ramp)
}

// A graph is a set of destination buses. The caller owns all storage.
// Validate the whole event batch before changing any cable.
render_bus :: proc(first:u64, cables:[]Cable, signals:[]Signal, events:[]Control, dst:[]f32) -> bool {
    last := first
    for e in events {
        if e.at<last || e.at-first>=u64(len(dst)) || u64(e.input)>=u64(len(cables)) { return false }
        last=e.at
    }
    for &v in dst { v = 0 }
    begin := 0
    for e in events {
        end := int(e.at - first)
        if end > begin { mix_range(cables, signals, dst, begin, end) }
        connect(&cables[e.input], e.source, e.gain, e.ramp)
        begin = end
    }
    mix_range(cables, signals, dst, begin, len(dst))
    return true
}

// Routing is constant until the next control. Resolve each cable once and
// walk contiguous samples. Ramps keep time even across absent/short inputs.
@(private)
mix_range :: proc(cables: []Cable, signals: []Signal, dst: []f32, begin, end: int) {
    for &c in cables {
        samples: []f32le
        if c.source != 0 {
            for s in signals {
                if s.id == c.source { samples = s.samples; break }
            }
        }
        stop := min(end, len(samples))
        i := begin
        for i < end && c.remaining != 0 {
            c.remaining -= 1
            c.gain += c.step
            if c.remaining == 0 { c.gain = c.target }
            if i < stop {
                x := f32(samples[i])
                if x >= -1 && x <= 1 { dst[i] += x * c.gain }
            }
            i += 1
        }
        gain := c.gain
        for j in i..<stop {
            x := f32(samples[j])
            if x >= -1 && x <= 1 { dst[j] += x * gain }
        }
    }
}
