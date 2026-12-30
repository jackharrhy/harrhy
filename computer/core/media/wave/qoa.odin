// Independent channels retain their predictor and scale between slices.
// Count error on the winning slice only, so packing never needs a second PCM bank.
package wave

import be "core:encoding/endian"

Header :: struct {
	channels: u8,
	rate, samples: u32,
}

inspect :: proc(data: []byte) -> (Header, string) {
	if len(data) < 16 || string(data[:4]) != "qoaf" { return {}, "invalid QOA header" }
	samples, _ := be.get_u32(data[4:], .Big)
	format, _ := be.get_u32(data[8:], .Big)
	ch, rate := int(data[8]), format & 0xffffff
	if ch < 1 || ch > 8 || rate == 0 { return {}, "invalid QOA channel count or sample rate" }
	frames := data[8:]
	total: u64
	for len(frames) != 0 {
		if len(frames) < 8 || string(frames[:4]) != string(data[8:12]) { return {}, "invalid QOA frame header" }
		count, _ := be.get_u16(frames[4:], .Big)
		size, _ := be.get_u16(frames[6:], .Big)
		if count == 0 || count > FRAME || int(size) > len(frames) || int(size) != frame_size(int(count), ch) {
			return {}, "invalid QOA frame length"
		}
		total += u64(count)
		frames = frames[size:]
	}
	if total != u64(samples) { return {}, "QOA sample count mismatch" }
	return {u8(ch), rate, samples}, ""
}

FRAME :: 5120
@(private)
frame_size :: proc(n, channels: int) -> int {
	return 8+channels*(16+8*((n+19)/20))
}

@(private, rodata)
DEQUANT := [16][8]i32{
	{1, -1, 3, -3, 5, -5, 7, -7},
	{5, -5, 18, -18, 32, -32, 49, -49},
	{16, -16, 53, -53, 95, -95, 147, -147},
	{34, -34, 113, -113, 203, -203, 315, -315},
	{63, -63, 210, -210, 378, -378, 588, -588},
	{104, -104, 345, -345, 621, -621, 966, -966},
	{158, -158, 528, -528, 950, -950, 1477, -1477},
	{228, -228, 760, -760, 1368, -1368, 2128, -2128},
	{316, -316, 1053, -1053, 1895, -1895, 2947, -2947},
	{422, -422, 1405, -1405, 2529, -2529, 3934, -3934},
	{548, -548, 1828, -1828, 3290, -3290, 5117, -5117},
	{696, -696, 2320, -2320, 4176, -4176, 6496, -6496},
	{868, -868, 2893, -2893, 5207, -5207, 8099, -8099},
	{1064, -1064, 3548, -3548, 6386, -6386, 9933, -9933},
	{1286, -1286, 4288, -4288, 7718, -7718, 12005, -12005},
	{1536, -1536, 5120, -5120, 9216, -9216, 14336, -14336},
}
@(private, rodata)
RECIPROCAL := [16]i64{65536,9363,3121,1457,781,475,311,216,156,117,90,71,57,47,39,32}
@(private, rodata)
QUANT := [17]u8{7,7,7,5,5,3,3,1,0,0,2,2,4,4,6,6,6}

@(private)
Predictor :: struct {
	history, weights: [4]i32,
	scale: int,
}

@(private)
quantize :: proc(value: i32, scale: int) -> u8 {
	q := i32((i64(value)*RECIPROCAL[scale]+32768) >> 16)
	q += i32(value>0)-i32(value<0)-i32(q>0)+i32(q<0)
	return QUANT[clamp(q,-8,8)+8]
}

@(private)
encode_slice :: proc(state: ^Predictor, pcm: []i16, stride, n: int, signal: ^Error) -> u64 {
	best := max(u64)
	code: u64
	next: Predictor
	errors: [20]i16
	for attempt in 0..<16 {
		p := state^
		p.scale = (state.scale+attempt)&15
		bits := u64(p.scale)<<60
		score: u64
		decoded: [20]i16
		for i in 0..<n {
			actual := i32(pcm[i*stride])
			pred: i32
			energy: i64
			#unroll for j in 0..<4 {
				pred += p.weights[j]*p.history[j]
				energy += i64(p.weights[j])*i64(p.weights[j])
			}
			pred >>= 13
			q := quantize(actual-pred, p.scale)
			diff := DEQUANT[p.scale][q]
			s := clamp(pred+diff, -32768, 32767)
			penalty := u64(max((energy>>18)-0x8ff, 0))
			err := i64(actual-s)
			cost := u64(err*err)+penalty*penalty
			if cost >= best-score { score = best; break }
			score += cost
			d := diff >> 4
			#unroll for j in 0..<4 { p.weights[j] += -d if p.history[j] < 0 else d }
			p.history = {p.history[1], p.history[2], p.history[3], s}
			decoded[i] = i16(s)
			bits |= u64(q) << uint(57-i*3)
		}
		if score < best {
			best, code, next, errors = score, bits, p, decoded
		}
	}
	if signal != nil {
		for i in 0..<n { measure(signal, pcm[i*stride], errors[i]) }
	}
	state^ = next
	return code
}

qoa :: proc(pcm: []i16, rate: u32, channels: int, signal: ^Error = nil) -> []byte {
	if channels < 1 || channels > 8 || len(pcm)%channels != 0 || rate == 0 || rate > 0xffffff { return nil }
	n := len(pcm)/channels
	if n == 0 || u64(n) > u64(max(u32)) { return nil }
	size := 8 + n/FRAME*frame_size(FRAME, channels)
	if n%FRAME != 0 { size += frame_size(n%FRAME, channels) }
	data := make([]byte, size)
	copy(data, "qoaf")
	be.put_u32(data[4:], .Big, u32(n))
	states: [8]Predictor
	for &p in states[:channels] { p.weights = {0,0,-8192,16384} }
	dst := data[8:]
	for base := 0; base < n; base += FRAME {
		count := min(n-base, FRAME)
		be.put_u32(dst, .Big, u32(channels)<<24 | rate)
		be.put_u16(dst[4:], .Big, u16(count))
		be.put_u16(dst[6:], .Big, u16(frame_size(count,channels)))
		dst = dst[8:]
		for &s in states[:channels] {
			for row in ([2][]i32{s.history[:], s.weights[:]}) {
				for &v in row {
					v = clamp(v, -32768, 32767)
					be.put_u16(dst, .Big, u16(v))
					dst = dst[2:]
				}
			}
		}
		for at := 0; at < count; at += 20 {
			for &s, c in states[:channels] {
				code := encode_slice(&s, pcm[(base+at)*channels+c:], channels, min(20,count-at), signal)
				be.put_u64(dst, .Big, code)
				dst = dst[8:]
			}
		}
	}
	return data
}
