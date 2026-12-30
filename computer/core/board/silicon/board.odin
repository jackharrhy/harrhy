package silicon

Board :: struct {
    chips: []Chip,
    wires: []Wire,
    gates, cpus: [dynamic]u16,
    feedback, dirty: bool,
    faults: []Fault,
    values: []bool,
    frame: u32,
    links: []Link,
    ambient, melt: u32,
    pads: [dynamic]Pad_Port,
    roms, displays: [dynamic]u16,
    flash: [dynamic]Flash_Port,
    dark: bool,
    dacs, keyboards, flash_ids: [dynamic]u16,
    table: Topology,
    ports: int,
    jtag: u16,
    pending: []int,
    reply_bytes: int,
}

create :: proc(n, count: int, ambient, melt: u32) -> ^Board {
    b := new(Board)
    b.links = make([]Link, count)
    b.ambient, b.melt = ambient, melt
    for &l in b.links { l.temperature = ambient }
    b.chips = make([]Chip, n)
    for &c in b.chips { c.plugged = true }
    return b
}

destroy :: proc(b: ^Board) {
    release(&b.table)
    delete(b.dacs)
    delete(b.keyboards)
    delete(b.flash_ids)
    delete(b.pending)
    delete(b.links)
    delete(b.pads)
    delete(b.roms)
    delete(b.displays)
    delete(b.flash)
    delete(b.faults)
    delete(b.values)
    delete(b.chips)
    delete(b.wires)
    delete(b.gates)
    delete(b.cpus)
    free(b)
}

is_gate :: proc(c: Chip) -> bool {
    #partial switch c.kind {
    case .Nand, .And, .Or, .Xor, .Not, .Quad_And, .Quad_Or, .Quad_Xor: return true
    }
    return false
}

// Gates double as the FIFO. Keep declaration order for equal priorities and
// append the residual graph in wire-settling order when a cycle exists.
bake :: proc(b: ^Board, wires: []Wire, wire_count := -1) {
    b.dirty = true
    delete(b.faults)
    delete(b.values)
    n := len(wires) if wire_count < 0 else wire_count
    b.faults = make([]Fault, n)
    b.values = make([]bool, n)
    delete(b.wires)
    b.wires = make([]Wire, len(wires))
    copy(b.wires, wires)
    clear(&b.dacs)
    clear(&b.keyboards)
    clear(&b.flash_ids)
    clear(&b.roms)
    clear(&b.displays)
    clear(&b.flash)
    clear(&b.cpus)
    clear(&b.gates)
    b.feedback = false
    degree := make([]int, len(b.chips))
    edges := make([][dynamic]u16, len(b.chips))
    defer {
        for list in edges { delete(list) }
        delete(edges)
        delete(degree)
    }
    for &c, i in b.chips {
        c.flags = 0
        #partial switch c.kind {
        case .Cpu: append(&b.cpus, u16(i))
        case .Rom: append(&b.roms, u16(i))
        case .Crt: append(&b.displays, u16(i))
        case .Dac: append(&b.dacs, u16(i))
        case .Keyboard: append(&b.keyboards, u16(i))
        case .Flash:
            append(&b.flash_ids, u16(i))
            append(&b.flash, Flash_Port{u16(i), true})
        }
    }
    for w in wires {
        dst := &b.chips[w.target]
        if w.bit_out == 29 { dst.flags |= 1 }
        if w.bit_out == 30 { dst.flags |= 2 }
        if is_gate(b.chips[w.source]) && is_gate(dst^) {
            degree[w.target] += 1
            append(&edges[w.source], w.target)
        }
    }
    for c, i in b.chips {
        if is_gate(c) && degree[i] == 0 { append(&b.gates, u16(i)) }
    }
    for i := 0; i < len(b.gates); i += 1 {
        for dst in edges[b.gates[i]] {
            degree[dst] -= 1
            if degree[dst] == 0 { append(&b.gates, dst) }
        }
    }
    for d, i in degree {
        if d != 0 {
            b.feedback = true
            append(&b.gates, u16(i))
        }
    }
}

