// One cache per surface lease. GPU-written textures leave this cache because
// only the GPU has their current contents. All other images can be paged out.
package residency

import "core:mem/virtual"
import "core:slice"

Usage :: struct {
	working_bytes, resident_bytes, target_bytes: u64,
	growths, evictions, first_loads, reloads, upload_bytes: u64,
}

Page :: struct {
	width, height: u32,
	pixels: []byte,
	last: u64,
	resident, loaded: bool,
}

Candidate :: struct { last: u64, id: u32 }
Upload :: struct { id, width, height: u32, pixels: []byte }
Plan :: struct { evict: []u32, load: []Upload }
Cache :: struct {
	pages: map[u32]Page,
	serial: u64,
	cold: [dynamic]Candidate,
	evict: [dynamic]u32,
	load: [dynamic]Upload,
	usage: Usage,
}

release :: proc(page: Page) {
	virtual.release(raw_data(page.pixels), uint(len(page.pixels)))
}

destroy :: proc(c: ^Cache) {
	for _, page in c.pages { release(page) }
	delete(c.pages)
	delete(c.cold)
	delete(c.evict)
	delete(c.load)
	c^ = {}
}

forget :: proc(c: ^Cache, id: u32) {
	if p, ok := c.pages[id]; ok {
		if p.resident { c.usage.resident_bytes -= u64(len(p.pixels)) }
		release(p)
		delete_key(&c.pages, id)
	}
}

Update :: enum u32 { Invalid, No_Memory, Keep, Remove, Patch }

// Validate and secure replacement storage before discarding any previous image.
// Rows that were never written read back as zero from fresh anonymous pages.
stage :: proc(c: ^Cache, id, w, h, y, limit: u32, rows: []byte, same_device_image: bool) -> Update {
	if id == 0 { return .Invalid }
	if w == 0 && h == 0 && y == 0 && len(rows) == 0 {
		forget(c, id)
		return .Remove
	}
	if w == 0 || h == 0 || max(w, h) > limit || y > h { return .Invalid }
	stride := u64(w) * 4
	n := u64(len(rows))
	if u64(h) > u64(max(int))/stride || n%stride != 0 || n/stride > u64(h-y) {
		return .Invalid
	}
	p := &c.pages[id]
	if p == nil && same_device_image {
		// A stripe in a render target cannot supply the other rows on reload.
		c.usage.upload_bytes += n
		return .Patch
	}
	action := Update.Keep
	if p == nil || p.width != w || p.height != h {
		size := uint(stride*u64(h))
		data, err := virtual.reserve(size)
		if err != nil { return .No_Memory }
		if virtual.commit(raw_data(data), size) != nil {
			virtual.release(raw_data(data), size)
			return .No_Memory
		}
		forget(c, id)
		c.pages[id] = Page{width = w, height = h, pixels = data[:size]}
		p = &c.pages[id]
		action = .Remove
	} else if p.resident {
		c.usage.upload_bytes += n
		action = .Patch
	}
	offset := int(stride*u64(y))
	copy(p.pixels[offset:], rows)
	return action
}

older :: proc(a, b: Candidate) -> bool {
	return a.last < b.last || (a.last == b.last && a.id < b.id)
}

// Only simultaneous demand raises the high water mark. Reuse scratch storage
// across frames, including the list of cold textures sorted under pressure.
plan :: proc(c: ^Cache, ids: []u32) -> Plan {
	c.serial += 1
	clear(&c.evict)
	clear(&c.load)
	active, missing := u64(0), u64(0)
	for id in ids {
		p := &c.pages[id]
		if p == nil || p.last == c.serial { continue }
		p.last = c.serial
		active += u64(len(p.pixels))
		if !p.resident {
			missing += u64(len(p.pixels))
			append(&c.load, Upload{id, p.width, p.height, p.pixels})
		}
	}
	u := &c.usage
	u.working_bytes = active
	if active > u.target_bytes {
		u.target_bytes = max(u.target_bytes, 1)
		for u.target_bytes < active { u.target_bytes *= 2 }
		u.growths += 1
	}
	if u.resident_bytes + missing > u.target_bytes {
		clear(&c.cold)
		for id, p in c.pages {
			if p.resident && p.last != c.serial { append(&c.cold, Candidate{p.last, id}) }
		}
		slice.sort_by(c.cold[:], older)
		for victim in c.cold {
			if u.resident_bytes + missing <= u.target_bytes { break }
			p := &c.pages[victim.id]
			p.resident = false
			u.resident_bytes -= u64(len(p.pixels))
			u.evictions += 1
			append(&c.evict, victim.id)
		}
	}
	return {c.evict[:], c.load[:]}
}

// Device allocation can fail. Only the successful prefix is resident.
finish :: proc(c: ^Cache, completed: int) {
	for op in c.load[:completed] {
		p := &c.pages[op.id]
		if p.loaded { c.usage.reloads += 1 } else { c.usage.first_loads += 1 }
		p.resident, p.loaded = true, true
		c.usage.resident_bytes += u64(len(op.pixels))
		c.usage.upload_bytes += u64(len(op.pixels))
	}
	clear(&c.load)
}
