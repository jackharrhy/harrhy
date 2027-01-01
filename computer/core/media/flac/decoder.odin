// Keep stereo samples separate through conversion to signed PCM16.
package flac

import "core:c"
import ma "vendor:miniaudio"
import "../wave"

decode :: proc(data: []byte, right: ^[dynamic]i16) -> (wave.PCM, bool) {
	if len(data) < 42 || string(data[:4]) != "fLaC" || data[4]&127 != 0 || data[5] != 0 || data[6] != 0 || data[7] != 34 { return {},false }
	bits := 1+int(data[20]&1)*16+int(data[21]>>4)
	expected := u64(data[21]&15)
	for b in data[22:26] { expected = expected<<8|u64(b) }
	if bits > 32 || expected > u64(max(u32)) { return {},false }
	cfg := ma.decoder_config_init(.s32,0,0)
	d: ma.decoder
	if ma.decoder_init_memory(raw_data(data),c.size_t(len(data)),&cfg,&d) != .SUCCESS { return {},false }
	defer ma.decoder_uninit(&d)
	ch := int(d.outputChannels)
	if ch < 1 || ch > 2 || d.outputSampleRate == 0 { return {},false }
	buf: [8192]i32
	pcm: [dynamic]i16
	for {
		n: u64
		result := ma.decoder_read_pcm_frames(&d,&buf[0],u64(len(buf)/ch),&n)
		if result != .SUCCESS && result != .AT_END { return {},false }
		if n == 0 { break }
		if u64(len(pcm))+n > u64(max(u32)) { return {},false }
		for i in 0..<int(n) {
			append(&pcm,i16(buf[i*ch]>>16))
            if ch==2 { append(right,i16(buf[i*ch+1]>>16)) }
		}
		if result == .AT_END { break }
	}
	if len(pcm) == 0 && bits == 32 && ch == 1 && expected <= 65535 {
		return legacy_fixed(data,int(expected))
	}
	if len(pcm) == 0 || expected != 0 && expected != u64(len(pcm)) { return {},false }
	return {d.outputSampleRate,pcm[:]},true
}
