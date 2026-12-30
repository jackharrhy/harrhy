// Decode a single PNG to straight RGBA8. Keep the original channel count so
// importers can distinguish colour cubes, masks and transparent sprites.
package texture

import "core:encoding/endian"
import "core:hash"
import stbi "vendor:stb/image"

Info :: struct { width, height, channels: u32 }
Error :: enum u32 { None, Invalid, Animated, Too_Large }

be32 :: proc(src: []byte) -> u32 {
	v, _ := endian.get_u32(src,.Big)
	return v
}

inspect :: proc(src: []byte, available: int) -> (info: Info, err: Error) {
	if len(src) < 33 || len(src) > int(max(i32)) || string(src[:8]) != "\x89PNG\r\n\x1a\n" ||
	   be32(src[8:]) != 13 || string(src[12:16]) != "IHDR" {
		return {}, .Invalid
	}
	w,h := be32(src[16:]), be32(src[20:])
	if w == 0 || h == 0 { return {}, .Invalid }
	// stb's input length and scanline arithmetic use signed ints. Check
	// the budget in pixels so even the largest pair of u32s cannot wrap.
	if available < 0 || u64(w)*u64(h) > u64(min(available, int(max(i32)))/4) {
		return {}, .Too_Large
	}
	return {w,h,0}, .None
}

// stb ignores CRCs and animation controls. Check the chunk envelope before
// passing the byte stream to the decoder.
validate :: proc(src: []byte) -> Error {
	seen_data := false
	for at := 8; at <= len(src)-12; {
		n := int(be32(src[at:]))
		if n < 0 || n > len(src)-at-12 { return .Invalid }
		end := at+8+n
		if hash.crc32(src[at+4:end]) != be32(src[end:]) { return .Invalid }
		switch string(src[at+4:at+8]) {
		case "IHDR": if at != 8 { return .Invalid }
		case "acTL", "fcTL", "fdAT": return .Animated
		case "CgBI": return .Invalid
		case "IDAT": seen_data = true
		case "IEND":
			if !seen_data || n != 0 || end+4 != len(src) { return .Invalid }
			return .None
		}
		at = end+4
	}
	return .Invalid
}

decode :: proc(src, dst: []byte) -> (info: Info, err: Error) {
	info, err = inspect(src,len(dst))
	if err != nil { return }
	err = validate(src)
	if err != nil { return }
	w,h,channels: i32
	pixels := stbi.load_from_memory(raw_data(src), i32(len(src)), &w,&h,&channels,4)
	if pixels == nil { return {}, .Invalid }
	defer stbi.image_free(pixels)
	if w != i32(info.width) || h != i32(info.height) || channels < 1 || channels > 4 {
		return {}, .Invalid
	}
	info.channels = u32(channels)
	copy(dst,pixels[:int(w)*int(h)*4])
	return
}

// The tile importer covers every source texel touched by a destination cell.
// This is intentionally distinct from linear or nearest texture sampling.
tile :: proc(src: []byte, info: Info, dst: []byte, side: int) -> bool {
	w,h := int(info.width),int(info.height)
	if side <= 0 || w <= 0 || h <= 0 ||
	   u64(w)*u64(h) > u64(len(src)/4) || side > len(dst)/4/side { return false }
	for y in 0..<side {
		for x in 0..<side {
			sum: [3]u64
			n: u64
			for v in y*h/side..<((y+1)*h+side-1)/side {
				for u in x*w/side..<((x+1)*w+side-1)/side {
					for c in 0..<3 { sum[c] += u64(src[4*(v*w+u)+c]) }
					n += 1
				}
			}
			i := 4*(y*side+x)
			for c in 0..<3 { dst[i+c] = byte(sum[c]/n) }
			dst[i+3] = 255
		}
	}
	return true
}
