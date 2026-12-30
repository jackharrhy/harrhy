// Valve Packfile (VPK v1/v2) reader ported from noclip.website/src/SourceEngine/VPK.ts.
package formats

import le "core:encoding/endian"
import "core:fmt"
import "core:os"
import "core:strings"

VPK_MAGIC :: u32(0x55AA1234)
VPK_INLINE_ARCHIVE :: u16(0x07FF)

VPK_Chunk :: struct {
	archive: u16,
	offset:  u32,
	size:    u32,
}

VPK_Entry :: struct {
	path:     string,
	crc:      u32,
	chunks:   []VPK_Chunk,
	metadata: []byte,
}

VPK_Mount :: struct {
	base_path: string,
	version:   u32,
	dir_end:   u32,
	dir_data:  []byte,
	entries:   map[string]VPK_Entry,
}

@(private)
vpk_cstr :: proc(data: []byte, at: ^int) -> (string, bool) {
	if at^ >= len(data) { return "", false }
	start := at^
	for at^ < len(data) && data[at^] != 0 { at^ += 1 }
	if at^ >= len(data) { return "", false }
	s := string(data[start:at^])
	at^ += 1
	return s, true
}

@(private)
normalize_source_path :: proc(raw: string, allocator := context.temp_allocator) -> string {
	s, _ := strings.replace_all(raw, "\\", "/", allocator)
	s = strings.trim_left(s, "/")
	return strings.to_lower(s, allocator)
}

vpk_open :: proc(base_path: string, allocator := context.allocator) -> (mount: VPK_Mount, ok: bool) {
	dir_path := fmt.tprintf("%s_dir.vpk", base_path)
	data, err := os.read_entire_file(dir_path, allocator)
	if err != nil || len(data) < 12 { return }
	magic, _ := le.get_u32(data[0:], .Little)
	if magic != VPK_MAGIC { delete(data, allocator); return }
	version, _ := le.get_u32(data[4:], .Little)
	dir_size, _ := le.get_u32(data[8:], .Little)
	at := 0
	switch version {
	case 1:
		at = 12
	case 2:
		if len(data) < 28 { delete(data, allocator); return }
		at = 28
	case:
		delete(data, allocator)
		return
	}
	dir_end := at + int(dir_size)
	if dir_end > len(data) { delete(data, allocator); return }

	mount.base_path = strings.clone(base_path, allocator)
	mount.version = version
	mount.dir_end = u32(dir_end)
	mount.dir_data = data
	mount.entries = make(map[string]VPK_Entry, 4096, allocator)

	for {
		ext := vpk_cstr(data, &at) or_return
		if len(ext) == 0 { break }
		for {
			dir := vpk_cstr(data, &at) or_return
			if len(dir) == 0 { break }
			for {
				filename := vpk_cstr(data, &at) or_return
				if len(filename) == 0 { break }
				if at + 6 > len(data) { return }
				crc, _ := le.get_u32(data[at:], .Little)
				at += 4
				meta_size, _ := le.get_u16(data[at:], .Little)
				at += 2

				chunks := make([dynamic]VPK_Chunk, 0, 2, allocator)
				for {
					if at + 2 > len(data) { return }
					arch, _ := le.get_u16(data[at:], .Little)
					at += 2
					if arch == 0xFFFF { break }
					if at + 8 > len(data) { return }
					off, _ := le.get_u32(data[at:], .Little)
					sz, _ := le.get_u32(data[at+4:], .Little)
					at += 8
					if sz != 0 {
						append(&chunks, VPK_Chunk{archive = arch, offset = off, size = sz})
					}
				}
				if at + int(meta_size) > len(data) { return }
				meta := data[at:at+int(meta_size)] if meta_size > 0 else nil
				at += int(meta_size)

				full := fmt.aprintf("%s.%s", filename, ext, allocator = allocator) if (len(dir) == 0 || dir == " ") else fmt.aprintf("%s/%s.%s", dir, filename, ext, allocator = allocator)
				norm := strings.to_lower(full, allocator)
				delete(full, allocator)
				mount.entries[norm] = VPK_Entry{
					path = norm,
					crc = crc,
					chunks = chunks[:],
					metadata = meta,
				}
			}
		}
	}
	return mount, true
}

vpk_destroy :: proc(m: ^VPK_Mount, allocator := context.allocator) {
	for k, e in m.entries {
		delete(k, allocator)
		delete(e.chunks, allocator)
	}
	delete(m.entries)
	delete(m.dir_data, allocator)
	delete(m.base_path, allocator)
	m^ = {}
}

vpk_read :: proc(m: ^VPK_Mount, path: string, allocator := context.allocator) -> (out: []byte, ok: bool) {
	norm := normalize_source_path(path)
	entry, found := m.entries[norm]
	if !found { return nil, false }
	total := len(entry.metadata)
	for c in entry.chunks { total += int(c.size) }
	if total == 0 { return nil, true }
	out = make([]byte, total, allocator)
	pos := 0
	if len(entry.metadata) > 0 {
		copy(out[pos:], entry.metadata)
		pos += len(entry.metadata)
	}
	for c in entry.chunks {
		if c.archive == VPK_INLINE_ARCHIVE {
			start := int(m.dir_end) + int(c.offset)
			end := start + int(c.size)
			if end > len(m.dir_data) { delete(out, allocator); return nil, false }
			copy(out[pos:], m.dir_data[start:end])
			pos += int(c.size)
		} else {
			arch_path := fmt.tprintf("%s_%03d.vpk", m.base_path, c.archive)
			f, err := os.open(arch_path)
			if err != nil { delete(out, allocator); return nil, false }
			n, rerr := os.read_at(f, out[pos:pos+int(c.size)], i64(c.offset))
			os.close(f)
			if rerr != nil || n != int(c.size) { delete(out, allocator); return nil, false }
			pos += n
		}
	}
	return out, true
}
