// Source text and the displayed room can have different revisions during a drag.
// A proposal can only borrow bytes from the room the reader actually accepted.
package archive

import le "core:encoding/endian"

REQUEST_BYTES :: 20
REPLY_BYTES :: 16
LITERAL :: max(u32)

@(private)
read32 :: proc(src: []byte, at: int) -> u32 {
	v, _ := le.get_u32(src[at:], .Little)
	return v
}

request :: proc(dst: []byte, origin, shown: u32, first, stop: int, inserted: []byte) -> int {
	if len(dst) < REQUEST_BYTES || len(inserted) > len(dst)-REQUEST_BYTES ||
	   first < 0 || stop < first || u64(stop) > u64(max(u32)) || origin > shown { return 0 }
	copy(dst, "FBE1")
	fields := [4]u32{origin, shown, u32(first), u32(stop)}
	for v, i in fields {
		le.put_u32(dst[4+i*4:], .Little, v)
	}
	return REQUEST_BYTES + copy(dst[REQUEST_BYTES:], inserted)
}

Version :: struct { id: u32, source: []byte }
Journal :: struct { serial, acknowledged: u32 }
Proposal :: struct {
	origin, base: int, // Indices into the immutable versions used for this proposal.
	shown, serial: u32,
}
Edit_Error :: enum u32 { None, Truncated, Stale_Display, Stale_Source, Range, Exhausted }

// Confirm a known display even if the new document fails to compile. Leave
// the proposed serial unused until the caller publishes a complete delta.
stage :: proc(j: ^Journal, versions: []Version, input: []byte, limit: int) -> (p: Proposal, pieces: [3][]byte, err: Edit_Error) {
	if len(input) < REQUEST_BYTES || string(input[:4]) != "FBE1" { return {}, {}, .Truncated }
	origin, shown := read32(input, 4), read32(input, 8)
	if origin > shown || shown < j.acknowledged { return {}, {}, .Stale_Display }
	p.origin, p.base = -1, -1
	for v, i in versions {
		if v.id == origin { p.origin = i }
		if v.id == shown { p.base = i }
	}
	if p.origin < 0 { return {}, {}, .Stale_Source }
	if p.base < 0 { return {}, {}, .Stale_Display }
	j.acknowledged = shown
	old := versions[p.origin].source
	first, stop := int(read32(input, 12)), int(read32(input, 16))
	inserted := input[REQUEST_BYTES:]
	if first < 0 || stop < first || stop > len(old) || len(inserted) > limit ||
	   len(old)-(stop-first) > limit-len(inserted) { return {}, {}, .Range }
	if j.serial == max(u32) { return {}, {}, .Exhausted }
	p.shown, p.serial = shown, j.serial+1
	return p, {old[:first], inserted, old[stop:]}, .None
}

reply :: proc(header: []byte, shown: u32, available: int) -> (generation, size: u32, ok: bool) {
	if len(header) < REPLY_BYTES || string(header[:4]) != "FBD1" || read32(header, 4) != shown { return }
	generation, size = read32(header, 8), read32(header, 12)
	return generation, size, generation > shown && available >= 0 && u64(size) <= u64(available)
}

Region :: struct {
	data: []byte,
	mutable: bool, // The guest may have repainted this region since it was sent.
}

@(private)
run :: proc(w: ^Writer, offset: u32, data: []byte) {
	if len(data) == 0 { return }
	word(w, offset)
	word(w, u32(len(data)))
	if offset == LITERAL { emit(w, data) }
}

// Keep both ends when an insertion shifts the rest of a page. Interior
// comparisons use cache lines to bound the overhead of scattered edits.
@(private)
diff :: proc(w: ^Writer, offset: int, old, next: []byte) {
	if len(old) == len(next) && (raw_data(old) == raw_data(next) || string(old) == string(next)) {
		run(w, u32(offset), next)
		return
	}
	n := min(len(old), len(next))
	left, tail := 0, 0
	for left+64 <= n && string(old[left:left+64]) == string(next[left:left+64]) { left += 64 }
	for left+tail+64 <= n &&
	    string(old[len(old)-tail-64:len(old)-tail]) == string(next[len(next)-tail-64:len(next)-tail]) {
		tail += 64
	}
	run(w, u32(offset), next[:left])
	pos, start := left, left
	for pos+64 <= n-tail {
		if string(old[pos:pos+64]) != string(next[pos:pos+64]) {
			pos += 64
			continue
		}
		run(w, LITERAL, next[start:pos])
		start = pos
		for pos+64 <= n-tail && string(old[pos:pos+64]) == string(next[pos:pos+64]) { pos += 64 }
		run(w, u32(offset+start), next[start:pos])
		start = pos
	}
	run(w, LITERAL, next[start:len(next)-tail])
	run(w, u32(offset+len(old)-tail), next[len(next)-tail:])
}

delta :: proc(dst: []byte, shown, serial: u32, old, next: []Region) -> int {
	if serial <= shown { return 0 }
	size: int
	for part in next {
		if len(part.data) > 0x7fff_ffff-size { return 0 }
		size += len(part.data)
	}
	copy(dst, "FBD1")
	w := Writer{dst = dst, used = 4}
	word(&w, shown)
	word(&w, serial)
	word(&w, u32(size))
	offset: int
	for part, i in next {
		if i < len(old) {
			prev := old[i]
			if len(prev.data) > 0x7fff_ffff-offset { return 0 }
			if prev.mutable { run(&w, LITERAL, part.data) }
			else { diff(&w, offset, prev.data, part.data) }
			offset += len(prev.data)
		} else {
			run(&w, LITERAL, part.data)
		}
	}
	return max(w.used, 0)
}

// Short buffers only measure. A failed compile, allocation or stale
// proposal must not consume the next serial.
publish :: proc(j: ^Journal, p: Proposal, dst: []byte, old, next: []Region) -> int {
	if j.serial == max(u32) || p.serial != j.serial+1 || p.shown != j.acknowledged { return 0 }
	size := delta(dst, p.shown, p.serial, old, next)
	if size > 0 && size <= len(dst) { j.serial = p.serial }
	return size
}
