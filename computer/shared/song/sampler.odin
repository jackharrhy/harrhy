package playback

import "core:math"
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
sample :: proc(v: ^Voice, xm: bool) -> Stereo {
	if v.dead { return {} }
	if v.segment == 0 { modulate(v,xm) }
	v.segment -= 1
	v.age = min(1<<30,v.age+1)
	s := v.zone
	stop := len(v.pcm)
	pos := v.position
	next := 0
	if s[25] == 0 {
		if pos >= f64(stop) { v.dead = true; return {} }
		next = min(int(pos)+1,stop-1)
	} else {
		start := int(read32(s,12))
		stop = int(read32(s,16))
		span := stop-start
		if Loop(s[25]) == .Ping_Pong {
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

@(private)
mix :: proc(p: ^Graph, dst: []Stereo) {
	// XM has one column per track and a dry stereo output. Accumulate a
    // whole render span per voice in the same summation order as the bus mixer.
    if p.im.xm && len(p.processors)==0 && len(p.buses)==1 && p.im.columns==1 && !p.reference_mix {
        for &frame in dst { frame={} }
        muted:=p.muted
        if p.live!=nil { muted|=intrinsics.atomic_load(&p.live.muted) }
        active:=u32(0)
        first:=int(p.frame & 511)
        for &v in p.voices[:p.used] {
            bit:=u32(1)<<uint(v.track)
            active|=bit
            for &frame,i in dst {
                value:=sample(&v,true)*p.levels[v.track]
                if muted&bit==0 {frame+=value}
                if p.live!=nil {
                    intrinsics.atomic_store(&p.live.traces[v.track][(first+i)&511],(value.x+value.y)*0.5)
                }
            }
        }
        for &frame in dst {frame*=p.im.master}
        if p.live!=nil {
            for lane in 0..<p.im.tracks {
                if active&(u32(1)<<uint(lane))==0 {
                    for i in 0..<len(dst) {intrinsics.atomic_store(&p.live.traces[lane][(first+i)&511],f32(0))}
                }
            }
            intrinsics.atomic_store(&p.live.cursor,u32((first+len(dst))&511))
            intrinsics.atomic_store(&p.live.tempo,u32((p.bpm/100)<<8|p.tpl))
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
