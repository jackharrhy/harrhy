package graphics

// Private validator index, encoded in tx_index_row in core/validator/rules/prepare.odin.
// This is an explicitly little-endian byte stream, independent of struct ABI.
ROW_BYTES :: 96

@(private)
command :: proc(row: []byte) -> (c: Command) {
    c.op = word(row,0)
    for &n,i in c.u   { n = word(row,4+4*i) }
    for &n,i in c.f   { n = number(row,28+4*i) }
    for &n,i in c.off { n = word(row,68+4*i) }
    for &n,i in c.len { n = word(row,80+4*i) }
    #partial switch Opcode(c.op) {
    case .Copy:    c.block = word(row,92)
    case .Surface: c.live = word(row,92)
    }
    return
}

// Probing should not allocate in proportion to the number of draws.
Probe :: struct {
    frame, op, word: u32,
    length: u16,
    tag: [12]byte,
}
Trace :: struct {
    counts: [16]u32,
    recent: [12]Probe,
    next, count: u32,
}
@(private)
observe :: proc(t: ^Trace, frame: u32, c: ^Command) {
    i := min(c.op-1,u32(len(t.counts)-1))
    if t.counts[i] < max(u32) { t.counts[i] += 1 }
    p := &t.recent[t.next]
    p^ = {frame=frame,op=c.op,word=c.u[0],length=u16(min(c.len[0],u32(max(u16))))}
    copy(p.tag[:],tag(c.op))
    t.next = (t.next+1)%len(t.recent)
    t.count = min(t.count+1,u32(len(t.recent)))
}
