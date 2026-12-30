// Document changes splice the committed text. A transient drag can display
// a newer revision without changing that original text or the undo stack.
package simulation

import cfg "direct:cart/config"

import fe "computer:posix"
import "engine:archive"

difference :: proc(old, next: []u8) -> (first, stop, end: int) {
    stop, end = len(old), len(next)
    for first+64 <= min(stop,end) &&
        same_packet(raw_data(old[first:]), raw_data(next[first:]), 64) { first += 64 }
    for first < min(stop,end) && old[first] == next[first] { first += 1 }
    for first+64 <= min(stop,end) &&
        same_packet(raw_data(old[stop-64:]), raw_data(next[end-64:]), 64) {
        stop -= 64
        end -= 64
    }
    for first < min(stop,end) && old[stop-1] == next[end-1] { stop -= 1; end -= 1 }
    return
}

// The baked room staging buffer is unused while a document is mounted.
edit_request :: proc(next: []u8) -> []u8 {
    if doc.cursor == 0 {
        a, b, c := doc.first,doc.stop,doc.end
        doc.request = archive.request(packaged[:], preview.origin, preview.shown, a, b, next[a:c])
        if doc.request == 0 { return nil }
    }
    return packaged[:doc.request]
}

Delta_Reader :: struct {
    host: fe.Host,
    length, at: u32,
    buffer: []u8,
}

edit_chunk: u32
Delta_Status :: enum { Reading, Ready, Failed }

// A large insertion can relocate most of a room. Keep ticking the old
// world until the reply is complete. Small edits still commit immediately.
stage_delta :: proc(h: fe.Host) -> Delta_Status {
    p := preview
    if !doc.receiving {
        n,err := fe.file_size(h,"mnt/preview")
        if err != .None || n < 16 || edit_chunk == 0 { return .Failed }
        p.delta_size,p.received = n,0
        if n <= edit_chunk { return .Ready }
        if !room_reserve(&p.delta,n,p.limit) { return .Failed }
    }
    end := p.received+min(edit_chunk,p.delta_size-p.received)
    data,err := fe.read_at(h,"mnt/preview",p.received,p.delta[p.received:end])
    if err != .None || len(data) == 0 { return .Failed }
    p.received += u32(len(data))
    return .Reading if p.received < p.delta_size else .Ready
}

read_delta :: proc(r: ^Delta_Reader, dst: []u8) -> bool {
    rest := dst
    for len(rest) != 0 {
        if len(r.buffer) == 0 {
            if r.at >= r.length { return false }
            size := min(r.length-r.at,cfg.UPLOAD_BYTES)
            b, err := fe.read_at(r.host,"mnt/preview",r.at,upload[:size])
            if err != .None || len(b) == 0 { return false }
            r.buffer = b
            r.at += u32(len(b))
        }
        n := copy(rest,r.buffer)
        rest, r.buffer = rest[n:], r.buffer[n:]
    }
    return true
}

// The spare mirrors the displayed packet between edits. A sorted journal
// records exactly which bytes need repair after swapping the two banks.
// Running out of journal space costs a larger copy, never a lost change.
JOURNAL_SPANS :: 256
Span :: struct { start, end: u32 }
Changes :: struct {
    spans: [JOURNAL_SPANS]Span,
    count: int,
    src, dst: [^]u8,
}

mark_bytes :: proc(c: ^Changes, first, end: u32) {
    if c.count > 0 && (c.count == len(c.spans) || c.spans[c.count-1].end == first) {
        c.spans[c.count-1].end = end
        return
    }
    c.spans[c.count] = {first,end}
    c.count += 1
}

