package mesh

import le "core:encoding/endian"
import "../archive"

// Temporary tables use the caller's scratch arena. Only the ordered packet
// and optional reference counts survive publication.
Contacts :: struct {
	points: []byte,
	ids: []u32,
}

contacts :: proc(raw: []byte) -> (Contacts, bool) {
	// Four bytes of header, at most 12 bytes per point and four per index.
	if len(raw)%48 != 0 || len(raw)/12 > (max(int)-4)/16 || u64(len(raw)/12) > u64(max(u32)) { return {}, false }
	points, err := make([]byte, len(raw), context.temp_allocator)
	if err != nil { return {}, false }
	ids, failure := make([]u32, len(raw)/12, context.temp_allocator)
	if failure != nil { return {}, false }
	n, ok := index_records(12, raw, points, ids, len(raw)/48)
	if !ok { return {}, false }
	return {points[:n], ids}, true
}

packet_size :: proc(t: Contacts) -> int {
	return 4+len(t.points)+len(t.ids)*int(archive.contact_stride(u32(len(t.points)/12)))
}

write_contacts :: proc(t: Contacts, packet, counts: []byte) -> bool {
	n := len(t.points)/12
	if len(packet) != packet_size(t) || len(t.points)%12 != 0 ||
	   len(counts) != 0 && len(counts) != n*4 { return false }
	le.put_u32(packet, .Little, u32(n))
	copy(packet[4:], t.points)
	refs := packet[4+len(t.points):]
	stride := int(archive.contact_stride(u32(n)))
	for &b in counts { b = 0 }
	for id, i in t.ids {
		if id >= u32(n) { return false }
		if stride == 2 { le.put_u16(refs[i*2:], .Little, u16(id)) }
		else { le.put_u32(refs[i*4:], .Little, id) }
		if len(counts) > 0 {
			span := counts[int(id)*4:]
			count, _ := le.get_u32(span, .Little)
			le.put_u32(span, .Little, count+1)
		}
	}
	return true
}

Snapshot :: struct { raw, packet, counts: []byte }
@(private)
Triple :: [12]byte
@(private)
Change :: struct { to: Triple, count: u32 }

// The previous packet already maps every corner to a slot. A moved point
// may keep its slot iff every reference moved together and its destination
// is unique and fresh. Splits, merges and topology changes get a full index.
rename :: proc(prev: Snapshot, raw, dst: []byte) -> bool {
	if len(raw) != len(prev.raw) || len(raw)%48 != 0 || len(dst) != len(prev.packet) ||
	   len(dst) < 4 || len(prev.counts)%4 != 0 { return false }
	n := len(prev.counts)/4
	total, _ := le.get_u32(prev.packet, .Little)
	if u64(total) != u64(n) || n > (len(dst)-4)/12 { return false }
	stride := int(archive.contact_stride(total))
	ids := prev.packet[4+12*n:]
	if len(ids) != len(raw)/12*stride { return false }
	changes := make(map[u32]Change)
	targets := make(map[Triple]bool)
	defer delete(changes)
	defer delete(targets)
	block :: 48*64
	for start := 0; start < len(raw); start += block {
		stop := min(start+block, len(raw))
		if string(raw[start:stop]) == string(prev.raw[start:stop]) { continue }
		for i := start; i < stop; i += 12 {
			if string(raw[i:i+12]) == string(prev.raw[i:i+12]) { continue }
			slot: u32
			if stride == 2 {
				x, _ := le.get_u16(ids[i/12*2:], .Little)
				slot = u32(x)
			} else {
				slot, _ = le.get_u32(ids[i/12*4:], .Little)
			}
			if slot >= total { return false }
			to: Triple
			copy(to[:], raw[i:i+12])
			_, change, fresh, err := map_entry(&changes, slot)
			if err != nil { return false }
			if fresh {
				_, _, unique, failure := map_entry(&targets, to)
				if failure != nil || !unique { return false }
				change.to = to
			} else if change.to != to { return false }
			change.count += 1
		}
	}
	for slot, change in changes {
		count, _ := le.get_u32(prev.counts[int(slot)*4:], .Little)
		if change.count != count { return false }
	}
	for i in 0..<n {
		point: Triple
		copy(point[:], prev.packet[4+i*12:][:12])
		if point in targets { return false }
	}
	copy(dst, prev.packet)
	for slot, change in changes {
		point := change.to
		copy(dst[4+int(slot)*12:], point[:])
	}
	return true
}