Cable :: struct { index, src, tx, dst, rx: u16 }
Ident :: struct { probe, reply, remote: u16 }
Endpoint :: struct { remote, index, port: u16, reverse: bool }
Route :: struct { index, dst, port, cpu, rom, flash: u16 }
Topology :: struct {
    cpu, rom, flash: []u16,
    cpus, roms, flashes, displays, dacs, keyboards: []u16,
    offsets, probes: []u32,
    sends: []Route,
    ids: []Ident,
    faults: []Fault,
    values: []bool,
}

release :: proc(t: ^Topology) {
    delete(t.cpu)
    delete(t.rom)
    delete(t.flash)
    delete(t.offsets)
    delete(t.probes)
    delete(t.sends)
    delete(t.ids)
    t^ = {}
}

slots :: proc(n: int, list: []u16) -> []u16 {
    result := make([]u16, n)
    for &slot in result { slot = max(u16) }
    for id, i in list { result[id] = u16(i) }
    return result
}

// One directed send per cable. IDENT can walk either way but prefers
// a dedicated outgoing cable. A reply uses the first matching inbound one.
routes :: proc(b: ^Board, links: []Cable, ports: int, jtag: u16) {
    t := &b.table
    b.ports, b.jtag = ports, jtag
    delete(b.pending)
    b.pending = make([]int, len(b.cpus))
    release(t)
    t.faults, t.values = b.faults, b.values
    n := len(b.chips)
    t.cpus, t.roms, t.flashes = b.cpus[:], b.roms[:], b.flash_ids[:]
    t.displays, t.dacs, t.keyboards = b.displays[:], b.dacs[:], b.keyboards[:]
    t.cpu, t.rom, t.flash = slots(n, t.cpus), slots(n, t.roms), slots(n, t.flashes)
    t.offsets = make([]u32, n*ports+1)
    t.probes = make([]u32, n*ports+1)
    t.sends = make([]Route, len(links))
    t.ids = make([]Ident, 2*len(links))
    offsets, probes, ids := t.offsets, t.probes, t.ids
    buckets := make([][dynamic]Endpoint, len(b.chips)*ports)
    defer {
        for list in buckets { delete(list) }
        delete(buckets)
    }
    clear(&b.pads)
    for l in links {
        if b.chips[l.src].kind == .Pad && l.tx == 0 && b.chips[l.dst].kind == .Cpu {
            append(&b.pads, Pad_Port{cable=l, sync=true})
        }
        if int(l.tx) < ports { append(&buckets[int(l.src)*ports+int(l.tx)], Endpoint{l.dst,l.index,l.rx,false}) }
        if int(l.rx) < ports { append(&buckets[int(l.dst)*ports+int(l.rx)], Endpoint{l.src,l.index,l.tx,true}) }
    }
    count, total := 0, 0
    for list, slot in buckets {
        offsets[slot], probes[slot] = u32(count), u32(total)
        src := u16(slot/ports)
        for e in list {
            if !e.reverse && !(src == e.remote && b.chips[src].kind == .Cpu && slot%ports == int(jtag)) {
                id := e.remote
                t.sends[count] = {e.index, id, e.port, t.cpu[id], t.rom[id], t.flash[id]}
                count += 1
            }
            seen := false
            for id in ids[int(probes[slot]):total] {
                if id.remote == e.remote { seen = true; break }
            }
            if seen { continue }
            reply, found, direct := e.index, false, false
            for other in list {
                if other.remote != e.remote { continue }
                if !other.reverse { direct = true }
                if other.reverse && !found { reply, found = other.index, true }
            }
            if e.reverse && direct { continue }
            ids[total] = {e.index, reply, e.remote}
            total += 1
        }
    }
    offsets[len(buckets)], probes[len(buckets)] = u32(count), u32(total)
}
