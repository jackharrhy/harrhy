// Canonical FBMD v1 binary model mesh format:
//   [0..4]  magic   "FBMD"
//   [4..8]  version u32 = 1
//   [8..12] count   u32 = number of submeshes
// Per submesh:
//   u32 mat_len, [mat_len]byte material_name
//   u32 vbytes_len (multiple of 36), [vbytes_len]byte packed 36B vertices
//   u32 index_count, [index_count*4]byte little-endian u32 indices
package compiler

import le "core:encoding/endian"
import "core:strings"

FBMD_MAGIC :: u32(0x444D4246) // "FBMD" LE
FBMD_VERSION :: u32(1)

save_model_bytes :: proc(m: ^Model_Mesh, allocator := context.allocator) -> []byte {
	total := 12
	for s in m.submeshes {
		total += 4 + len(s.material) + 4 + len(s.vertices) + 4 + len(s.indices) * 4
	}
	out := make([]byte, total, allocator)
	at := 0
	le.put_u32(out[at:], .Little, FBMD_MAGIC); at += 4
	le.put_u32(out[at:], .Little, FBMD_VERSION); at += 4
	le.put_u32(out[at:], .Little, u32(len(m.submeshes))); at += 4
	for s in m.submeshes {
		le.put_u32(out[at:], .Little, u32(len(s.material))); at += 4
		copy(out[at:], s.material); at += len(s.material)
		le.put_u32(out[at:], .Little, u32(len(s.vertices))); at += 4
		copy(out[at:], s.vertices); at += len(s.vertices)
		le.put_u32(out[at:], .Little, u32(len(s.indices))); at += 4
		for idx in s.indices {
			le.put_u32(out[at:], .Little, idx); at += 4
		}
	}
	return out
}

load_model_bytes :: proc(data: []byte, allocator := context.allocator) -> (model: ^Model_Mesh, ok: bool) {
	if len(data) < 12 { return nil, false }
	magic, _ := le.get_u32(data[0:], .Little)
	ver, _ := le.get_u32(data[4:], .Little)
	cnt, _ := le.get_u32(data[8:], .Little)
	if magic != FBMD_MAGIC || ver != FBMD_VERSION || int(cnt) > (len(data)-12)/12 { return nil, false }

	at := 12
	subs := make([]Model_Submesh, int(cnt), allocator)
	for i in 0..<int(cnt) {
		if at + 4 > len(data) { return nil, false }
		mlen, _ := le.get_u32(data[at:], .Little); at += 4
		if at + int(mlen) + 4 > len(data) { return nil, false }
		mat := strings.clone(string(data[at:at+int(mlen)]), allocator); at += int(mlen)
		vlen, _ := le.get_u32(data[at:], .Little); at += 4
		if vlen % 36 != 0 || at + int(vlen) + 4 > len(data) { return nil, false }
		vbytes := make([]byte, int(vlen), allocator)
		copy(vbytes, data[at:at+int(vlen)]); at += int(vlen)
		icnt, _ := le.get_u32(data[at:], .Little); at += 4
		if icnt%3 != 0 || at + int(icnt)*4 > len(data) { return nil, false }
		idxs := make([]u32, int(icnt), allocator)
		for j in 0..<int(icnt) {
			idxs[j], _ = le.get_u32(data[at:], .Little); at += 4
			if idxs[j] >= vlen/36 { return nil, false }
		}
		subs[i] = {vertices = vbytes, indices = idxs, material = mat}
	}
	m := new(Model_Mesh, allocator)
	m.submeshes = subs
	return m, true
}
