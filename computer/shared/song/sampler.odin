package playback

import "core:math"
import "core:simd"
import "base:intrinsics"

@(private)
xm_envelope :: proc(p: ^Graph, v: ^Voice, flags: bit_set[Mod;u8]) -> f32 {
	ins := v.ins
	first,count := read16(ins,22),int(ins[21])
	t := p.im.t[.Envelope]
	if .Loop in flags && v.env_tick >= read16(at(t,first+int(ins[26])),0) {
		v.point = int(ins[25])
		v.env_tick = read16(at(t,first+v.point),0)
	}
	for v.point+1 < count && v.env_tick >= read16(at(t,first+v.point+1),0) { v.point += 1 }
	pt := at(t,first+v.point)
	level := f32(read16(pt,2))
	if v.point+1 < count && v.env_tick > read16(pt,0) {
		next := at(t,first+v.point+1)
		level += (f32(read16(next,2))-level)*f32(v.env_tick-read16(pt,0))/f32(read16(next,0)-read16(pt,0))
	}
	if .Sustain not_in flags || v.released || v.env_tick != read16(at(t,first+int(ins[24])),0) {
		v.env_tick = min(65536,v.env_tick+1)
	}
	if v.released {
		v.fade = max(0,v.fade-f32(read16(ins,28))/32768)
		if v.fade == 0 || level == 0 && v.point+1 == count { v.dead = true }
	}
	return level*v.fade/65535
}

@(private)
start_tick :: proc(p: ^Graph, v: ^Voice) {
	c := &p.channels[v.channel]
	if c.generation == v.generation {
		v.level, v.pitch = c.level,c.pitch+c.modulation
		if c.panned { v.pan = c.pan }
	}
	v.envelope = v.level*v.velocity
	m := transmute(bit_set[Mod;u8])v.ins[19]
	if .Envelope in m { v.envelope *= xm_envelope(p,v,m) }
	v.segment = 0
}

@(private)
ramp :: proc(d: []byte, i, age: int) -> f32 {
	a,b,duration := read16(d,i),read16(d,i+2),read16(d,i+4)*48
	if age >= duration { return f32(b)/65535 }
	return (f32(a)+f32(b-a)*f32(age)/f32(duration))/65535
}

@(private)
ahdsr :: proc(v: ^Voice) -> f32 {
	d := v.ins
	age := v.release if v.released else v.age
	a, h, decay := read16(d,30)*48,read16(d,32)*48,read16(d,34)*48
	s := f32(read16(d,36))/65535
	level := f32(1)
	if age < a { level = f32(age)/f32(a) }
	else if age >= a+h {
		if age < a+h+decay { level += (s-1)*f32(age-a-h)/f32(decay) }
		else { level = s }
	}
	if v.released {
		r := read16(d,38)*48
		if v.age-v.release >= r { v.dead = true; return 0 }
		level *= 1-f32(v.age-v.release)/f32(r)
	}
	return level
}

@(private)
lfo :: proc(v: ^Voice, hz: f32, random: bool) -> f32 {
	t := f32(v.age)*(hz/RATE)
	if !random { return math.sin(t*(2*math.PI)) }
	x := u32(t)+u32(v.generation)*0x9e3779b9+u32(v.channel)
	x = (x~(x>>16))*0x7feb352d
	x = (x~(x>>15))*0x846ca68b
	return f32(i32(x~(x>>16)))/2147483648
}

// Update modulation in the voice's own clock, never at arbitrary pull edges.
@(private)
modulate :: proc(v: ^Voice, xm: bool) {
	d := v.ins
	m := transmute(bit_set[Mod;u8])d[19]
	level, pitch, pan := v.envelope,v.pitch-v.base,v.pan
	v.segment = 1<<24
	if !xm {
		v.segment = 32
		if .AHDSR in m { level *= ahdsr(v) }
		if .Volume in m { level *= ramp(d,40,v.age) }
		if .Pitch in m { pitch += (ramp(d,46,v.age)-0.5)*24 }
		for i in 0..<2 {
			if Mod(int(Mod.LFO0)+i) in m {
				hz := f32(read16(d,52+i*4))/100
				pitch += lfo(v,hz,d[27]&(1<<uint(i)) != 0)*f32(read16(d,54+i*4))*(12.0/65535)
			}
			if d[61+i*2] != 0 {
				rate := f32(d[60+i*2])/255
				pan += lfo(v,0.15+rate*rate*14,i==1)*f32(d[61+i*2])/255
			}
		}
	}
	pan = clamp(pan,-1,1)
	v.amplitude = Stereo{math.sqrt(0.5-0.5*pan),math.sqrt(0.5+0.5*pan)}*level
	v.step = f64(read32(v.zone,20))/RATE*math.pow(f64(2),f64(clamp(pitch,-192,192))/12)
}

