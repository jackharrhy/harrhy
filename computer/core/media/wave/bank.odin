package wave

import "core:math"
import le "core:encoding/endian"

Mode :: enum u8 { Auto, Pcm16, Brr, Mulaw, Qoa }
Codec :: enum u8 { Pcm16, Brr, Mulaw, Qoa }
Encoded :: struct {
	codec: Codec,
	data: []byte,
	snr: f64,
}
Error :: struct { signal, noise: f64 }

@(private)
measure :: proc(e: ^Error, actual, decoded: i16) {
	n := f64(actual)-f64(decoded)
	e.signal += f64(actual)*f64(actual)
	e.noise += n*n
}

@(private)
snr :: proc(e: Error) -> f64 {
	if e.noise == 0 { return math.inf_f64(1) }
	if e.signal == 0 { return 0 }
	return 10*math.log10(e.signal/e.noise)
}

@(private)
mulaw :: proc(pcm: []i16) -> Encoded {
	lut: [256]i32
	for &v,i in lut {
		inv := ~u8(i)
		mag := ((i32(inv&15)*8+132)<<((inv>>4)&7))-132
		v = -mag if inv&128 != 0 else mag
	}
	out := make([]byte, len(pcm))
	e: Error
	for s,i in pcm {
		target := i32(s)
		mag := min(abs(target), 32635)+132
		exp: u8
		for (mag>>(exp+8)) != 0 { exp += 1 }
		sign := u8(128) if target < 0 else u8(0)
		base := i32(exp)*16+((mag>>(exp+3))&15)
		best := ~(sign|u8(base))
		for d in ([2]i32{-1,1}) {
			c := ~(sign|u8(clamp(base+d, 0, 127)))
			if abs(target-lut[c]) < abs(target-lut[best]) { best = c }
		}
		out[i] = best
		measure(&e, s, i16(lut[best]))
	}
	return {.Mulaw, out, snr(e)}
}

@(private)
predict :: proc(filter: int, a,b: i32) -> i32 {
	switch filter {
	case 1: return a+((-a)>>4)
	case 2: return 2*a+((-3*a)>>5)-b+(b>>4)
	case 3: return 2*a+((-13*a)>>6)-b+((3*b)>>4)
	}
	return 0
}

// Search the same four predictors and thirteen scales as the board decoder.
// Decode tentative nibbles before comparing them, including negative shifts.
@(private)
brr :: proc(pcm: []i16) -> Encoded {
	out := make([]byte, ((len(pcm)+15)/16)*9)
	prev: [2]i32
	e: Error
	for start := 0; start < len(pcm); start += 16 {
		valid := min(16,len(pcm)-start)
		best := max(i64)
		last: [2]i32
		winner: [16]i16
		block := out[start/16*9:][:9]
		for filter in 0..<4 {
			for shift in uint(0)..=12 {
				a,b := prev.x,prev.y
				score: i64
				values: [16]i16
				bits: [9]byte
				bits[0] = u8(shift<<4)|u8(filter<<2)
				for i in 0..<16 {
					x := i32(pcm[start+i]) if i < valid else 0
					p := predict(filter,a,b)
					r := 2*(x-p)
					bias := i32(1<<shift)>>1
					q := clamp((r+(bias if r >= 0 else -bias))/(1<<shift),-8,7)
					y := clamp(p+((q<<shift)>>1), -32768, 32767)
					for d in ([2]i32{-1,1}) {
						c := clamp(q+d,-8,7)
						s := clamp(p+((c<<shift)>>1), -32768, 32767)
						if abs(x-s) < abs(x-y) { q,y = c,s }
					}
					if i < valid {
						score += i64(x-y)*i64(x-y)
						if score >= best { break }
					}
					values[i] = i16(y)
					bits[1+i/2] |= u8(q&15) << uint(4-4*(i%2))
					a,b = y,a
				}
				if score < best {
					best, last, winner = score, {a,b}, values
					copy(block, bits[:])
				}
			}
		}
		prev = last
		for i in 0..<valid { measure(&e,pcm[start+i],winner[i]) }
	}
	return {.Brr, out, snr(e)}
}

encode :: proc(pcm: []i16, rate: u32, mode: Mode) -> Encoded {
	switch mode {
	case .Auto:
		if len(pcm) < 2048 { return encode(pcm, rate, .Pcm16) }
		a := brr(pcm)
		if a.snr >= 36.5 { return a }
		b := mulaw(pcm)
		return b if b.snr > a.snr else a
	case .Pcm16:
		data := make([]byte, 2*len(pcm))
		for s,i in pcm { le.put_u16(data[i*2:], .Little, u16(s)) }
		return {.Pcm16, data, math.inf_f64(1)}
	case .Mulaw: return mulaw(pcm)
	case .Brr: return brr(pcm)
	case .Qoa:
		e: Error
		data := qoa(pcm, clamp(rate,1,0xffffff), 1, &e)
		return {.Qoa, data, snr(e)}
	}
	unreachable()
}
