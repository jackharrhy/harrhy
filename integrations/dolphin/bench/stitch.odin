package main

import "core:os"
import "core:slice"
import "network:stitch"

// The first packet is Dolphin's initial state. No additional checkpoints are assumed.
main :: proc() {
    e: stitch.Encoder
    defer stitch.destroy(&e)
    data, base, next, expanded: [dynamic]byte
    defer delete(data)
    defer delete(base)
    defer delete(next)
    defer delete(expanded)
    for tick := u32(0); ; tick += 1 {
        b: [4]byte
        _, err := os.read_full(os.stdin, b[:])
        assert(err == nil)
        n := int(transmute(u32le)b)
        if n == 0 { break }
        resize(&data, n)
        _, err = os.read_full(os.stdin, data[:])
        assert(err == nil)
        tx, state := data[:], base[:]
        if tick == 0 { tx, state = nil, data[:] }
        packet := stitch.encode(&e, tick, tx, state)
        h := (cast(^stitch.Reply)raw_data(packet))^
        assert(stitch.valid(h, tick, u32(max(n, len(base))), len(base), tick == 0))
        decoded, ok := stitch.decode(h, packet[size_of(h):], base[:], &expanded, &next)
        assert(ok && slice.equal(decoded, tx) && slice.equal(next[:], state))
        base, next = next, base
        b = transmute([4]byte)u32le(len(packet))
        _, err = os.write(os.stdout, b[:])
        assert(err == nil)
    }
}
