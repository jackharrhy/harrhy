package stitch

import "core:compress/deflate"
import "core:net"

// Grants name one explicit private interface, never a URL, DNS name or wildcard.
private_host :: proc(host: string) -> bool {
    ip, ok := net.parse_ip4_address(host)
    if !ok || net.address_to_string(ip) != host { return false }
    return host == "127.0.0.1" || ip[0] == 10 ||
        ip[0] == 172 && ip[1] >= 16 && ip[1] <= 31 ||
        ip[0] == 192 && ip[1] == 168 ||
        ip[0] == 100 && ip[1] >= 64 && ip[1] <= 127
}

// /stitch/2. A shorter command block is zlib. Replace the middle of
// the preceding checkpoint. The first reply always echoes the full state.
// The next request implicitly acknowledges the previous tick on this stream.
Reply :: struct {tick, bytes, state, raw, prefix, suffix: u32le}

Encoder :: struct {
    mode: enum {Auto, Delta, Raw},
    skip: int,
    previous, compressed, frame: [dynamic]byte,
}

destroy :: proc(e: ^Encoder) {
    delete(e.previous)
    delete(e.compressed)
    delete(e.frame)
}

encode :: proc(e: ^Encoder, tick: u32, tx, state: []byte) -> []byte {
    body := tx
    if e.mode == .Auto && len(tx) >= 256 {
        if e.skip > 0 {
            e.skip -= 1
        } else {
            clear(&e.compressed)
            if deflate.compress_zlib(&e.compressed, tx, .Level_1) == nil &&
               len(e.compressed) <= len(tx) - len(tx)/8 {
                body = e.compressed[:]
            } else {
                // Periodically probe again if this cart has already packed its commands.
                e.skip = 7
            }
        }
    }
    left, right := 0, 0
    if e.mode != .Raw {
        prev := e.previous[:]
        n := min(len(prev), len(state))
        for left < n && prev[left] == state[left] { left += 1 }
        for right < n-left && prev[len(prev)-1-right] == state[len(state)-1-right] { right += 1 }
        clear(&e.previous)
        append(&e.previous, ..state)
    }
    patch := state[left:len(state)-right]
    header := transmute([size_of(Reply)]byte)Reply{u32le(tick), u32le(len(body)), u32le(len(patch)), u32le(len(tx)), u32le(left), u32le(right)}
    clear(&e.frame)
    append(&e.frame, ..header[:])
    append(&e.frame, ..body)
    append(&e.frame, ..patch)
    return e.frame[:]
}

valid :: proc(h: Reply, tick, capacity: u32, previous: int, initial: bool) -> bool {
    kept := u64(h.prefix) + u64(h.suffix)
    size := kept + u64(h.state)
    return u32(h.tick) == tick && h.bytes <= h.raw && (h.bytes == 0) == (h.raw == 0) &&
        u32(h.raw) <= capacity && kept <= u64(previous) && size > 0 && size <= u64(capacity) &&
        (!initial || kept == 0 && h.raw == 0)
}

// Only swap the caller's committed state after command and checkpoint validation.
decode :: proc(h: Reply, payload, previous: []byte, expanded, next: ^[dynamic]byte) -> ([]byte, bool) {
    if len(payload) != int(h.bytes)+int(h.state) || int(h.prefix)+int(h.suffix) > len(previous) { return nil, false }
    tx := payload[:int(h.bytes)]
    if h.raw != h.bytes {
        clear(expanded)
        size := int(h.raw)
        if deflate.decompress_zlib(expanded, tx, size, {max_output_size=size}) != nil || len(expanded^) != size { return nil, false }
        tx = expanded[:]
    }
    clear(next)
    append(next, ..previous[:int(h.prefix)])
    append(next, ..payload[int(h.bytes):])
    append(next, ..previous[len(previous)-int(h.suffix):])
    return tx, true
}
