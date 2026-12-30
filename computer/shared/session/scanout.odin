package stitch_session

// Visible, requested and live are counts of distinct panes.

// Frame-limited checks count complete composites. A pending POST screen or
// a previous lease's texture must never satisfy a new application's request.
Scanout :: struct {
	limit, warmup: u32,
	ticks, count, touched, active, last_live: u32,
	requested, live, visible: u32,
	status: Scanout_Status,
	root_only: bool,
}
Scanout_Status :: enum u32 { Waiting, Presented, Done, Stalled, Missed }

observe :: proc(s: ^Scanout, ports, running, visible, dirty: u32, game, ready: bool) {
	if s.limit == 0 { return }
	if s.ticks == s.warmup {
		s.count, s.touched = 0, 0
	}
	s.ticks += 1
	requested, live := ports, running
	if game {
		requested, live = ROOT, dirty & ROOT
	}
	s.requested, s.live, s.visible = requested, live, visible
	measuring := s.warmup > 0 && s.ticks > s.warmup
	if !ready || visible == 0 || requested != visible || live != requested {
		s.status = .Waiting
		if measuring {
			s.status = .Missed
		} else if s.ticks-s.last_live >= 1200 {
			s.status = .Stalled
		}
		return
	}
	s.count += 1
	s.last_live = s.ticks
	s.active = visible
	if dirty & CHILD != 0 { s.touched += 1 }
	s.status = .Done if s.count == s.limit && s.ticks > s.warmup else .Presented
}

// A failed acquire retains the delta, including zero for an expose. Retry
// only the drawable. Advancing the guest again would drop an edit.
Redraw :: struct {
	pixels: [2]u32,
	dpr, dirty: u32,
	pending: bool,
}

request :: proc(r: ^Redraw, pixels: [2]u32, dpr, dirty: u32, force: bool) -> bool {
	if r.pending { return true }
	if dirty == 0 && !force && r.pixels == pixels && r.dpr == dpr { return false }
	r.pending, r.dirty = true, dirty
	return true
}

acquired :: proc(r: ^Redraw, pixels: [2]u32, dpr: u32) {
	r.pending, r.pixels, r.dpr = false, pixels, dpr
}
