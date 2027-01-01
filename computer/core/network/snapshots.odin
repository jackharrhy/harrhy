// Latest-state lane, independent of the ordered input/document journal.
// A delta references the last sent state only if the receiver confirmed it.
// A lost state or receipt therefore costs a full update, never a chain of
// undecodable deltas. Storage is proportional to the current state.
package network

import "core:encoding/endian"

Snapshot :: struct {
    tick: u64,
    bytes: [dynamic]byte,
}
Feedback :: [20]byte
STATE_TAG :: u32(0x31534246) // FBS1
// A private observer can acquire its room generation without a game feed.
MEDIA_ONLY :: u32(1) // STATE_TAG read argument, echoed in the response subject
ACK_TAG :: u32(0x31414246) // FBA1
HEADER :: 28

snapshot_write :: proc(dst: []byte, generation, tick: u64, current: []byte, base: Snapshot, ack: u64) -> []byte {
    if generation == 0 || tick == 0 || len(current) == 0 || len(current)%4 != 0 || len(dst) < HEADER {return nil}
    endian.unchecked_put_u32le(dst, STATE_TAG)
    endian.unchecked_put_u64le(dst[4:],generation)
    endian.unchecked_put_u64le(dst[12:],tick)
    if ack == base.tick && ack > 0 && ack < tick && len(base.bytes) == len(current) {
        // One bit per 32-bit word. Avoid re-quantising physics floats.
        n := (len(current)/4+7)/8
        end := HEADER+n
        if end <= len(dst) {
            mask := dst[HEADER:end]
            for &b in mask {b = 0}
            for i := 0; i < len(current)/4; i += 1 {
                at := 4*i
                if endian.unchecked_get_u32le(current[at:]) == endian.unchecked_get_u32le(base.bytes[at:]) {continue}
                if len(dst)-end < 4 {end = HEADER+len(current); break}
                mask[i/8] |= 1<<uint(i%8)
                copy(dst[end:end+4],current[at:at+4])
                end += 4
            }
            if end-HEADER < len(current) {
                endian.unchecked_put_u64le(dst[20:],ack)
                return dst[:end]
            }
        }
    }
    if len(dst)-HEADER < len(current) {return nil}
    endian.unchecked_put_u64le(dst[20:],0)
    copy(dst[HEADER:],current)
    return dst[:HEADER+len(current)]
}

snapshot_set :: proc(s: ^Snapshot, tick: u64, data: []byte) -> bool {
    if err := resize(&s.bytes,len(data)); err != nil {return false}
    copy(s.bytes[:],data)
    s.tick = tick
    return true
}

snapshot_receive :: proc(s: ^Snapshot, generation: u64, src: []byte) -> bool {
    if generation == 0 || len(src) <= HEADER || endian.unchecked_get_u32le(src) != STATE_TAG ||
       endian.unchecked_get_u64le(src[4:]) != generation {return false}
    tick := endian.unchecked_get_u64le(src[12:])
    base := endian.unchecked_get_u64le(src[20:])
    if tick <= s.tick {return false}
    body := src[HEADER:]
    if base == 0 {return len(body)%4 == 0 && snapshot_set(s,tick,body)}
    words := len(s.bytes)/4
    n := (words+7)/8
    if s.tick != base || len(body) < n || words == 0 {return false}
    mask := body[:n]
    if words%8 != 0 && mask[n-1]>>uint(words%8) != 0 {return false}
    // Check the complete mask before mutating the last good baseline.
    changed := 0
    for i in 0..<words {changed += int(mask[i/8]>>uint(i%8)&1)}
    if changed*4 != len(body)-n {return false}
    at := n
    for i in 0..<words {
        if mask[i/8] & (1<<uint(i%8)) == 0 {continue}
        copy(s.bytes[4*i:4*i+4],body[at:at+4])
        at += 4
    }
    s.tick = tick
    return true
}

snapshot_ack :: proc(generation, tick: u64) -> (buf: Feedback) {
    endian.unchecked_put_u32le(buf[:],ACK_TAG)
    endian.unchecked_put_u64le(buf[4:],generation)
    endian.unchecked_put_u64le(buf[12:],tick)
    return
}

snapshot_confirm :: proc(src: []byte, generation, sent: u64) -> bool {
    return sent != 0 && generation != 0 && len(src) == len(Feedback) &&
           endian.unchecked_get_u32le(src) == ACK_TAG &&
           endian.unchecked_get_u64le(src[4:]) == generation &&
           endian.unchecked_get_u64le(src[12:]) == sent
}
