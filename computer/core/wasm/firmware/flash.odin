package firmware

import s "../../board/silicon"

// A prepared instance has independent memory, rings, fuel and globals. Its
// initialization cannot publish output or disturb the active chip.
Flash :: struct {
    guest: Guest,
    spans: []s.Span,
}

// The owner calls this between advances, or from a wired JTAG commit after
// the CPU phase. The supplied portable bytes only select a registry entry.
stage_flash :: proc(g: ^Guest, code: []byte) -> string {
    if g.allowance == 0 { return "no firmware socket" }
    if g.pending != nil { return "firmware change already pending" }
    context.allocator = g.allocator
    for image in g.approved {
        if string(code) != string(image.code) { continue }
        next,err := new(Flash)
        if err != nil { return "cannot allocate flash candidate" }
        if why := open(&next.guest,image.code,g.runtime,g.pages,g.allowance); why != "" {
            free(next)
            return why
        }
        // Dispatch may still borrow the old scratch array. Reserve growth
        // now so a successful commit cannot fail at the clock boundary.
        if next.guest.descriptor.tx_size > g.descriptor.tx_size {
            next.spans,err = make([]s.Span,next.guest.descriptor.tx_size/8)
            if err != nil {
                close(&next.guest)
                free(next)
                return "cannot allocate flash mailbox spans"
            }
        }
        next.guest.approved = g.approved
        g.pending = next
        delete(g.staging)
        delete(g.written)
        g.staging,g.written = nil,nil
        g.received,g.checksum = 0,0
        return ""
    }
    return "unapproved board firmware"
}

@(private)
publish_flash :: proc(g: ^Guest, m: ^Machine) {
    context.allocator = g.allocator
    next := g.pending
    g.pending = nil
    if m != nil && len(next.spans) > len(m.spans) {
        delete(m.spans)
        m.spans = next.spans
    } else {
        delete(next.spans)
    }
    next.guest.held,next.guest.halted,next.guest.single = g.held,g.halted,g.single
    close(g)
    g^ = next.guest
    free(next)
}
