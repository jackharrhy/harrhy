package stitch

import "core:slice"
import "core:testing"

@(test)
roundtrip :: proc(t: ^testing.T) {
    e: Encoder
    defer destroy(&e)
    expanded, next, base: [dynamic]byte
    defer delete(expanded)
    defer delete(next)
    defer delete(base)
    commands: [4096]byte
    for value, i in ([]string{"abcdef", "abcdef", "abef", "ab123ef", "zz", "xyz"}) {
        state := transmute([]byte)value
        tx := commands[:]
        if i == 0 || i == 1 { tx = nil }
        if i == 4 { tx = commands[:50] }
        data := encode(&e, u32(i), tx, state)
        header: [size_of(Reply)]byte
        copy(header[:], data[:size_of(Reply)])
        h := transmute(Reply)header
        testing.expect(t, valid(h, u32(i), len(commands), len(base), i == 0))
        testing.expect(t, (h.bytes < h.raw) == (len(tx) > 256))
        if i == 1 || i == 2 { testing.expect(t, h.state == 0) }
        if i == 3 { testing.expect(t, h.prefix == 2 && h.suffix == 2 && h.state == 3) }
        payload := data[size_of(Reply):]
        decoded, ok := decode(h, payload, base[:], &expanded, &next)
        testing.expect(t, ok && slice.equal(decoded, tx) && slice.equal(next[:], state))
        base, next = next, base
        if h.bytes < h.raw {
            payload[0] = 0
            _, accepted := decode(h, payload, base[:], &expanded, &next)
            testing.expect(t, !accepted)
        }
    }
}

@(test)
bounds :: proc(t: ^testing.T) {
    for h in ([]Reply{
        {tick=1,state=4}, {state=0}, {state=1,prefix=4,suffix=1},
        {state=1,bytes=0,raw=4}, {state=1,bytes=5,raw=4},
        {state=1,bytes=1,raw=9}, {state=6,suffix=4}, {state=max(u32le),prefix=2},
    }) {
        testing.expect(t, !valid(h, 0, 8, 4, false))
    }
    testing.expect(t, !valid({prefix=4}, 0, 8, 4, true))
    for host in ([]string{"127.0.0.1","10.0.0.1","172.31.1.2","192.168.2.38","100.96.2.3"}) {
        testing.expect(t, private_host(host))
    }
    for host in ([]string{"","0.0.0.0","10.0.0.1:80","10.0.0.1/","10.2.0.01","10.2.0.256","example.org","8.8.8.8","172.32.0.1","100.128.0.1"}) {
        testing.expect(t, !private_host(host))
    }
}

@(test)
probe_again_after_incompressible_commands :: proc(t: ^testing.T) {
    e: Encoder
    defer destroy(&e)
    data: [4096]byte
    seed: u32 = 71
    for &x in data {
        seed = seed*1664525 + 1013904223
        x = byte(seed>>24)
    }
    state := [1]byte{1}
    packet := encode(&e, 0, data[:], state[:])
    testing.expect(t, len(packet) == size_of(Reply)+len(data)+1)
    testing.expect(t, e.skip > 0)
    data = {}
    for e.skip > 0 {
        before := e.skip
        raw := encode(&e, 1, data[:], state[:])
        testing.expect(t, len(raw) == size_of(Reply)+len(data))
        if e.skip >= before { testing.expect(t, false); return }
    }
    packed := encode(&e, 2, data[:], state[:])
    testing.expect(t, len(packed) < len(data))
}