@(private)
sample :: #force_inline proc(v: ^Voice, xm: bool) -> Stereo {
	if v.dead { return {} }
	if v.segment == 0 { modulate(v,xm) }
	v.segment -= 1
	v.age = min(1<<30,v.age+1)
	stop := len(v.pcm)
	pos := v.position
	next := 0
	if v.loop == .Off {
		if pos >= f64(stop) { v.dead = true; return {} }
		next = min(int(pos)+1,stop-1)
	} else {
		start := v.start
		stop = v.stop
		span := stop-start
		if v.loop == .Ping_Pong {
			// Keep a monotonically advancing virtual cursor. Fold the second
			// half of its cycle back into the half-open sample region.
			if pos >= f64(stop) {
				width := f64(span*2)
				if pos >= f64(start)+width { pos -= math.floor((pos-f64(start))/width)*width }
				v.position = pos
				if pos >= f64(stop) { pos = max(f64(start),f64(stop*2-1)-pos) }
			}
			next = min(int(pos)+1,stop-1)
		} else {
			if pos >= f64(stop) {
				pos -= math.floor((pos-f64(start))/f64(span))*f64(span)
				v.position = pos
			}
			next = int(pos)+1
			if next == stop { next = start }
		}
	}
	v.position += v.step
	i := int(pos)
	a,b := f32(v.pcm[i]),f32(v.pcm[next])
	return v.amplitude*(a+(b-a)*f32(pos-f64(i)))
}

// Four audible frames with unity track gain. Add step in scalar order so the
// fractional phase at a loop edge is identical across blocks and targets.
@(private)
mix_quads :: #force_inline proc(pcm: []i16, dst: []Stereo, amplitude: Stereo, pos, step, limit: f64, end: int, reverse: bool, trace: ^[SCOPE_FRAMES]f32, first: int, $capture: bool) -> (int, f64) {
	i, cursor := 0, pos
	for i+4 <= len(dst) {
		p1 := cursor+step
		p2 := p1+step
		p3 := p2+step
		if p3 >= limit { break }
		loc := simd.f64x4{cursor, p1, p2, p3}
		if reverse { loc = f64(end*2-1)-loc }
		idx := simd.u32x4(simd.i32x4(loc))
		frac := simd.f32x4(loc-simd.floor(loc))

		// All four cursors are inside this monotone run. Each index and
		// its neighbour fit in PCM, including on the descending leg.
		bits: [4]i32
		#unroll for j in 0..<4 {
			k := intrinsics.simd_extract(idx, j)
			bits[j] = intrinsics.unaligned_load(cast(^i32)&raw_data(pcm)[k])
		}
		samples := simd.f32x8(transmute(simd.i16x8)bits)
		a := simd.shuffle(samples, samples, 0, 2, 4, 6)
		b := simd.shuffle(samples, samples, 1, 3, 5, 7)
		x := a+(b-a)*frac
		left, right := x*amplitude.x, x*amplitude.y
		when capture {
			intrinsics.unaligned_store(cast(^simd.f32x4)&trace[first+i], (left+right)*0.5)
		}
		lo := cast(^simd.f32x4)&raw_data(dst)[i]
		hi := cast(^simd.f32x4)&raw_data(dst)[i+2]
		intrinsics.unaligned_store(lo, intrinsics.unaligned_load(lo)+simd.shuffle(left, right, 0, 4, 1, 5))
		intrinsics.unaligned_store(hi, intrinsics.unaligned_load(hi)+simd.shuffle(left, right, 2, 6, 3, 7))
		i += 4
		cursor = p3+step
	}
	return i, cursor
}

// The cursor always advances, even on the return leg of a ping-pong loop.
// Specialize the dry output so a disabled scope costs nothing in the inner loop.
@(private)
mix_span :: proc(v: ^Voice, dst: []Stereo, gain: f32, muted: bool, trace: ^[SCOPE_FRAMES]f32, first: int) {
	if trace == nil {
		mix_runs(v, dst, gain, muted, nil, first, false)
	} else {
		mix_runs(v, dst, gain, muted, trace, first, true)
	}
}

