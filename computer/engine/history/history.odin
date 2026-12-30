// A revision owns only the changed bytes and the stable selection on
// each side of the splice. Never retain pointers into either parser tree.
package history

import kv "../../sdk/odin/kv3"

Revision :: struct {
    start, at, old_size, new_size: int,
    before, after, rev, next: u32,
}

History :: struct {
    bytes: []u8,
    steps: [64]Revision,
    cursor, count: int,
    revision, serial, saved: u32,
}

revision_end :: proc(r: Revision) -> int { return r.at+r.old_size+r.new_size }

store_change :: proc(h: ^History, old, next: []u8, before, after: u32, a,b,c: int) {
    if a == b && a == c { return }

    previous := h.revision
    h.serial += 1
    h.revision = h.serial
    // Branching discards redo. An oversized edit invalidates the old
    // offsets too, even though it cannot itself be undone.
    size := (b-a)+(c-a)
    if size > len(h.bytes) { h.cursor, h.count = 0, 0; return }
    used := h.cursor == 0 ? 0 : revision_end(h.steps[h.cursor-1])
    drop, first := 0, 0
    for h.cursor-first == len(h.steps) || used-drop+size > len(h.bytes) {
        drop = revision_end(h.steps[first])
        first += 1
    }
    if first != 0 {
        used = copy(h.bytes, h.bytes[drop:used])
        h.cursor = copy(h.steps[:], h.steps[first:h.cursor])
        for &step in h.steps[:h.cursor] { step.at -= drop }
    }
    h.steps[h.cursor] = {
        start=a, at=used, old_size=b-a, new_size=c-a,
        before=before, after=after, rev=previous, next=h.revision,
    }
    used += copy(h.bytes[used:], old[a:b])
    copy(h.bytes[used:], next[a:c])
    h.cursor += 1
    h.count = h.cursor
}

// Cursor movement waits for the compiler and room loader to accept the draft.
replay_change :: proc(h: ^History, source: []u8, out: ^kv.Buffer, redo: bool) -> (selection: u32, ok: bool) {
    i := redo ? h.cursor : h.cursor-1
    if i < 0 || i >= h.count { return 0, false }
    r := h.steps[i]
    split := r.at+r.old_size
    kv.append(out, string(source[:r.start]))
    if redo {
        kv.append(out, string(h.bytes[split:revision_end(r)]))
        kv.append(out, string(source[r.start+r.old_size:]))
        return r.after, true
    }
    kv.append(out, string(h.bytes[r.at:split]))
    kv.append(out, string(source[r.start+r.new_size:]))
    return r.before, true
}
