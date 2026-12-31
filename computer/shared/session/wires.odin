package stitch_session

import "../../sdk/odin/pins"
import "../../sdk/odin/canvas"
import documents "../documents"

// A source owns a socket until disconnected or its lease changes. The
// returned table is installed as one update. Failed requests never evict.
Wire :: struct {
	src_port, src_pin, src_epoch, dst_port, dst_pin, dst_epoch: u32,
	socket: u32,
}
Table :: struct {
	items: []Wire,
	count: u32,
}
Op :: enum u32 { Prune, Connect, Disconnect, Unplug, Remove }
Change :: struct {
	op: Op,
	src, output, dst, input: u32,
	socket: i32,
}
Changed :: struct { socket: i32, reset: u32, changed: bool }

@(private)
valid :: proc(s: Slot) -> bool {
	return s.epoch != 0 && s.state != EMPTY && s.state != FAULT && s.state != REVOKED
}

@(private)
current :: proc(slots: []Slot, w: Wire) -> bool {
	if max(w.src_port,w.dst_port) >= u32(len(slots)) { return false }
	a,b := slots[w.src_port], slots[w.dst_port]
	if a.secret || b.secret || a.epoch != w.src_epoch || b.epoch != w.dst_epoch || !valid(a) || !valid(b) { return false }
	if _,sample := pins.sampler(w.src_pin,w.dst_pin); sample { return !a.secret && !b.secret && b.role != SLAB && pins.matches(a.pins,b.inputs,w.src_pin,w.dst_pin,a.inputs) }
	if pins.kind(w.src_pin,w.dst_pin)!=.Probe {return false}
	if b.role==SLAB {return w.socket<pins.count(b.inputs)}
	return w.socket==0 && (b.role==PROBE || pins.accepts_probe(b.inputs))
}

source :: proc(slots: ^Slots, table: ^Table, port, socket: u32) -> i32 {
	if port >= u32(len(slots^)) || socket >= pins.count(slots[port].inputs) || table.count > u32(len(table.items)) { return -1 }
	for w in table.items[:table.count] {
		if w.dst_port != port || u32(w.socket) != socket || !current(slots[:],w) { continue }
		_,sample := pins.sampler(w.src_pin,w.dst_pin)
		if sample || slots[port].role == SLAB && w.dst_pin == pins.PROBE { return i32(w.src_port) }
	}
	return -1
}

// Evaluate the same final assignment as the room authority. Epochs belong
// to local leases, while the dependency test only needs stable node keys.
would_cycle :: proc(slots: []Slot, t: ^Table, c: Change) -> bool {
    if t.count==0 {return false}
    scratch:=make([]canvas.Change,int(t.count)+1)
    defer delete(scratch)
    links:=documents.Links{edges=scratch}
    for w in t.items[:t.count] {
        if !current(slots,w) || w.dst_port==c.dst && w.dst_pin==c.input && c.input!=pins.PROBE ||
           c.output==pins.BENTO && w.src_port==c.src && w.src_pin==c.output {continue}
        scratch[links.count]={1,canvas.WIRE,u32le(w.dst_port+1),u32le(w.src_port+1),u32le(w.src_pin),u32le(w.dst_pin)}
        links.count+=1
    }
    scratch[links.count]={1,canvas.WIRE,u32le(c.dst+1),u32le(c.src+1),u32le(c.output),u32le(c.input)}
    links.count+=1
    return !documents.acyclic(&links)
}

change :: proc(slots: ^Slots, t: ^Table, c: Change) -> Changed {
	return change_slice(slots[:],t,c)
}

change_slice :: proc(slots: []Slot, t: ^Table, c: Change) -> Changed {
	out := Changed{socket=-1}
	if t.count > u32(len(t.items)) { return out }
	feed,sample := pins.sampler(c.output,c.input)
	if c.op == .Connect {
		if c.socket < -1 {return out}
		if max(c.src,c.dst) >= u32(len(slots)) || c.src == c.dst || pins.kind(c.output,c.input) == .Invalid { return out }
		if !valid(slots[c.src]) || !valid(slots[c.dst]) || slots[c.src].secret || slots[c.dst].secret { return out }
        if !sample && slots[c.dst].role!=SLAB {
            if c.socket>0 || slots[c.dst].role!=PROBE && !pins.accepts_probe(slots[c.dst].inputs) {return out}
        }
		if sample && (slots[c.dst].role == SLAB ||
		              !pins.matches(slots[c.src].pins,slots[c.dst].inputs,c.output,c.input,slots[c.src].inputs) ||
		              c.socket != -1 && c.socket != i32(feed)) { return out }
        if would_cycle(slots,t,c) {return out}
	}
	kept := u32(0)
	found, replace := -1,-1
	for w in t.items[:t.count] {
		dest := w.dst_port == c.dst && w.dst_pin == c.input
		if sample && c.op == .Connect {
			k,was_sample := pins.sampler(w.src_pin,w.dst_pin)
			dest = was_sample && w.dst_port == c.dst && k == feed
		}
		same := w.src_port == c.src && w.src_pin == c.output
		remove := false
		switch c.op {
		case .Prune, .Connect:
            // One editor follows one target. Repatching moves the document cable.
            remove = !current(slots,w) || c.op==.Connect && c.output==pins.BENTO && same && !dest
		case .Disconnect: remove = dest && same
		case .Unplug: remove = dest && i32(w.socket) == c.socket
		case .Remove: remove = w.src_port == c.src || w.dst_port == c.src
		}
		if remove {
			if w.dst_pin == 2 && w.dst_port < u32(len(slots)) && slots[w.dst_port].role != SLAB { out.reset = 1 }
			continue
		}
		if dest && c.op == .Connect {
			if c.input == 2 && slots[c.dst].role == SLAB {
				if w.src_port == c.src { found = int(w.socket) }
			} else {
				if same { found = int(w.socket) }
				if c.input == 2 || sample || c.input == pins.SPEAKER { replace = int(kept) }
			}
		}
		t.items[kept] = w
		kept += 1
	}
	out.changed = kept != t.count
	t.count = kept
	if c.op != .Connect { return out }
	a,b := slots[c.src], slots[c.dst]
	multi := b.role == SLAB && c.input == 2
	if multi && a.secret { return out }
	if found >= 0 {
		if c.socket == -1 || c.socket == i32(found) { out.socket = i32(found) }
		return out
	}
	k := max(c.socket,0)
	if sample { k = i32(feed) }
	if multi {
		limit:=i32(pins.count(b.inputs))
		for ; k<limit; k+=1 {
			busy:=false
			for w in t.items[:t.count] {
				if w.dst_port==c.dst && w.dst_pin==c.input && w.socket==u32(k) { busy=true; break }
			}
			if !busy { break }
			if c.socket!=-1 { return out }
		}
		if k>=limit { return out }
	} else if !sample && k!=0 { return out }
	if replace < 0 && t.count == u32(len(t.items)) { return out }
	if replace >= 0 {
		// Replacements appear last, preserving the order of surviving edges.
		last := int(t.count)-1
		copy(t.items[replace:last], t.items[replace+1:last+1])
		t.count -= 1
	}
	if c.input == 2 && !multi { out.reset = 1 }
	t.items[t.count] = {c.src,c.output,a.epoch,c.dst,c.input,b.epoch,u32(k)}
	t.count += 1
	out.socket, out.changed = k,true
	return out
}
