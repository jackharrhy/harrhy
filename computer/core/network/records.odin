package network

// Ordered streams have no message boundaries. One decoder belongs to each
// stream. A returned packet is borrowed until the next call.
Records :: struct {
    packet: Packet,
    used: int,
}

consume :: proc(r: ^Records, input: ^[]byte) -> ([]byte, bool) {
    n := copy(r.packet[r.used:], input^)
    input^ = input^[n:]
    r.used += n
    if r.used < len(r.packet) {return nil, false}
    r.used = 0
    return r.packet[:], true
}
