package archive

import lz4 "core:compress/lz4"
import le "core:encoding/endian"

// Zero bytes written means keep the original room. The header and contact
// table stay directly readable. A stored length follows every terrain or
// geometry block, allowing the loader to expand in place from the end.
pack :: proc(dst, src: []byte, contacts: int) -> (written: int, ok: bool) {
	if len(src) < HEADER || len(src) > 0x7fffffff || len(dst) < len(src) ||
	   contacts < 0 || contacts > len(src)-HEADER || src[27]&0x10 != 0 {
		return 0, false
	}
	end := len(src)-contacts
	if end <= PACKED_HEADER+4 { return 0, true }
	codec, err := new(lz4.LZ4, context.temp_allocator)
	if err != nil { return 0, false }
	buffer, buf_err := make([]byte, lz4.compress_block_bound(min(BLOCK,end-HEADER)), context.temp_allocator)
	if buf_err != nil { return 0, false }

	columns := make([]byte,min(BLOCK,end-HEADER))
	defer delete(columns)
	candidate := make([]byte,len(buffer))
	defer delete(candidate)
	copy(dst[:HEADER],src[:HEADER])
	dst[27] |= 0x10
	at := PACKED_HEADER
	for start := HEADER; start < end; start += BLOCK {
		stop := min(end,start+BLOCK)
		raw := src[start:stop]
		size, error := lz4.compress_block_to_slice(codec,buffer,raw)
		if error != nil || size <= 0 { return 0, false }
		data := size < len(raw) ? buffer[:size] : raw
		// Most of a machined assembly is interleaved vertex data. Try
		// grouping like bytes without assuming a block starts on a vertex.
		flags: u32
		if len(raw) >= COLUMN_BYTES {
			k := 0
			for col in 0..<COLUMN_BYTES {
				for j := col; j < len(raw); j += COLUMN_BYTES {
					columns[k] = raw[j]
					k += 1
				}
			}
			n, err := lz4.compress_block_to_slice(codec,candidate,columns[:k])
			if err != nil || n <= 0 { return 0, false }
			// The guest pays a byte-wise transpose at startup. Reserve it for
			// blocks that save at least a quarter over ordinary LZ4.
			if n*4 < len(data)*3 {
				data, flags = candidate[:n], BY_COLUMNS
			}
		}
		// Keep every prefix smaller than its decoded prefix. Otherwise
		// a later write could overwrite a length the reader still needs.
		if stop-at <= len(data)+4 { return 0, true }
		at += copy(dst[at:],data)
		le.put_u32(dst[at:],.Little,flags|u32(len(data)))
		at += 4
	}
	le.put_u32(dst[HEADER:],.Little,u32(at))
	le.put_u32(dst[HEADER+4:],.Little,u32(end))
	copy(dst[at:],src[end:])
	return at+contacts, true
}
