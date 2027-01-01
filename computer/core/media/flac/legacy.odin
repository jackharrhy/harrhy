package flac

import "core:crypto/legacy/md5"
import "core:slice"
import "../wave"

// Some older Renoise exports wrap a fixed predictor in 32 bits. Miniaudio
// rejects that before checking the frame. Only recover a single mono FIXED
// frame with both valid frame checksums and the original STREAMINFO PCM MD5.
// FLAC format, RFC 9639 sections 9.2 and 9.7.
@(private)
legacy_fixed :: proc(data: []byte, frames: int) -> (wave.PCM, bool) {
	if frames < 1 || frames > 65535 || data[20]&14 != 0 { return {},false }
	rate := u32(data[18])<<12 | u32(data[19])<<4 | u32(data[20]>>4)
	if rate == 0 { return {},false }
	pos := 4
	for {
		if pos+4 > len(data) { return {},false }
		last := data[pos]&128 != 0
		pos += 4 + (int(data[pos+1])<<16 | int(data[pos+2])<<8 | int(data[pos+3]))
		if last { break }
	}
	if pos+10 > len(data) { return {},false }
	frame := data[pos:]
	if frame[0] != 255 || frame[1] != 0xf8 || frame[3] != 0 || frame[4] != 0 { return {},false }
	rates := [?]u32{0,88200,176400,192000,8000,16000,22050,24000,32000,44100,48000,96000}
	code := frame[2]&15
	if code >= len(rates) || code != 0 && rates[code] != rate { return {},false }
	header := 7
	count := int(frame[5])+1
	switch frame[2]>>4 {
	case 6:
	case 7:
		header = 8
		count = (int(frame[5])<<8 | int(frame[6]))+1
	case: return {},false
	}
	if count != frames || !checksum(frame[:header],8,0x07) || !checksum(frame,16,0x8005) { return {},false }
	order := int(frame[header]>>1)-8
	if order < 0 || order > 4 || order > count || frame[header]&1 != 0 { return {},false }
	b := Bits{bytes=frame[header+1:len(frame)-2]}
	raw := make([]i32le,count)
	defer delete(raw)
	for &x in raw[:order] { x = i32le(take(&b,32)) }
	method := take(&b,2)
	if method > 1 { return {},false }
	parts := 1<<take(&b,4)
	if count%parts != 0 || count/parts < order { return {},false }
	coefficients := [5][4]i32{{},{1,0,0,0},{2,-1,0,0},{3,-3,1,0},{4,-6,4,-1}}
	i := order
	for part in 0..<parts {
		width := 4+int(method)
		k := take(&b,width)
		if k == (1<<uint(width))-1 { return {},false }
		for i < (part+1)*(count/parts) {
			q: u32
			for take(&b,1) == 0 {
				if b.failed || q >= max(u32)>>k { return {},false }
				q += 1
			}
			r := (q<<k) | take(&b,int(k))
			if b.failed { return {},false }
			value := i32(r>>1) ~ -i32(r&1)
			for j in 0..<order { value += coefficients[order][j]*i32(raw[i-1-j]) }
			raw[i] = i32le(value)
			i += 1
		}
	}
	if (b.bit+7)/8 != len(b.bytes) || take(&b,(8-b.bit%8)%8) != 0 { return {},false }
	hash: md5.Context
	md5.init(&hash)
	md5.update(&hash,slice.reinterpret([]byte,raw))
	digest: [16]byte
	md5.final(&hash,digest[:])
	if string(digest[:]) != string(data[26:42]) { return {},false }
	pcm := make([]i16,count)
	for &x,j in pcm { x = i16(i32(raw[j])>>16) }
	return {rate,pcm},true
}

@(private)
Bits :: struct { bytes: []byte, bit: int, failed: bool }

@(private)
take :: proc(b: ^Bits, n: int) -> (value: u32) {
	for _ in 0..<n {
		if b.bit/8 >= len(b.bytes) { b.failed = true; return 0 }
		value = value<<1 | u32(b.bytes[b.bit/8]>>uint(7-b.bit%8)&1)
		b.bit += 1
	}
	return
}

@(private)
checksum :: proc(data: []byte, width, polynomial: u32) -> bool {
	crc: u32
	for x in data {
		crc ~= u32(x)<<(width-8)
		for _ in 0..<8 {
			crc = (crc<<1) ~ (polynomial if crc&(1<<(width-1)) != 0 else 0)
		}
	}
	return crc&((1<<width)-1) == 0
}
