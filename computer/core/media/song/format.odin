package song

import le "core:encoding/endian"
import "core:fmt"
import "core:strings"

Section :: enum { Orders, Patterns, Cells, Instruments, Samples, Envelope, DSP }
@(rodata)
NAMES := [Section]string{.Orders="ORD",.Patterns="PAT",.Cells="CEL",.Instruments="INS",.Samples="SMP",.Envelope="ENV",.DSP="DSP"}
@(rodata)
STRIDES := [Section]int{.Orders=8,.Patterns=12,.Cells=12,.Instruments=64,.Samples=40,.Envelope=4,.DSP=16}
HEADER :: 96

Header :: struct {
	title: string,
	version, flags, bpm: u16,
	lpb, tpl, tracks, buses: u8,
	decoded: u32,
	counts: [Section]u16,
}

u16_at :: proc(data: []byte, offset: int) -> u16 {
	value, _ := le.get_u16(data[offset:], .Little)
	return value
}
u32_at :: proc(data: []byte, offset: int) -> u32 {
	value, _ := le.get_u32(data[offset:], .Little)
	return value
}

@(private)
label :: proc(dst: []byte, text: string) {
	for &c,i in dst {
		c = text[i] if i < len(text) && text[i] >= 32 && text[i] < 127 else ' '
	}
}

inspect :: proc(data: []byte) -> (Header,string) {
	if len(data) < HEADER || u64(len(data)) > u64(max(u32)) || string(data[:4]) != "FBS1" {
		return {}, "invalid FBS1 header or length"
	}
	h := Header{version=u16_at(data,4), flags=u16_at(data,6), bpm=u16_at(data,8),
	            lpb=data[10], tpl=data[11], tracks=data[12], buses=data[13], decoded=u32_at(data,16)}
	if h.version == 0 || h.tracks == 0 || h.tracks > MAX_TRACKS {
		return {}, fmt.aprintf("invalid FBS1 version %d or track count %d",h.version,h.tracks)
	}
	for &count, k in h.counts {
		i := 36+8*int(k)
		start, stride := int(u32_at(data,i)), int(u16_at(data,i+6))
		count = u16_at(data,i+4)
		if count == 0 && (k == .Orders || k == .Patterns || k == .Instruments) {
			return {}, fmt.aprintf("empty required FBS1 section %s",NAMES[k])
		}
		if count > 0 && (stride < STRIDES[k] || start > len(data) || int(count) > (len(data)-start)/stride) {
			return {}, fmt.aprintf("invalid FBS1 section %s",NAMES[k])
		}
	}
	g := int(u32_at(data,92))
	if g != 0 && g > len(data)-int(h.tracks)*2 { return {}, "invalid FBS1 track gain table" }
	title := make([]byte, 16)
	label(title,string(data[20:36]))
	h.title = strings.trim_space(string(title))
	return h, ""
}
