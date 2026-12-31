// Without a compiler mount the cart can still translate its baked cutters.
// A saved file must differ from the packaged map only at those coordinates.
package simulation

import cfg "direct:cart/config"

import "engine:mapedit"
import fe "computer:posix"

Cut_Table :: [2*CUT_SLOTS]mapedit.Cut_Field
Cut_Snapshot :: struct {
    room: u32,
    mounted: bool,
    original, draft: [cfg.CUT_SOURCE_BYTES]u8,
    pool: [cfg.CUT_TREE_BYTES+16]u8,
    base, check: Cut_Table,
    size, fields, pending: int,
    saved, saving: Cut_Positions,
}
snapshot: Cut_Snapshot

index_snapshot :: proc(data: []u8, out: ^Cut_Table) -> (n: int, ok: bool) {
    seen:[CUT_SLOTS]u8
    return mapedit.index_snapshot(data,snapshot.pool[:],snapshot.room,cutters.items[:],seen[:],out[:])
}

read_snapshot :: proc(data: []u8, result: ^Cut_Positions) -> bool {
    s := &snapshot
    n, ok := index_snapshot(data, &s.check)
    if !ok || n != s.fields { return false }
    delta: [CUT_SLOTS][3]f64
    seen: [CUT_SLOTS]bool
    a, b: u32
    for base, i in s.base[:n] {
        value := s.check[i]
        k := base.slot
        if k != value.slot || base.upper != value.upper || base.begin < a || value.begin < b ||
           string(s.original[a:base.begin]) != string(data[b:value.begin]) { return false }
        d := value.p-base.p
        for x, j in d {
            if !(x >= -1e9 && x <= 1e9) || (seen[k] && abs(x-delta[k][j]) > 1e-7) { return false }
            result[k][j] = f32(x)
        }
        delta[k], seen[k] = d, true
        a, b = base.end, value.end
    }
    return string(s.original[a:s.size]) == string(data[b:])
}

cut_mount :: proc(h: fe.Host, room: u32) -> bool {
    if !has_cuts(room) { return true }
    path: [48]u8
    if !room_path(&path,room,".fmap") { return false }
    s := &snapshot
    s.room = room
    base, err := fe.read_file(h, cast(cstring)&path[0], s.original[:])
    if err != .None { return false }
    n, ok := index_snapshot(base, &s.base)
    if !ok { return false }
    s.size, s.fields = len(base), n
    got := read_chunks(h, "mnt/document", s.draft[:])
    if got == i32(fe.Error.Not_Found) { return true }
    if got < 0 || (got > 0 && !read_snapshot(s.draft[:got], &cutters.positions)) { return false }
    s.saved, s.mounted = cutters.positions, true
    return true
}

encode_snapshot :: proc() -> bool {
    s := &snapshot
    used:=mapedit.encode_snapshot(s.original[:s.size],s.draft[:],s.base[:s.fields],cutters.positions[:])
    if used==0 || !read_snapshot(s.draft[:used], &s.saving) { return false }
    for cut, i in cutters.items {
        if cut.room != s.room { continue }
        for d in s.saving[i]-cutters.positions[i] { if abs(d) > 1e-7 { return false } }
    }
    s.pending = int(used)
    return true
}

save_snapshot :: proc() {
    if snapshot.pending != 0 { cut_notice("Save already pending."); return }
    if !snapshot.mounted || cutters.room != snapshot.room {
        for cut, i in cutters.items {
            if cut.room == cutters.room { snapshot.saved[i] = cutters.positions[i] }
        }
        cut_notice("Session snapshot only. No file mounted.")
        return
    }
    if !encode_snapshot() { cut_notice("Cannot represent this edit. Original file kept.") }
}

// An input tick can stage a save and then keep editing. Acknowledge only
// the positions represented by the encoded bytes.
world_flush :: proc(h: fe.Host) {
    s := &snapshot
    if cfg.CUT_COUNT == 0 || s.pending == 0 { return }
    data := s.draft[:s.pending]
    s.pending = 0
    at := 0
    chunks := (len(data)+fe.DOCUMENT_PAYLOAD-1)/fe.DOCUMENT_PAYLOAD
    if fe.write_document(h, .Replace, data, &at, chunks) != .None {
        cut_notice("Save refused. Check for external changes.")
        return
    }
    for cut, i in cutters.items {
        if cut.room == s.room { s.saved[i] = s.saving[i] }
    }
    cut_notice("Saved .fmap")
}
