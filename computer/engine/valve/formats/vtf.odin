// Valve Texture File (VTF 7.0..7.5) software decoder to RGBA8.
// Ported from noclip.website/src/SourceEngine/VTF.ts.
package formats

import le "core:encoding/endian"

VTF_Format :: enum u32 {
	RGBA8888      = 0x00,
	ABGR8888      = 0x01,
	RGB888        = 0x02,
	BGR888        = 0x03,
	I8            = 0x05,
	ARGB8888      = 0x0B,
	BGRA8888      = 0x0C,
	DXT1          = 0x0D,
	DXT3          = 0x0E,
	DXT5          = 0x0F,
	BGRX8888      = 0x10,
	BGRA5551      = 0x15,
	UV88          = 0x16,
	RGBA16161616F = 0x18,
}

VTF_FLAGS_POINTSAMPLE   :: u32(1 << 0)
VTF_FLAGS_TRILINEAR     :: u32(1 << 1)
VTF_FLAGS_CLAMPS        :: u32(1 << 2)
VTF_FLAGS_CLAMPT        :: u32(1 << 3)
VTF_FLAGS_SRGB          :: u32(1 << 6)
VTF_FLAGS_NOMIP         :: u32(1 << 8)
VTF_FLAGS_ONEBITALPHA   :: u32(1 << 12)
VTF_FLAGS_EIGHTBITALPHA :: u32(1 << 13)
VTF_FLAGS_ENVMAP        :: u32(1 << 14)

VTF_Image :: struct {
	width:        int,
	height:       int,
	depth:        int,
	flags:        u32,
	format:       VTF_Format,
	reflectivity: [3]f32,
	bump_scale:   f32,
	rgba:         []byte,
	has_alpha:    bool,
}

@(private)
vtf_is_bc :: proc(fmt: VTF_Format) -> bool {
	#partial switch fmt {
	case .DXT1, .DXT3, .DXT5: return true
	}
	return false
}

@(private)
vtf_bpp :: proc(fmt: VTF_Format) -> int {
	#partial switch fmt {
	case .RGBA16161616F: return 8
	case .RGBA8888, .ABGR8888, .ARGB8888, .BGRA8888, .BGRX8888: return 4
	case .RGB888, .BGR888: return 3
	case .BGRA5551, .UV88: return 2
	case .I8: return 1
	}
	return 0
}

@(private)
vtf_level_size :: proc(fmt: VTF_Format, w, h, d: int) -> int {
	if vtf_is_bc(fmt) {
		bw := max(w, 4)
		bh := max(h, 4)
		blocks := ((bw + 3) / 4) * ((bh + 3) / 4) * max(d, 1)
		return blocks * (8 if fmt == .DXT1 else 16)
	}
	return max(w, 1) * max(h, 1) * max(d, 1) * vtf_bpp(fmt)
}

@(private)
rgb565_to_rgba :: proc(c: u16) -> [3]byte {
	r := u32((c >> 11) & 31)
	g := u32((c >> 5) & 63)
	b := u32(c & 31)
	return {byte((r * 255 + 15) / 31), byte((g * 255 + 31) / 63), byte((b * 255 + 15) / 31)}
}

@(private)
decode_dxt_color_block :: proc(src: []byte, is_dxt1: bool, out: ^[16][4]byte) {
	c0, _ := le.get_u16(src[0:], .Little)
	c1, _ := le.get_u16(src[2:], .Little)
	bits, _ := le.get_u32(src[4:], .Little)
	p: [4][4]byte
	rgb0 := rgb565_to_rgba(c0)
	rgb1 := rgb565_to_rgba(c1)
	p[0] = {rgb0.x, rgb0.y, rgb0.z, 255}
	p[1] = {rgb1.x, rgb1.y, rgb1.z, 255}
	if c0 > c1 || !is_dxt1 {
		for k in 0..<3 {
			p[2][k] = byte((2 * int(p[0][k]) + int(p[1][k]) + 1) / 3)
			p[3][k] = byte((int(p[0][k]) + 2 * int(p[1][k]) + 1) / 3)
		}
		p[2][3], p[3][3] = 255, 255
	} else {
		for k in 0..<3 {
			p[2][k] = byte((int(p[0][k]) + int(p[1][k])) / 2)
			p[3][k] = 0
		}
		p[2][3], p[3][3] = 255, 0
	}
	for i in 0..<16 {
		out[i] = p[(bits >> uint(i * 2)) & 3]
	}
}

