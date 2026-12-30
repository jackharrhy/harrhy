package song

import le "core:encoding/endian"
import "core:strings"
import wire "../../../shared/song"

Section :: wire.Section
HEADER :: wire.HEADER
@(rodata)
STRIDES := wire.STRIDES
@(rodata)
NAMES := wire.NAMES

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
	if err := wire.validate(data); err != "" { return {},err }
	h := Header{version=u16_at(data,4), flags=u16_at(data,6), bpm=u16_at(data,8),
	            lpb=data[10], tpl=data[11], tracks=data[12], buses=data[13], decoded=u32_at(data,16)}
	for &count,k in h.counts { count = u16_at(data,40+8*int(k)) }
	title := make([]byte, 16)
	label(title,string(data[20:36]))
	h.title = strings.trim_space(string(title))
	return h, ""
}
