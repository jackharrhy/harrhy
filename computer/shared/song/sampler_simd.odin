#+build amd64, arm64
package playback

import "core:simd"
import "base:intrinsics"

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