// Only identical offsets in these two banks can inherit validation.
// Relocated bytes and intervals crossing a literal take the usual checks.
borrowed :: proc(c: ^Changes, dst, src: [^]u8, n: u32) -> bool {
    if c == nil || c.src == nil { return false }
    at := uintptr(dst)-uintptr(c.dst)
    if at != uintptr(src)-uintptr(c.src) { return false }
    lo, hi := 0, c.count
    for lo < hi {
        mid := (lo+hi)/2
        if uintptr(c.spans[mid].end) <= at { lo = mid+1 } else { hi = mid }
    }
    return lo == c.count || at+uintptr(n) <= uintptr(c.spans[lo].start)
}

// Round affected bytes outward to whole records. Moved tables have no
// same-offset proof, so compare every record against the displayed bank.
Changed_Records :: struct {
    changes: ^Changes,
    first, end, stride: u32,
    index: int,
}

changed_records :: proc(dst, src: [^]u8, count, stride: u32, changes: ^Changes) -> Changed_Records {
    n := count*stride
    if changes == nil || changes.src == nil || src == nil ||
       uintptr(dst)-uintptr(changes.dst) != uintptr(src)-uintptr(changes.src) {
        return {end=n, stride=stride}
    }
    at := u32(uintptr(dst)-uintptr(changes.dst))
    return {changes=changes,first=at,end=at+n,stride=stride}
}

next_records :: proc(s: ^Changed_Records) -> (lo, hi: u32, ok: bool) {
    if s.changes == nil {
        if s.index != 0 { return }
        s.index = 1
        return 0,s.end/s.stride,true
    }
    for s.index < s.changes.count {
        r := s.changes.spans[s.index]
        s.index += 1
        if r.start >= s.end { break }
        if r.end <= s.first { continue }
        lo = (max(r.start,s.first)-s.first)/s.stride
        hi = (min(r.end,s.end)-s.first+s.stride-1)/s.stride
        return lo,hi,true
    }
    return
}

sync_preview :: proc(c: ^Changes) {
    p := preview
    if p.used > len(p.free) { p.synced = false; return }
    if c.src == nil || live_lamp >= 0 {
        // A relay can also modify tint bytes after the input was decoded.
        copy(p.free,p.accepted[:p.used])
    } else {
        for s in c.spans[:c.count] {
            copy(p.free[s.start:s.end],p.accepted[s.start:s.end])
        }
    }
    p.synced = true
}

// Checked copies only read the immutable displayed bank. Geometry, lighting
// and contact data all pass through decode_room before one publication.
apply_delta :: proc(h: fe.Host, bank: ^Room_Bank) -> int {
    n := preview.delta_size
    r := Delta_Reader{host=h,length=n,at=preview.received,buffer=preview.delta[:preview.received]}
    header: [16]u8
    if !read_delta(&r,header[:]) || string(header[:4]) != "FBD1" { return 0 }
    p := raw_data(header[:])
    generation, size := word_at(p,8), word_at(p,12)
    if word_at(p,4) != preview.shown || generation <= preview.shown ||
       !preview_space(bank,size) { return 0 }
    old := preview.accepted[:preview.used]
    dst := bank.data[:size]
    c := &bank.changes
    c.src, c.dst = raw_data(old), raw_data(dst)
    // A failed transfer or decode leaves only the spare invalid.
    if !preview.synced { copy(bank.data, old) }
    preview.synced = false
    for len(dst) > 0 {
        if !read_delta(&r,header[:8]) { return 0 }
        offset, count := word_at(p), word_at(p,4)
        if count == 0 || count > u32(len(dst)) { return 0 }
        at := size-u32(len(dst))
        if offset != at { mark_bytes(c,at,at+count) }
        if offset == archive.LITERAL {
            if !read_delta(&r,dst[:count]) { return 0 }
        } else {
            if offset > u32(len(old)) || count > u32(len(old))-offset { return 0 }
            if offset != at { copy(dst[:count],old[offset:offset+count]) }
        }
        dst = dst[count:]
    }
    if len(r.buffer) != 0 || r.at != n { return 0 }
    bank.generation = generation
    return int(size)
}