@(private)
decode_dxt5_alpha_block :: proc(src: []byte, out: ^[16]byte) {
	a0 := int(src[0])
	a1 := int(src[1])
	pal: [8]byte
	pal[0] = byte(a0)
	pal[1] = byte(a1)
	if a0 > a1 {
		for i in 1..=6 { pal[1 + i] = byte(((7 - i) * a0 + i * a1 + 3) / 7) }
	} else {
		for i in 1..=4 { pal[1 + i] = byte(((5 - i) * a0 + i * a1 + 2) / 5) }
		pal[6] = 0
		pal[7] = 255
	}
	bits := u64(0)
	for i in 0..<6 { bits |= u64(src[2 + i]) << uint(i * 8) }
	for i in 0..<16 {
		out[i] = pal[(bits >> uint(i * 3)) & 7]
	}
}

@(private)
decode_bc :: proc(fmt: VTF_Format, src: []byte, w, h: int, dst: []byte) {
	bx := max((w + 3) / 4, 1)
	by := max((h + 3) / 4, 1)
	bsize := 8 if fmt == .DXT1 else 16
	at := 0
	for y in 0..<by {
		for x in 0..<bx {
			if at + bsize > len(src) { return }
			cols: [16][4]byte
			alphas: [16]byte
			if fmt == .DXT1 {
				decode_dxt_color_block(src[at:], true, &cols)
			} else if fmt == .DXT3 {
				decode_dxt_color_block(src[at+8:], false, &cols)
				for i in 0..<16 {
					nibble := (src[at + i/2] >> uint((i & 1) * 4)) & 0xF
					cols[i][3] = nibble * 17
				}
			} else { // DXT5
				decode_dxt5_alpha_block(src[at:], &alphas)
				decode_dxt_color_block(src[at+8:], false, &cols)
				for i in 0..<16 { cols[i][3] = alphas[i] }
			}
			for py in 0..<4 {
				dy := y*4 + py
				if dy >= h { continue }
				for px in 0..<4 {
					dx := x*4 + px
					if dx >= w { continue }
					di := (dy*w + dx) * 4
					c := cols[py*4 + px]
					dst[di], dst[di+1], dst[di+2], dst[di+3] = c[0], c[1], c[2], c[3]
				}
			}
			at += bsize
		}
	}
}

