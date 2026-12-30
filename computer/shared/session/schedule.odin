// Resume at each host operation. Every transition is deterministic given a
// clock sample and the result of the previous operation. No device handles,
// guest pointers or wall clock reads belong in the scheduler.
package stitch_session

// Frame flags describe classes of changes. Pane identity lives in the
// session's slot records, never in a bit position.
PORTS :: 1<<16 - BASE
ROOT :: 1
CHILD :: 2
TOPOLOGY :: 4
NESTED :: 8

Action :: enum u32 {
	Start, Post, Program, Begin, Poll, Route, Tick, Deliver, Retire, Publish,
	Root, Healthy, Display, Done,
}
Result :: enum u32 { Waiting, Frame, Close, Fault }
Step :: struct {
	action: Action,
	port, dirty, closed, ticks: u32,
	dt, period, credit: f64,
	cursor, first, priority, background, ports: u32,
}
Clock :: struct {
	root, post: f64,
	index, healthy, turn: u32,
}
Observation :: struct {
	credit: f64,
	post_count, root_units, units: u32,
	result: Result,
	program, present, restored, events, live, audio, published: bool,
	poster, fault, image, barrier, topology, nested: bool,
	live_clock, poll_remote: bool,
	audio_port: u32, // one-based, zero when silent
	idle_cores, queue_ms, elapsed_ms, estimate_ms, root_ms: f64,
}

@(private)
period :: proc(units: u32) -> f64 {
	return f64(max(units,1))*1000/300
}

@(private)
root_due :: proc(step: ^Step, c: ^Clock, o: ^Observation) -> bool {
	ms := period(o.root_units)
	c.root = min(c.root+step.dt, 3*ms)
	due := c.root >= ms
	if due || !o.present || (!o.program && (o.events || step.dirty&CHILD != 0)) {
		if due || o.program { c.root = max(0, c.root-ms) }
		return true
	}
	return false
}

@(private)
next_port :: proc(s: ^Step) -> Action {
	s.cursor += 1
	if s.cursor < s.ports {
		s.port = (s.first+s.cursor)%s.ports
		if s.priority != 0 {
			s.port = (s.first+s.cursor-1)%(s.ports-1)
			if s.port >= s.priority-1 { s.port += 1 }
		}
		return .Poll
	}
	if s.closed != 0 {
		s.dirty |= CHILD | TOPOLOGY
		return .Retire
	}
	return .Publish
}

// Always service the audible clock and give one due background pane a
// rotating turn. Extra work must fit both the audio and display deadlines.
@(private)
admit :: proc(s: ^Step, c: ^Clock, o: ^Observation) -> bool {
	if !o.live_clock || s.priority == s.port+1 { return true }
	if s.background == 0 {
		s.background += 1
		// Advance past the pane that actually ran, skipping holes in the desk.
		slot := s.port
		if s.priority != 0 && s.port >= s.priority { slot -= 1 }
		c.turn = (slot+1) % max(1,s.ports-u32(s.priority != 0))
		return true
	}
	window := period(o.root_units)
	if s.priority != 0 { window = min(window, o.queue_ms) }
	return o.elapsed_ms + o.estimate_ms + o.root_ms < window*clamp(o.idle_cores,0,1)
}

@(private)
transition :: proc(s: ^Step, c: ^Clock, o: ^Observation) -> Action {
	switch s.action {
	case .Start:
		s.dt = clamp(s.dt, 0, 50) if s.dt >= 0 else 0
		if c.index < o.post_count {
			c.post += s.dt
			if c.index != 0 && c.post < 28 { return .Display }
			c.post = 0
			c.index += 1
			s.dirty |= ROOT
			return .Post
		}
		if !o.program { return .Begin }
		if !root_due(s,c,o) { return .Display }
		s.dirty |= ROOT
		return .Program
	case .Begin:
		if s.ports==0 { return .Publish }
		if o.live_clock {
			if o.audio_port<=s.ports { s.priority = o.audio_port }
			count := s.ports - u32(s.priority != 0)
			s.first = c.turn % max(count,1)
			s.port = s.priority-1 if s.priority != 0 else s.first
		}
		return .Poll
	case .Poll:
		if o.poster { s.dirty |= CHILD }
		if o.fault { s.dirty |= TOPOLOGY }
		if !o.live { return next_port(s) }
		s.ticks = 0
		s.period = period(o.units)
		s.credit = min(o.credit+s.dt, 3*s.period)
		return .Route
	case .Route:
		// A key or pointer may wake an interactive pane early. An audio
		// producer must stay on its own clock even with a 120 Hz mouse.
		// A remote poll can only return previously clocked frames.
		if (o.poll_remote || s.credit >= s.period || (!o.audio && (!o.published || o.events))) && admit(s,c,o) { return .Tick }
		return next_port(s)
	case .Tick:
		switch o.result {
		case .Waiting: s.credit = min(s.credit,s.period)
		case .Close: s.closed += 1
		case .Fault: s.dirty |= TOPOLOGY
		case .Frame:
			s.credit = max(0, s.credit-s.period)
			s.ticks += 1
			return .Deliver
		}
		return next_port(s)
	case .Deliver:
		if o.image { s.dirty |= CHILD }
		// A later frame can depend on persistent writes. Present these
		// before ticking again and carry the remaining time forward.
		if !o.barrier && s.ticks < 2 && (s.credit >= s.period || (o.events && !o.audio)) && admit(s,c,o) { return .Tick }
		return next_port(s)
	case .Retire: return .Publish
	case .Publish:
		if root_due(s,c,o) { return .Root }
		return .Display
	case .Root:
		if o.image { s.dirty |= ROOT }
		if o.topology { s.dirty |= TOPOLOGY }
		if o.restored {
			c.healthy += 1
			if c.healthy == 30 { return .Healthy }
		}
		return .Display
	case .Healthy, .Program, .Post: return .Display
	case .Display:
		if o.nested { s.dirty |= NESTED }
		return .Done
	case .Done: return .Done
	}
	return .Done
}

advance :: proc(s: ^Step, c: ^Clock, o: ^Observation) {
	s.action = transition(s,c,o)
}
