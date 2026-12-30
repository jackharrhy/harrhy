// The device clock consumes two borrowed spans of the session's 48 kHz
// stereo queue. A wrapped queue does not need a linearization or allocation.
package device_audio

RATE :: 48000
Reader :: struct { rate, channels, phase, priming: u32 }
Frames :: struct { head, tail: []f32 }

@(private)
sample :: proc "contextless"(src: Frames, i: int) -> f32 {
	return src.head[i] if i < len(src.head) else src.tail[i-len(src.head)]
}

@(private)
signal :: proc "contextless"(v: f32) -> f32 {
	return clamp(v,-1,1) if v == v else 0
}

@(private)
convert :: proc "contextless"($T: typeid, v: f32) -> T {
	when T == i16 {
		return i16(min(v*32768,32767))
	} else when T == u16 {
		return u16(i32(convert(i16,v))+32768)
	} else when T == i32 {
		return max(i32) if v >= 1 else i32(v*2147483648)
	} else {
		return T(v)
	}
}

// The adapter pre-silences the destination, including any extra channels.
// Return the number of source samples consumed, never a partial stereo frame.
read :: proc "contextless"(r: ^Reader, src: Frames, out: []$T) -> int {
	if r.rate < 8000 || r.rate > 384000 || r.channels == 0 { return 0 }
	n := (len(src.head)+len(src.tail)) &~ 1
	step := int(r.channels)
	skip := min(int(r.priming),len(out)/step)
	r.priming -= u32(skip)
	pos := 0
	if n == 0 {
		r.phase,r.priming = 0,r.rate/60
		return 0
	}
	for frame := skip*step; frame <= len(out)-step; frame += step {
		if pos >= n {
			r.phase,r.priming = 0,r.rate/60
			break
		}
		l,h := sample(src,pos),sample(src,pos+1)
		if r.phase != 0 && pos+3 < n {
			t := f32(r.phase)/f32(r.rate)
			l += (sample(src,pos+2)-l)*t
			h += (sample(src,pos+3)-h)*t
		}
		l,h = signal(l),signal(h)
		if step == 1 {
			out[frame] = convert(T,(l+h)*0.5)
		} else {
			out[frame],out[frame+1] = convert(T,l),convert(T,h)
		}
		r.phase += RATE
		for r.phase >= r.rate {
			r.phase -= r.rate
			pos += 2
		}
	}
	return min(n,pos)
}
