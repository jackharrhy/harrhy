package stitch_session

// One offer per guest entry. Only a structurally valid call consumes bootstrap.
Offer :: struct {
    remaining: uint,
    calls: u32,
    bootstrap, active: bool,
}

Guest_IO :: struct {
    size, grant, input, inputs, ring, commands, max_reply: uint,
    token, op, src, request, dst, capacity: u32,
}

admit_io :: proc(o: ^Offer, io: Guest_IO) -> i32 {
    invalid :: -1
    if !o.active || io.token != 0 { return invalid }
    if io.size > io.grant { return -2 }
    n, m := uint(io.request), uint(io.capacity)
    limit: uint = 1024
    if io.op == 0x4155 { limit = io.max_reply/1280*16 + io.max_reply/2 }
    if n == 0 || n > limit || m == 0 || m > io.max_reply { return invalid }
    intersects :: proc(a,n,b,m:uint) -> bool {
        if n == 0 || m == 0 { return false }
        return b-a < n if a <= b else a-b < m
    }
    a,b := uint(io.src),uint(io.dst)
    if a > io.size || n > io.size-a || b > io.size || m > io.size-b ||
       intersects(a,n,b,m) || intersects(a,n,io.input,io.inputs) ||
       intersects(b,m,io.input,io.inputs) || intersects(a,n,io.ring,io.commands) ||
       intersects(b,m,io.ring,io.commands) { return invalid }
    free_caps := o.bootstrap && io.op == 5 && n == 4 && m <= 144
    o.bootstrap = false
    if free_caps { return 0 }
    if o.calls == 0 || n > o.remaining || m > o.remaining-n { return -5 }
    o.calls -= 1
    o.remaining -= n+m
    return 0
}
