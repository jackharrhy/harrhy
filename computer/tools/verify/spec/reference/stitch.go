package main

import "math"

// An exposed input resolves to a single terminal inside the definition.
// Instances share immutable definitions but never the route table.
type terminal struct {
	node, pin string
	kind      streamKind
}

type definition struct{ inputs map[string]terminal }
type instance struct {
	def      *definition
	revision uint64
	routes   map[terminal]uint32
}

func (d *definition) start() *instance {
	return &instance{def: d, revision: 1, routes: make(map[terminal]uint32)}
}

type output struct {
	port   terminal
	public bool
}

type project struct {
	instances map[uint32]*instance
	outputs   map[uint32]output
	views     map[uint32]*instance
	last      uint32
}

func fixture() *project {
	speaker := &definition{inputs: map[string]terminal{"in": {"speaker", "in", audio}}}
	return &project{
		instances: map[uint32]*instance{1: speaker.start(), 2: speaker.start()},
		outputs: map[uint32]output{
			1: {terminal{"first", "out", audio}, true},
			2: {terminal{"second", "out", audio}, true},
			3: {terminal{"canvas", "out", image}, true},
			4: {terminal{"internal", "out", audio}, false},
		},
		views: make(map[uint32]*instance),
	}
}

func (p *project) attach(id uint32) (uint32, status) {
	i := p.instances[id]
	if i == nil {
		return 0, absent
	}
	if p.last == math.MaxUint32 {
		return 0, exhausted
	}
	p.last++
	p.views[p.last] = i
	return p.last, ok
}

func (p *project) detach(view uint32) status {
	if p.views[view] == nil {
		return stale
	}
	delete(p.views, view)
	return ok
}

func (p *project) inspect(view uint32, input string) (uint64, uint32, status) {
	i := p.views[view]
	if i == nil {
		return 0, 0, stale
	}
	port, found := i.def.inputs[input]
	if !found {
		return 0, 0, absent
	}
	return i.revision, i.routes[port], ok
}

func (p *project) route(view uint32, expected uint64, input string, source uint32) status {
	i := p.views[view]
	if i == nil {
		return stale
	}
	if i.revision != expected {
		return conflict
	}
	dest, found := i.def.inputs[input]
	if !found {
		return absent
	}
	if source != 0 {
		out, exists := p.outputs[source]
		if !exists {
			return absent
		}
		if !out.public {
			return denied
		}
		if out.port.kind != dest.kind {
			return unsupported
		}
	}
	if i.routes[dest] == source {
		return ok
	}
	if i.revision == math.MaxUint64 {
		return exhausted
	}
	if source == 0 {
		delete(i.routes, dest)
	} else {
		i.routes[dest] = source
	}
	i.revision++
	return ok
}