vtf_decode :: proc(data: []byte, allocator := context.allocator) -> (img: VTF_Image, ok: bool) {
	if len(data) < 0x40 { return }
	if data[0] != 'V' || data[1] != 'T' || data[2] != 'F' || data[3] != 0 { return }
	ver_maj, _ := le.get_u32(data[0x04:], .Little)
	ver_min, _ := le.get_u32(data[0x08:], .Little)
	if ver_maj != 7 || ver_min > 5 { return }

	w, _ := le.get_u16(data[0x10:], .Little)
	h, _ := le.get_u16(data[0x12:], .Little)
	flags, _ := le.get_u32(data[0x14:], .Little)
	num_frames, _ := le.get_u16(data[0x18:], .Little)
	rx, _ := le.get_f32(data[0x20:], .Little)
	ry, _ := le.get_f32(data[0x24:], .Little)
	rz, _ := le.get_f32(data[0x28:], .Little)
	bump_scale, _ := le.get_f32(data[0x30:], .Little)
	raw_fmt, _ := le.get_u32(data[0x34:], .Little)
	num_levels := int(data[0x38])
	low_fmt, _ := le.get_u32(data[0x39:], .Little)
	low_w := int(data[0x3D])
	low_h := int(data[0x3E])
	if w == 0 || h == 0 || num_levels <= 0 { return }

	fmt := VTF_Format(raw_fmt)
	depth := 1
	header_at := 0x40
	if ver_min >= 2 {
		if len(data) < 0x50 { return }
		d16, _ := le.get_u16(data[0x41:], .Little)
		depth = max(int(d16), 1)
		header_at = 0x50
	}

	image_off := 0
	num_res := 0
	if ver_min >= 3 {
		nr, _ := le.get_u32(data[0x44:], .Little)
		num_res = int(nr)
	}
	if num_res > 0 {
		for i in 0..<num_res {
			ro := header_at + i * 8
			if ro + 8 > len(data) { return }
			rh, _ := le.get_u32(data[ro:], .Big)
			rsrc_id := rh & 0xFFFFFF00
			rsrc_flag := rh & 0xFF
			doff, _ := le.get_u32(data[ro+4:], .Little)
			if rsrc_flag == 0x02 { continue }
			if rsrc_id == 0x30000000 { image_off = int(doff) }
		}
	} else {
		if low_fmt != 0xFFFFFFFF {
			header_at += vtf_level_size(VTF_Format(low_fmt), low_w, low_h, 1)
		}
		image_off = header_at
	}
	if image_off <= 0 || image_off >= len(data) { return }

	// Mipmaps are stored smallest -> largest; skip all smaller mips to reach level 0.
	is_cube := (flags & VTF_FLAGS_ENVMAP) != 0
	has_sphere := ver_min < 5
	face_data_count := (6 + (1 if has_sphere else 0)) if is_cube else 1
	nf := max(int(num_frames), 1)

	off := image_off
	for lvl := num_levels - 1; lvl >= 1; lvl -= 1 {
		mw := max(int(w) >> uint(lvl), 1)
		mh := max(int(h) >> uint(lvl), 1)
		face_sz := vtf_level_size(fmt, mw, mh, depth)
		off += face_sz * face_data_count * nf
	}
	top_sz := vtf_level_size(fmt, int(w), int(h), depth)
	if top_sz <= 0 || off + top_sz > len(data) { return }
	src := data[off:off+top_sz]

	rgba := make([]byte, int(w) * int(h) * 4, allocator)
	if vtf_is_bc(fmt) {
		decode_bc(fmt, src, int(w), int(h), rgba)
	} else {
		n := int(w) * int(h)
		#partial switch fmt {
		case .RGBA8888:
			copy(rgba, src[:n*4])
		case .ABGR8888:
			for i in 0..<n {
				rgba[i*4+0], rgba[i*4+1], rgba[i*4+2], rgba[i*4+3] = src[i*4+3], src[i*4+2], src[i*4+1], src[i*4+0]
			}
		case .ARGB8888:
			for i in 0..<n {
				rgba[i*4+0], rgba[i*4+1], rgba[i*4+2], rgba[i*4+3] = src[i*4+1], src[i*4+2], src[i*4+3], src[i*4+0]
			}
		case .BGRA8888:
			for i in 0..<n {
				rgba[i*4+0], rgba[i*4+1], rgba[i*4+2], rgba[i*4+3] = src[i*4+2], src[i*4+1], src[i*4+0], src[i*4+3]
			}
		case .BGRX8888:
			for i in 0..<n {
				rgba[i*4+0], rgba[i*4+1], rgba[i*4+2], rgba[i*4+3] = src[i*4+2], src[i*4+1], src[i*4+0], 255
			}
		case .RGB888:
			for i in 0..<n {
				rgba[i*4+0], rgba[i*4+1], rgba[i*4+2], rgba[i*4+3] = src[i*3+0], src[i*3+1], src[i*3+2], 255
			}
		case .BGR888:
			for i in 0..<n {
				rgba[i*4+0], rgba[i*4+1], rgba[i*4+2], rgba[i*4+3] = src[i*3+2], src[i*3+1], src[i*3+0], 255
			}
		case .I8:
			for i in 0..<n {
				m := src[i]
				rgba[i*4+0], rgba[i*4+1], rgba[i*4+2], rgba[i*4+3] = m, m, m, 255
			}
		case .BGRA5551:
			for i in 0..<n {
				v, _ := le.get_u16(src[i*2:], .Little)
				b := byte(((v >> 0) & 31) * 255 / 31)
				g := byte(((v >> 5) & 31) * 255 / 31)
				r := byte(((v >> 10) & 31) * 255 / 31)
				a := byte(255 if (v >> 15) != 0 else 0)
				rgba[i*4+0], rgba[i*4+1], rgba[i*4+2], rgba[i*4+3] = r, g, b, a
			}
		case .UV88:
			for i in 0..<n {
				rgba[i*4+0], rgba[i*4+1], rgba[i*4+2], rgba[i*4+3] = src[i*2+0], src[i*2+1], 128, 255
			}
		case:
			delete(rgba, allocator)
			return
		}
	}

	has_alpha := (flags & (VTF_FLAGS_ONEBITALPHA | VTF_FLAGS_EIGHTBITALPHA)) != 0
	img = VTF_Image{
		width = int(w),
		height = int(h),
		depth = depth,
		flags = flags,
		format = fmt,
		reflectivity = {rx, ry, rz},
		bump_scale = bump_scale,
		rgba = rgba,
		has_alpha = has_alpha,
	}
	return img, true
}
