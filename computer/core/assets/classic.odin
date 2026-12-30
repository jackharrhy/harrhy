// Read-only mounted archives. Index offsets borrow the original file, including
// empty lumps. Texture expansion is deferred until a caller requests the image.
package assets

import "core:slice"
import "core:strings"

Classic :: enum { Pak, Doom, Wad }
Record :: struct {
	name: [56]byte,
	length, ordinal: u32,
	offset, size, cooked: int,
	mip: bool,
}

@(private)
mip_size :: proc(lump: []byte) -> (pixels, offset: int) {
	if len(lump) < 40 { return }
	w, h, at := get(lump, 16), get(lump, 20), get(lump, 24)
	if w < 1 || h < 1 || w > 4096 || h > 4096 || at < 40 || w*h > len(lump)-at {
		return
	}
	return w*h, at
}

expand_mip :: proc(lump, palette, dst: []byte) -> bool {
	count, start := mip_size(lump)
	if count == 0 || len(dst) != 8+4*count || len(palette) != 768 { return false }
	copy(dst[:8], lump[16:24])
	for index, i in lump[start:start+count] {
		at, rgb := 8+4*i, 3*int(index)
		copy(dst[at:at+3], palette[rgb:rgb+3])
		dst[at+3] = 0 if index == 255 else 255
	}
	return true
}

@(private)
record_less :: proc(a, b: Record) -> bool {
	for i in 0..<min(a.length, b.length) {
		if a.name[i] != b.name[i] { return a.name[i] < b.name[i] }
	}
	return a.length < b.length || a.length == b.length && a.ordinal < b.ordinal
}

directory :: proc(raw: []byte, kind: Classic) -> (records: []Record, err: string) {
	if len(raw) < 12 || len(raw) > MAX_FILE { return nil, "invalid archive size" }
	magic := string(raw[:4])
	count, at := get(raw, 4), get(raw, 8)
	stride := 0
	switch kind {
	case .Pak:
		if magic != "PACK" || at%64 != 0 { return nil, "invalid PACK header" }
		stride, count, at = 64, at/64, count
	case .Doom:
		if magic != "IWAD" && magic != "PWAD" { return nil, "invalid WAD header" }
		stride = 16
	case .Wad:
		if magic != "WAD2" && magic != "WAD3" { return nil, "invalid texture archive" }
		stride = 32
	}
	if at > len(raw) || count > (len(raw)-at)/stride { return nil, "invalid archive directory" }
	rows := make([]Record, count)
	defer if err != "" { delete(rows) }
	expanded := 0
	for &r, i in rows {
		d := raw[at:at+stride]
		at += stride
		r.ordinal = u32(i)
		name: []byte
		switch kind {
		case .Pak:
			name = d[:56]
			r.offset, r.size = get(d, 56), get(d, 60)
		case .Doom:
			name = d[8:]
			r.offset, r.size = get(d, 0), get(d, 4)
		case .Wad:
			name = d[16:]
			r.offset, r.size = get(d, 0), get(d, 4)
			if d[13] != 0 || get(d, 8) != r.size { return nil, "compressed or malformed WAD2 entry" }
			r.mip = d[12] == 0x44 || d[12] == 0x43
		}
		if r.size > len(raw)-r.offset { return nil, "entry outside archive" }
		if end := strings.index_byte(string(name), 0); end >= 0 { name = name[:end] }
		if why := virtual_path(string(name)); why != "" { return nil, why }
		if kind != .Pak && strings.contains(string(name), "/") { return nil, "invalid WAD name" }
		pos := 0
		if kind == .Wad { pos = copy(r.name[:], "tex/" if r.mip else "lumps/") }
		for ch in name {
			c := ch
			if kind == .Doom {
				if c >= 'a' && c <= 'z' { c -= 32 }
			} else if c >= 'A' && c <= 'Z' { c += 32 }
			r.name[pos] = c
			pos += 1
		}
		r.cooked = r.size
		if r.mip {
			n, _ := mip_size(raw[r.offset:r.offset+r.size])
			if n == 0 { return nil, "invalid MIPTEX" }
			r.cooked = 8+4*n
			pos += copy(r.name[pos:], ".rgba8")
		}
		r.length = u32(pos)
		expanded += r.cooked
		if r.cooked > MAX_FILE || expanded > 4*MAX_FILE { return nil, "archive expansion exceeds limit" }
	}
	slice.sort_by(rows, record_less)
	used := 0
	for r in rows {
		if used > 0 && rows[used-1].name == r.name {
			if kind != .Doom { return nil, "duplicate archive entry" }
			// Map-local lump names recur. The last occurrence is visible.
			used -= 1
		}
		rows[used] = r
		used += 1
	}
	if used == count { return rows, "" }
	result := slice.clone(rows[:used])
	delete(rows)
	return result, ""
}

// Accept common copier byte orders before the owner's independent digest check.
normalize_rom :: proc(bytes: []byte) -> string {
	if len(bytes) != 8<<20 { return "expected an 8 MiB US ROM" }
	switch get(bytes, 0) {
	case 0x40123780: // big endian
	case 0x12408037:
		for i := 0; i < len(bytes); i += 2 { bytes[i], bytes[i+1] = bytes[i+1], bytes[i] }
	case 0x80371240:
		for i := 0; i < len(bytes); i += 4 { slice.reverse(bytes[i:i+4]) }
	case: return "unrecognized N64 ROM magic"
	}
	return ""
}
