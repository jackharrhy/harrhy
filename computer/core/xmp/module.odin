// The context owns all libxmp pointers. Close once, after copying the song.
package xmp

import "core:c"

Loaded :: struct {
	handle: Context,
	info:   Module_Info,
}

open_memory :: proc(data: []byte) -> (Loaded, i32) {
	if len(data) == 0 || i64(len(data)) > i64(max(c.long)) { return {}, -ERROR_INVALID }
	m := Loaded{handle = create_context()}
	if m.handle == nil { return {}, -ERROR_SYSTEM }
	code := load_module_from_memory(m.handle, raw_data(data), c.long(len(data)))
	if code < 0 {
		free_context(m.handle)
		return {}, code
	}
	get_module_info(m.handle, &m.info)
	if m.info.mod == nil {
		close(&m)
		return {}, -ERROR_LOAD
	}
	return m, 0
}

close :: proc(m: ^Loaded) {
	if m.handle == nil { return }
	release_module(m.handle)
	free_context(m.handle)
	m^ = {}
}

// Both C structures have a single-element trailing array. libxmp allocates
// one index per channel and one event per track row.
events :: proc(m: ^Module, pattern, channel: int) -> []Event {
	if pattern < 0 || pattern >= int(m.pat) || channel < 0 || channel >= int(m.chn) { return nil }
	p := m.xxp[pattern]
	if p == nil { return nil }
	i := ([^]i32)(raw_data(p.index[:]))[channel]
	if i < 0 || i >= m.trk { return nil }
	t := m.xxt[i]
	if t == nil || t.rows <= 0 { return nil }
	return raw_data(t.event[:])[:min(t.rows, p.rows)]
}
