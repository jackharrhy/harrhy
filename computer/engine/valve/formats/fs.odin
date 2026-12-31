// Unified Source filesystem: overlays BSP pakfile ZIP + ordered VPK mounts + loose dirs.
package formats

import "core:compress/deflate"
import le "core:encoding/endian"
import "core:os"
import "core:path/filepath"
import "core:strings"

ZIP_EOCD_SIG :: u32(0x06054b50)
ZIP_CDFH_SIG :: u32(0x02014b50)
ZIP_LFH_SIG  :: u32(0x04034b50)

Zip_Entry :: struct {
	name:      string,
	method:    u16,
	comp_size: u32,
	raw_size:  u32,
	lh_offset: u32,
}

Zip_Mount :: struct {
	data:    []byte,
	entries: map[string]Zip_Entry,
}

zip_open :: proc(data: []byte, allocator := context.allocator) -> (z: Zip_Mount, ok: bool) {
	if len(data) < 22 { return }
	eocd := -1
	min_off := max(0, len(data) - 65557)
	for i := len(data) - 22; i >= min_off; i -= 1 {
		sig, _ := le.get_u32(data[i:], .Little)
		if sig == ZIP_EOCD_SIG { eocd = i; break }
	}
	if eocd < 0 { return }
	cd_count, _ := le.get_u16(data[eocd+10:], .Little)
	cd_off, _ := le.get_u32(data[eocd+16:], .Little)
	at := int(cd_off)
	z.data = data
	z.entries = make(map[string]Zip_Entry, int(cd_count), allocator)
	for _ in 0..<int(cd_count) {
		if at + 46 > len(data) { break }
		sig, _ := le.get_u32(data[at:], .Little)
		if sig != ZIP_CDFH_SIG { break }
		method, _ := le.get_u16(data[at+10:], .Little)
		comp_sz, _ := le.get_u32(data[at+20:], .Little)
		raw_sz, _ := le.get_u32(data[at+24:], .Little)
		name_len, _ := le.get_u16(data[at+28:], .Little)
		extra_len, _ := le.get_u16(data[at+30:], .Little)
		comment_len, _ := le.get_u16(data[at+32:], .Little)
		lh_off, _ := le.get_u32(data[at+42:], .Little)
		if at + 46 + int(name_len) > len(data) { break }
		raw_name := string(data[at+46:at+46+int(name_len)])
		norm := normalize_source_path(raw_name, allocator)
		z.entries[norm] = Zip_Entry{
			name = norm,
			method = method,
			comp_size = comp_sz,
			raw_size = raw_sz,
			lh_offset = lh_off,
		}
		at += 46 + int(name_len) + int(extra_len) + int(comment_len)
	}
	return z, true
}

zip_destroy :: proc(z: ^Zip_Mount, allocator := context.allocator) {
	for k in z.entries { delete(k, allocator) }
	delete(z.entries)
	z^ = {}
}

zip_read :: proc(z: ^Zip_Mount, path: string, allocator := context.allocator) -> (out: []byte, ok: bool) {
	norm := normalize_source_path(path)
	e, found := z.entries[norm]
	if !found { return nil, false }
	lh := u64(e.lh_offset)
	if lh + 30 > u64(len(z.data)) { return nil, false }
	sig, _ := le.get_u32(z.data[lh:], .Little)
	if sig != ZIP_LFH_SIG { return nil, false }
	nl, _ := le.get_u16(z.data[lh+26:], .Little)
	el, _ := le.get_u16(z.data[lh+28:], .Little)
	start := lh + 30 + u64(nl) + u64(el)
	end := start + u64(e.comp_size)
	if end > u64(len(z.data)) || u64(e.raw_size) > u64(max(int)) { return nil, false }
	payload := z.data[start:end]
	switch e.method {
	case 0: // stored
		if e.comp_size != e.raw_size { return nil, false }
		out = make([]byte, len(payload), allocator)
		copy(out, payload)
		return out, true
	case 8: // deflate (raw)
		dyn: [dynamic]u8
		size := int(e.raw_size)
		err := deflate.decompress_raw(
			&dyn, payload, expected_output_size = size,
			options = {max_output_size = max(1, size)}, allocator = allocator,
		)
		if err != nil || len(dyn) != size {
			delete(dyn)
			return nil, false
		}
		return dyn[:], true
	}
	return nil, false
}

// Source_FS searches pakfile ZIP first, then VPKs in mount order, then loose dirs.
Source_FS :: struct {
	pak:  Zip_Mount,
	has_pak: bool,
	vpks: [dynamic]VPK_Mount,
	dirs: [dynamic]string,
}

fs_mount_vpk :: proc(fs: ^Source_FS, base_path: string) -> bool {
	m, ok := vpk_open(base_path)
	if !ok { return false }
	append(&fs.vpks, m)
	return true
}

fs_mount_pak :: proc(fs: ^Source_FS, pak_bytes: []byte) -> bool {
	z, ok := zip_open(pak_bytes)
	if !ok { return false }
	if fs.has_pak { zip_destroy(&fs.pak) }
	fs.pak = z
	fs.has_pak = true
	return true
}

fs_mount_dir :: proc(fs: ^Source_FS, dir: string) {
	append(&fs.dirs, strings.clone(dir))
}

fs_destroy :: proc(fs: ^Source_FS) {
	if fs.has_pak { zip_destroy(&fs.pak) }
	for &m in fs.vpks { vpk_destroy(&m) }
	delete(fs.vpks)
	for d in fs.dirs { delete(d) }
	delete(fs.dirs)
	fs^ = {}
}

fs_exists :: proc(fs: ^Source_FS, path: string) -> bool {
	norm := normalize_source_path(path)
	if fs.has_pak && norm in fs.pak.entries { return true }
	for &m in fs.vpks {
		if norm in m.entries { return true }
	}
	for d in fs.dirs {
		full, _ := filepath.join({d, norm}, context.temp_allocator)
		if os.exists(full) { return true }
	}
	return false
}

fs_read :: proc(fs: ^Source_FS, path: string, allocator := context.allocator) -> ([]byte, bool) {
	norm := normalize_source_path(path)
	if fs.has_pak {
		if data, ok := zip_read(&fs.pak, norm, allocator); ok { return data, true }
	}
	for &m in fs.vpks {
		if data, ok := vpk_read(&m, norm, allocator); ok { return data, true }
	}
	for d in fs.dirs {
		full, _ := filepath.join({d, norm}, context.temp_allocator)
		if data, err := os.read_entire_file(full, allocator); err == nil { return data, true }
	}
	return nil, false
}
