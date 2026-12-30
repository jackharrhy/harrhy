// Preserve the first occurrence of each byte record. Byte keys deliberately
// distinguish signed zero, texture seams and every packed colour channel.
package mesh

import le "core:encoding/endian"

@(private)
index_records :: proc($N: int, src, dst: []byte, remap: []u32, hint: int) -> (int, bool) {
	if len(src)%N != 0 || len(dst) < len(src) || len(remap) != len(src)/N ||
	   u64(len(remap)) > u64(max(u32)) { return 0, false }
	table, err := make(map[[N]byte]u32, hint)
	if err != nil { return 0, false }
	defer delete(table)
	used := 0
	for &slot, i in remap {
		key: [N]byte
		copy(key[:], src[i*N:][:N])
		_, id, fresh, failure := map_entry(&table, key)
		if failure != nil { return 0, false }
		if fresh {
			id^ = u32(used/N)
			copy(dst[used:used+N], key[:])
			used += N
		}
		slot = id^
	}
	return used, true
}

// Compact in place only after checking all references. The caller submits
// static batches here. Per-vertex animation data keeps its original indices.
weld :: proc(vertices, indices: []byte) -> (int, bool) {
	count := len(vertices)/36
	if len(indices)%4 != 0 || len(vertices)%36 != 0 { return 0, false }
	for i := 0; i < len(indices); i += 4 {
		id, _ := le.get_u32(indices[i:], .Little)
		if u64(id) >= u64(count) { return 0, false }
	}
	remap, err := make([]u32, count)
	if err != nil { return 0, false }
	defer delete(remap)
	n, ok := index_records(36, vertices, vertices, remap, count)
	if !ok { return 0, false }
	for i := 0; i < len(indices); i += 4 {
		id, _ := le.get_u32(indices[i:], .Little)
		le.put_u32(indices[i:], .Little, remap[id])
	}
	return n, true
}
