package silicon

// The guest owns its live mailbox. Read its available bytes only on demand.
// Reservations cover replies generated earlier in this tick but not delivered yet.
Mailbox :: proc "c"(cpus: rawptr, slot: int, overflow: bool) -> int

outgoing :: proc(b: ^Board, chip, port: u16) -> []Route {
    if int(port) >= b.ports || int(chip) >= len(b.chips) { return nil }
    i := int(chip)*b.ports + int(port)
    return b.table.sends[b.table.offsets[i]:b.table.offsets[i+1]]
}

receiver :: proc(b: ^Board, r: Route) -> bool {
    return r.cpu != max(u16) && r.port != b.jtag && !b.links[r.index].cut && powered(b.chips[r.dst])
}

reply :: proc(b: ^Board, chip, port: u16, bytes: int, reserve, mark: bool,
              cpus: rawptr, mailbox: Mailbox) -> bool {
    if !reserve && bytes == 0 { return true }
    if bytes < 0 || bytes > max(int)-11 { return false }
    size := 8 + ((bytes+3)&~3)
    paths := outgoing(b, chip, port)
    for r in paths {
        if b.links[r.index].cut { continue }
        if receiver(b, r) {
            held := &b.pending[r.cpu]
            if reserve {
                held^ = min(held^, max(int)-size)+size
            } else if mailbox(cpus, int(r.cpu), false)-held^ >= size {
                return true
            }
        } else if !reserve {
            c := b.chips[r.dst]
            #partial switch c.kind {
            case .Linux, .Temple: return true
            case .Nic: if c.plugged && powered(c) { return true }
            }
        }
    }
    if mark && !reserve {
        for r in paths {
            if receiver(b, r) { mailbox(cpus, int(r.cpu), true) }
        }
    }
    return reserve
}

// Payloads stay in the producing device. Ask for the envelope immediately
// before delivery, so no borrowed guest address spans a device operation.
Envelope :: struct { src, port: u16, ident: bool }
Read :: proc "c"(host: rawptr, index: int, out: ^Envelope)
Deliver :: proc "c"(host: rawptr, index: int, route: ^Route)
Probe :: proc "c"(host: rawptr, src, port, slot: u16, entry: ^Ident)
Next :: proc "c"(host: rawptr) -> int

connected :: proc(c: Chip) -> bool {
    return c.kind != .Nic || (c.plugged && powered(c))
}

dispatch :: proc(b: ^Board, host: rawptr, count, budget, rounds: int,
                 read: Read, deliver: Deliver, probe: Probe, next: Next) {
    remaining := budget
    n := count
    for round in 0..<rounds {
        for i in 0..<n {
            if remaining == 0 { return }
            e: Envelope
            read(host, i, &e)
            if int(e.src) >= len(b.chips) || int(e.port) >= b.ports || !connected(b.chips[e.src]) { continue }
            if e.ident {
                remaining -= 1
                cpu := b.table.cpu[e.src]
                if cpu == max(u16) { continue }
                key := int(e.src)*b.ports + int(e.port)
                for &id in b.table.ids[b.table.probes[key]:b.table.probes[key+1]] {
                    if !b.links[id.probe].cut { probe(host, e.src, e.port, cpu, &id) }
                }
                continue
            }
            for &r in outgoing(b, e.src, e.port) {
                if remaining == 0 { return }
                if b.links[r.index].cut || !connected(b.chips[r.dst]) { continue }
                remaining -= 1
                deliver(host, i, &r)
            }
        }
        if round+1 == rounds { return }
        n = next(host)
        if n == 0 { return }
    }
}
