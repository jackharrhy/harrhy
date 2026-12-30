package network

import "core:encoding/endian"

// Unsplit frames retain the FBS1 format. Each FBP1 page repeats the
// generation and tick, then carries a byte range of the encoded body.
// The transport offers a new amount of space for every datagram.
PAGE_TAG :: u32(0x31504246)
PREFIX :: 20
PAGE_HEADER :: PREFIX + 16

page_size :: proc(total, offset, space: int) -> (count: int, more: bool) {
    if offset == 0 && total <= space {return total, false}
    if space <= PAGE_HEADER {return 0, true}
    left := total-PREFIX-offset
    take := min(space-PAGE_HEADER, left)
    return PAGE_HEADER+take, take < left
}

write_page :: proc(dst, frame: []byte, offset: int) -> int {
    if offset == 0 && len(dst) == len(frame) {
        copy(dst, frame)
        return len(frame)-PREFIX
    }
    endian.unchecked_put_u32le(dst, PAGE_TAG)
    copy(dst[4:PREFIX], frame[4:PREFIX])
    endian.unchecked_put_u64le(dst[PREFIX:], u64(len(frame)-PREFIX))
    endian.unchecked_put_u64le(dst[PREFIX+8:], u64(offset))
    return offset + copy(dst[PAGE_HEADER:], frame[PREFIX+offset:])
}

Range :: struct {offset, at, size: int}

Pages :: struct {
    generation, tick: u64,
    total: int,
    ranges: [dynamic]Range,
    bytes, assembled: [dynamic]byte,
}

reset_pages :: proc(p: ^Pages) {
    p.generation, p.tick, p.total = 0, 0, 0
    clear(&p.ranges)
    clear(&p.bytes)
    clear(&p.assembled)
}

free_pages :: proc(p: ^Pages) {
    delete(p.ranges)
    delete(p.bytes)
    delete(p.assembled)
    p^ = {}
}

// Stage only bytes actually received, even when the last range arrives
// first. Never expose a partial pose or acknowledge a partial delta.
receive_page :: proc(p: ^Pages, latest: ^Snapshot, generation: u64, src: []byte) -> bool {
    if len(src) < 4 {return false}
    if endian.unchecked_get_u32le(src) != PAGE_TAG {
        if !snapshot_receive(latest, generation, src) {return false}
        if latest.tick >= p.tick {reset_pages(p)}
        return true
    }
    if len(src) <= PAGE_HEADER || generation == 0 ||
       endian.unchecked_get_u64le(src[4:]) != generation {return false}
    tick := endian.unchecked_get_u64le(src[12:])
    if tick <= latest.tick || (generation == p.generation && tick < p.tick) {return false}
    total := endian.unchecked_get_u64le(src[PREFIX:])
    offset := endian.unchecked_get_u64le(src[PREFIX+8:])
    body := src[PAGE_HEADER:]
    if total <= HEADER-PREFIX || total > u64(max(int)-PREFIX) ||
       offset >= total || u64(len(body)) > total-offset {return false}
    if p.tick != tick || p.generation != generation {
        reset_pages(p)
        p.generation, p.tick, p.total = generation, tick, int(total)
    }
    if int(total) != p.total {return false}
    r := Range{int(offset), len(p.bytes), len(body)}
    for prior in p.ranges {
        if r.offset < prior.offset+prior.size && prior.offset < r.offset+r.size {return false}
    }
    if resize(&p.bytes, r.at+r.size) != nil {return false}
    copy(p.bytes[r.at:], body)
    if _, err := append(&p.ranges, r); err != nil {
        reset_pages(p)
        return false
    }
    if len(p.bytes) != p.total {return false}
    defer reset_pages(p)
    if resize(&p.assembled, PREFIX+p.total) != nil {return false}
    dst := p.assembled[:]
    endian.unchecked_put_u32le(dst, STATE_TAG)
    copy(dst[4:PREFIX], src[4:PREFIX])
    for piece in p.ranges {
        copy(dst[PREFIX+piece.offset:], p.bytes[piece.at:piece.at+piece.size])
    }
    return snapshot_receive(latest, generation, dst)
}
