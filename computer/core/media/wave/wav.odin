package wave

import le "core:encoding/endian"
import "core:fmt"
import "core:math"

PCM :: struct {
	rate: u32,
	samples: []i16,
}

// The compiler normally folds channels to mono. The reference probe can
// retain both channels to compare stereo energy without phase cancellation.
wav :: proc(data: []byte, stereo := false, right: ^[dynamic]i16 = nil) -> (PCM, string) {
	if len(data) < 44 || string(data[:4]) != "RIFF" || string(data[8:12]) != "WAVE" {
		return {}, "not a RIFF/WAVE file"
	}
	chunks := data[12:]
	format, samples: []byte
	for len(chunks) >= 8 {
		n, _ := le.get_u32(chunks[4:], .Little)
		if n > u32(len(chunks)-8) { return {}, "truncated WAV chunk" }
		body := chunks[8:8+int(n)]
		switch string(chunks[:4]) {
		case "fmt ": format = body
		case "data": samples = body
		}
		chunks = chunks[min(len(chunks), 8+int(n)+int(n&1)):]
	}
	if len(format) < 16 || len(samples) == 0 { return {}, "WAV missing format or data chunk" }
	kind, _ := le.get_u16(format, .Little)
	channels, _ := le.get_u16(format[2:], .Little)
	rate, _ := le.get_u32(format[4:], .Little)
	bits, _ := le.get_u16(format[14:], .Little)
	if !(kind == 1 && (bits == 8 || bits == 16 || bits == 24) || kind == 3 && bits == 32) {
		return {}, fmt.aprintf("unsupported WAV format=%d bits=%d",kind,bits)
	}
	step := int(bits/8)
	stride := step*int(channels)
	if stride == 0 || len(samples)%stride != 0 || rate == 0 || rate > 0xffffff {
		return {}, "invalid WAV length or sample rate"
	}
	if right != nil && channels > 2 { return {}, "expected a mono or stereo WAV" }
	split := right != nil && channels == 2
	if stereo || split {
		if channels != 2 { return {},"expected a stereo reference WAV" }
		channels, stride = 1,step
	}
	buffer := make([]i16, len(samples)/stride)
	for &s in buffer {
		total: f64
		for _ in 0..<channels {
			switch bits {
			case 8: total += (f64(samples[0])-128)*256
			case 16:
				v, _ := le.get_u16(samples,.Little)
				total += f64(i16(v))
			case 24:
				v, _ := le.get_u16(samples[1:],.Little)
				total += f64(i16(v))
			case 32:
				v, _ := le.get_u32(samples,.Little)
				f := transmute(f32)v
				if math.is_nan(f) { return {}, "invalid WAV sample" }
				total += f64(clamp(f,-1,1))*32767
			}
			samples = samples[step:]
		}
		s = i16(clamp(math.round(total/f64(channels)),-32768,32767))
	}
	if split {
		for i in 0..<len(buffer)/2 {
			buffer[i] = buffer[2*i]
			append(right,buffer[2*i+1])
		}
		buffer = buffer[:len(buffer)/2]
	}
	return {rate if right != nil else max(rate,8000),buffer}, ""
}