@(private)
mix_runs :: proc(v: ^Voice, dst: []Stereo, gain: f32, muted: bool, trace: ^[SCOPE_FRAMES]f32, first: int, $capture: bool) {
	if !v.dead && v.segment == 0 { modulate(v, true) }
	pcm, step, amplitude := v.pcm, v.step, v.amplitude
	end := len(pcm) if v.loop == .Off else v.stop
	// A muted lane still feeds its pre-mute scope. Preserve the exact phase
	// and loop transitions of silent voices so an edit can bring them back.
	silent := gain == 0 || amplitude == {} || (muted && !capture)
	i := 0
	for i < len(dst) && !v.dead {
		pos := v.position
		from := i
		reverse := v.loop == .Ping_Pong && pos > f64(end)
		limit := f64(end*2-1-v.start) if reverse else f64(end-1)
		if silent {
			for i < len(dst) && pos < limit {
				pos += step
				i += 1
			}
		} else {
			when ODIN_ARCH == .amd64 || ODIN_ARCH == .arm64 {
				if !muted && gain == 1 && end <= int(max(i32)) {
					n, next := mix_quads(pcm, dst[i:], amplitude, pos, step, limit, end, reverse, trace, first+i, capture)
					i += n
					pos = next
				}
			}
			for i < len(dst) && pos < limit {
				loc := f64(end*2-1)-pos if reverse else pos
				index := int(loc)
				a, b := f32(pcm[index]), f32(pcm[index+1])
				value := amplitude * (a+(b-a)*f32(loc-f64(index))) * gain
				when capture {
					trace[first+i] = (value.x+value.y)*0.5
					if !muted { dst[i] += value }
				} else {
					dst[i] += value
				}
				pos += step
				i += 1
			}
		}
		v.position = pos
		v.age = min(1<<30, v.age+i-from)
		v.segment -= i-from
		// The scalar sampler owns endpoint clamping, wraps and large steps.
		if i < len(dst) {
			value := sample(v, true)*gain
			if !muted { dst[i] += value }
			when capture { trace[first+i] = (value.x+value.y)*0.5 }
			i += 1
		}
	}
	when capture {
		for j in (0 if silent else i)..<len(dst) { trace[first+j] = 0 }
	}
}

@(private)
mix :: proc(p: ^Graph, dst: []Stereo) {
	// XM has one column per track and a dry stereo output. Accumulate a
	// whole render span per voice in the same summation order as the bus mixer.
	if p.im.xm && len(p.processors) == 0 && len(p.buses) == 1 && p.im.columns == 1 && !p.reference_mix {
		for &frame in dst { frame = {} }
		muted := p.muted
		if p.live != nil { muted |= intrinsics.atomic_load(&p.live.muted) }
		active := u32(0)
		first := 0
		scopes: ^Scopes
		if p.live != nil { scopes = p.live.scopes }
		if scopes != nil { first = scopes.filled }
		for &v in p.voices[:p.used] {
			bit := u32(1) << uint(v.track)
			active |= bit
			trace: ^[SCOPE_FRAMES]f32
			if scopes != nil { trace = &scopes.pages[scopes.writer][v.track] }
			mix_span(&v, dst, p.levels[v.track], muted&bit != 0, trace, first)
		}
		master := p.im.master
		for &frame in dst { frame *= master }
		if scopes != nil {
			for lane in 0..<p.im.tracks {
				if active&(u32(1)<<uint(lane)) == 0 {
					for &x in scopes.pages[scopes.writer][lane][first:first+len(dst)] { x = 0 }
				}
			}
			advance_scopes(scopes, len(dst))
		}
		if p.live != nil {
			intrinsics.atomic_store(&p.live.tempo, u32((p.bpm/100)<<8|p.tpl))
		}
		prune(p)
		return
	}
	for &frame in dst {
		for &bus in p.buses { bus = {} }
		for &v in p.voices[:p.used] {
			y := sample(&v,p.im.xm)
			if p.muted&(1<<uint(v.track)) == 0 { p.buses[v.bus] += y*p.levels[v.track] }
		}
		frame = process_buses(p)
	}
	prune(p)
}
