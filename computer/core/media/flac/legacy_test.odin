package flac

import "core:testing"

@(test)
wrapped_fixed_prediction :: proc(t: ^testing.T) {
	context.allocator = context.temp_allocator
	// Synthetic 16-frame ramp. FIXED order 2, Rice2, all residuals
	// zero, verified with flac -t. The second step exceeds max(i32).
	data := [?]byte{
		0x66,0x4c,0x61,0x43,0x80,0,0,0x22,0,16,0,16,0,0,0,0,0,0,
		0x0a,0xc4,0x41,0xf0,0,0,0,16,0x50,0x6c,0x96,0x58,0xa8,0x7a,
		0xa0,0x91,0x09,0xc8,0x44,0x89,0x85,0xda,0x3d,0xb5,0xff,0xf8,
		0x69,0,0,0x0f,0x61,0x14,0,0,0,0,0x60,0,0,0,0x40,0x1f,0xff,0x80,0x93,8,
	}
	right: [dynamic]i16
	pcm,ok := decode(data[:],&right)
	testing.expect(t,ok && pcm.rate == 44100 && len(pcm.samples) == 16 && len(right) == 0)
	for x,i in pcm.samples { testing.expect_value(t,x,i16(i*0x6000)) }
	for n in 42..<len(data) {
		_,valid := legacy_fixed(data[:n],16)
		testing.expect(t,!valid)
	}
	for i in ([4]int{26,48,57,63}) {
		data[i] ~= 1
		_,valid := legacy_fixed(data[:],16)
		testing.expect(t,!valid)
		data[i] ~= 1
	}
}
