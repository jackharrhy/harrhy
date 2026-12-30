// Without a compiler mount the cart can still translate its baked cutters.
// A saved file must differ from the packaged map only at those coordinates.
package simulation

import cfg "direct:cart/config"

import kv "computer:kv3"
import fe "computer:posix"

Cut_Field :: struct {
    begin, end: u32,
    slot: int,
    upper: bool,
    p: [3]f64,
}

Cut_Table :: [2*CUT_SLOTS]Cut_Field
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

// Copy the spans before reusing the parser arena. Retain original precision
// and require exactly one min/max pair per cutter in the mounted room.
index_snapshot :: proc(data: []u8, out: ^Cut_Table) -> (n: int, ok: bool) {
    root := kv.parse(string(data), snapshot.pool[:])
    brushes := kv.get(root, "brushes")
    if brushes == nil || brushes.kind != .Array { return 0, false }
    seen: [CUT_SLOTS]u8
    for it := brushes.items; it != nil; it = it.next {
        id := item_id(it.value)
        for cut, i in cutters.items {
            if cut.room != snapshot.room || cut.id != id { continue }
            if seen[i] != 0 { return 0, false }
            for f := it.value.fields; f != nil; f = f.next {
                bit: u8
                switch kv.view(f.key) {
                case "min": bit = 1
                case "max": bit = 2
                case: continue
                }
                if seen[i] & bit != 0 || f.value.kind != .Vec3 ||
                   f.begin >= f.end || f.end > u32(len(data)) { return 0, false }
                seen[i] |= bit
                p := f.value.vec
                out[n] = {f.begin, f.end, i, bit == 2, {p.x, p.y, p.z}}
                n += 1
            }
        }
    }
    for cut, i in cutters.items {
        if cut.room == snapshot.room && seen[i] != 3 { return 0, false }
    }
    return n, n != 0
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
    out := kv.buffer(s.draft[:])
    at: u32
    for f in s.base[:s.fields] {
        v := cutters.positions[f.slot]
        if (v == Vec{}) { continue }
        kv.append(&out, string(s.original[at:f.begin]))
        kv.vector(&out, f.p.x+f64(v.x), f.p.y+f64(v.y), f.p.z+f64(v.z))
        at = f.end
    }
    kv.append(&out, string(s.original[at:s.size]))
    if out.overflow || !read_snapshot(s.draft[:out.used], &s.saving) { return false }
    for cut, i in cutters.items {
        if cut.room != s.room { continue }
        for d in s.saving[i]-cutters.positions[i] { if abs(d) > 1e-7 { return false } }
    }
    s.pending = int(out.used)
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
