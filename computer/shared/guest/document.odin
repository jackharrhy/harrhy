package guest

import le "core:encoding/endian"
import r "../resource"

MAX_DOCUMENT :: 4 * 1024 * 1024

// One synchronous save per port. All fragments must arrive through the
// original open, contiguously and within the same callback's I/O budget.
Replacement :: struct {
    handle: r.Handle,
    expected: u64,
    data: [dynamic]byte,
}

// A transport budget failure can stop a save before its final dispatch.
finish :: proc(p: ^Port) {
    if p.pending.handle.generation == 0 {return}
    delete(p.pending.data)
    p.pending = {}
}

@(private)
write_part :: proc(p:^Port, ns:^r.Namespace, h:r.Handle, f:r.File, expected:u64, body:[]byte) -> r.Status {
    if len(body) <= 8 {return .Invalid}
    at, _ := le.get_u32(body, .Little)
    total, _ := le.get_u32(body[4:], .Little)
    if total > MAX_DOCUMENT {return .Exhausted}
    if total <= 1004 || at >= total || len(body)-8 != min(996, int(total-at)) {return .Invalid}
    pending := &p.pending
    if at == 0 {
        finish(p)
        if status := r.stage_write(ns, f, expected); status != .Ok {return status}
        data, err := non_zero_make([dynamic]byte, 0, int(total))
        if err != nil {return .Exhausted}
        pending^ = {h, expected, data}
    } else if pending.handle != h || pending.expected != expected ||
              len(pending.data) != int(at) || cap(pending.data) != int(total) {
        return .Invalid
    }
    if _, err := append(&pending.data, ..body[8:]); err != nil {return .Exhausted}
    if len(pending.data) < int(total) {
        if at == 0 {return .Ok}
        return r.stage_write(ns, f, expected)
    }
    status := r.stage_write(ns, f, expected, &pending.data)
    finish(p)
    return status
}
