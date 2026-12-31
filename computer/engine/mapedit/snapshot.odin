package mapedit

import kv "computer:kv3"

Cut_Field :: struct {
    begin, end: u32,
    slot: int,
    upper: bool,
    p: [3]f64,
}

// Copy the spans before reusing the parser arena. Retain original precision
// and require exactly one min/max pair per cutter in the mounted room.
index_snapshot :: proc(data,pool: []u8, room:u32, cuts: []$T, seen:[]u8, out: []Cut_Field) -> (n: int, ok: bool) {
    root := kv.parse(string(data), pool)
    brushes := kv.get(root, "brushes")
    if brushes == nil || brushes.kind != .Array { return 0, false }
    if len(seen)<len(cuts) || len(out)<2*len(cuts) { return 0,false }
    for &v in seen { v=0 }
    for it := brushes.items; it != nil; it = it.next {
        id := item_id(it.value)
        for cut, i in cuts {
            if cut.room != room || cut.id != id { continue }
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
    for cut, i in cuts {
        if cut.room == room && seen[i] != 3 { return 0, false }
    }
    return n, n != 0
}

encode_snapshot :: proc(original,draft:[]byte,fields:[]Cut_Field,positions:[]Vec) -> u32 {
    out := kv.buffer(draft)
    at: u32
    for f in fields {
        v := positions[f.slot]
        if (v == Vec{}) { continue }
        kv.append(&out, string(original[at:f.begin]))
        kv.vector(&out, f.p.x+f64(v.x), f.p.y+f64(v.y), f.p.z+f64(v.z))
        at = f.end
    }
    kv.append(&out, string(original[at:]))
    return 0 if out.overflow else out.used
}
