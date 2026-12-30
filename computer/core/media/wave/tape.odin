package wave

import le "core:encoding/endian"

Tape :: struct { data: []byte, err: string }

// The room resampler supplies interleaved little-endian S16 at 48 kHz.
// Borrow aligned buffers where possible. Packed input can start on an odd byte.
room_tape :: proc(data: []byte) -> Tape {
	if len(data) == 0 || len(data)%4 != 0 || u64(len(data)/4) > u64(max(u32)) {
		return {err="invalid stereo sample length"}
	}
	pcm: []i16
	if ODIN_ENDIAN == .Little && uintptr(raw_data(data))%align_of(i16) == 0 {
		pcm = ([^]i16)(raw_data(data))[:len(data)/2]
	} else {
		pcm = make([]i16,len(data)/2)
		for &v,i in pcm {
			x,_ := le.get_u16(data[2*i:],.Little)
			v = i16(x)
		}
	}
	return {data=qoa(pcm,48000,2)}
}
