package archive

import le "core:encoding/endian"

// A short output slice is a sizing pass. A caller with a reusable buffer
// generally writes the packet at the first attempt.
@(private)
Writer :: struct { dst: []byte, used: int }

@(private)
emit :: proc(w: ^Writer, data: []byte) {
	if w.used < 0 || len(data) > max(int)-w.used {
		w.used = -1
		return
	}
	if len(data) <= len(w.dst)-w.used { copy(w.dst[w.used:], data) }
	w.used += len(data)
}

@(private)
word :: proc(w: ^Writer, n: u32) {
	if w.used < 0 || w.used > max(int)-4 {
		w.used = -1
		return
	}
	if w.used <= len(w.dst)-4 { le.put_u32(w.dst[w.used:], .Little, n) }
	w.used += 4
}

@(private)
number :: proc(w: ^Writer, value: f32) {
	word(w, transmute(u32)value)
}

@(private)
name :: proc(w: ^Writer, text: []byte) -> bool {
	if len(text) >= 32 { return false }
	for c in text {
		if !('a' <= c && c <= 'z' || 'A' <= c && c <= 'Z' ||
		     '0' <= c && c <= '9' || c == '_' || c == '-') { return false }
	}
	storage: [32]byte
	copy(storage[:], text)
	emit(w, storage[:])
	return true
}
