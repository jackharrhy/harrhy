// System indexes are bytes on disk, distinct from in-memory records.
// Each fixed-size string is printable ASCII, terminated and zero padded.
package assets

import "core:strings"

Catalog_App :: struct {
	category, width, height, flags, size: u32,
	id, title, summary, surface: string,
	foreign_surface, local_only: bool,
}
Executor :: struct { id, title: string, carts: []string }
Catalog_File :: struct {
	folder, status, flags, size: u32,
	id, title, summary, runtime: string,
}
Wire :: struct { bit, flags: u32, id, title, summary: string }
Slot_Info :: struct {
	category, runtime, declared, effective, required, plugged, flags, size: u32,
	id, launch, title, summary, hint, source: string,
}

@(private)
Writer :: struct { bytes: []byte, at: int }

@(private)
words :: proc(w: ^Writer, fields: ..u32) {
	for v in fields {
		put(w.bytes, w.at, int(v))
		w.at += 4
	}
}

@(private)
ascii :: proc(w: ^Writer, width: int, s: string) {
	stop := w.at+width
	for c in transmute([]byte)s {
		if w.at+1 >= stop { break }
		if c >= 32 && c <= 126 {
			w.bytes[w.at] = c
			w.at += 1
		}
	}
	for &b in w.bytes[w.at:stop] { b = 0 }
	w.at = stop
}

@(private)
header :: proc(dest: Destination, magic: string, size: int, a, b: u32) -> Writer {
	w := Writer{reserve(dest, 16+size), 4}
	if len(w.bytes) != 0 {
		copy(w.bytes, magic)
		words(&w, 1, a, b)
	}
	return w
}

carts :: proc(apps: []Catalog_App, dest := Destination{}) -> []byte {
	count := min(len(apps), 64)
	w := header(dest, "FBC1", count*128, u32(count), 0)
	if w.bytes == nil { return nil }
	for app, i in apps[:count] {
		words(&w, u32(i), app.category, app.width, app.height, app.flags, app.size)
		ascii(&w, 24, app.id)
		ascii(&w, 32, app.title)
		ascii(&w, 48, app.summary)
	}
	return w.bytes
}

@(private)
prefixed :: proc(s, prefix, separator: string) -> bool {
	return strings.has_prefix(s, prefix) && strings.has_prefix(s[len(prefix):], separator)
}

devices :: proc(apps: []Catalog_App, peers: []Executor, dest := Destination{}) -> []byte {
	count := 1+min(len(peers), 15)
	w := header(dest, "FBD1", count*64, u32(count), 0)
	if w.bytes == nil { return nil }
	for i in 0..<count {
		device := Executor{"local", "This computer", nil}
		caps := u32(2) // Wasm execution
		if i == 0 { caps |= 1 } else { device = peers[i-1] }
		mask: u64
		for app, j in apps[:min(len(apps), 64)] {
			if i == 0 {
				if app.foreign_surface { continue }
			} else {
				if app.local_only { continue }
				installed := false
				for cart in device.carts {
					if cart == app.id { installed = true; break }
				}
				if !installed {
					foreign_app := app.foreign_surface && (app.surface == device.id ||
						prefixed(app.title, device.title, " / "))
					if !foreign_app && app.id != device.id && !prefixed(app.id, device.id, "_") { continue }
					caps |= 4
				}
			}
			mask |= 1 << uint(j)
		}
		words(&w, u32(i), caps, u32(mask), u32(mask>>32))
		ascii(&w, 16, device.id)
		ascii(&w, 32, device.title)
	}
	return w.bytes
}

files :: proc(entries: []Catalog_File, dest := Destination{}) -> []byte {
	count := min(len(entries), 192)
	w := header(dest, "FBF1", count*160, u32(count), 0)
	if w.bytes == nil { return nil }
	for e in entries[:count] {
		words(&w, e.folder, e.status, e.flags, e.size)
		ascii(&w, 28, e.id)
		ascii(&w, 36, e.title)
		ascii(&w, 56, e.summary)
		ascii(&w, 24, e.runtime)
	}
	return w.bytes
}

@(private)
write_slot :: proc(w: ^Writer, e: Slot_Info) {
	words(w, e.category, e.runtime, e.declared, e.effective, e.required, e.plugged, e.flags, e.size)
	ascii(w, 64, e.id)
	ascii(w, 32, e.launch)
	ascii(w, 80, e.title)
	ascii(w, 144, e.summary)
	ascii(w, 144, e.hint)
	ascii(w, 128, e.source)
}

rack :: proc(wires: []Wire, slots: []Slot_Info, mask: u32, unplugged: bool, dest := Destination{}) -> []byte {
	wn := min(len(wires), 32)
	sn := min(len(slots), 160)
	if unplugged && sn != 1 { return nil }
	count := u32(wn)
	if !unplugged { count |= u32(sn)<<16 }
	w := header(dest, "FBUP" if unplugged else "FBRK", wn*160+sn*624, count, mask)
	if w.bytes == nil { return nil }
	if unplugged { write_slot(&w, slots[0]) }
	for e in wires[:wn] {
		words(&w, e.bit, e.flags)
		ascii(&w, 32, e.id)
		ascii(&w, 48, e.title)
		ascii(&w, 72, e.summary)
	}
	if !unplugged {
		for e in slots[:sn] { write_slot(&w, e) }
	}
	return w.bytes
}

document :: proc(blocks: [][6]u32, spans, toc: [][4]u32, text: []byte, offset, length: u32, dest := Destination{}) -> []byte {
	size := 16 + len(blocks)*24 + (len(spans)+len(toc))*16 + len(text)
	w := header(dest, "FDD1", size, u32(len(blocks)), u32(len(spans)))
	if w.bytes == nil { return nil }
	words(&w, u32(len(toc)), u32(len(text)), offset, length)
	for &b in blocks { words(&w, ..b[:]) }
	for &s in spans { words(&w, ..s[:]) }
	for &t in toc { words(&w, ..t[:]) }
	copy(w.bytes[w.at:], text)
	return w.bytes
}

doc_index :: proc(rows: [][10]u32, text: []byte, dest := Destination{}) -> []byte {
	w := header(dest, "FDI1", len(rows)*40+len(text), u32(len(rows)), u32(len(text)))
	if w.bytes == nil { return nil }
	for &r in rows { words(&w, ..r[:]) }
	copy(w.bytes[w.at:], text)
	return w.bytes
}
