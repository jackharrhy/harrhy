package mapedit

import kv "computer:kv3"

Transform :: enum { Move, Resize, Copy }

// Splice a generator and its attached objects in source order. Keep the
// parsed doubles so moving a trigger does not round its sill through f32.
translate_generator :: proc(doc: ^Source, parent: ^kv.Item, delta: Vec, duplicate: bool) -> Candidate {
    id := item_id(parent.value)
    if id == 0 { return {} }
    out := kv.buffer(doc.draft)
    at: u32
    target, last := id, doc.highest
    if duplicate {
        if last == max(u32) { return {} }
        last += 1
        target = last
        kv.append(&out, string(doc.source[:doc.size][:doc.tail]))
    }
    for it := doc.list.items; it != nil; it = it.next {
        if it != parent && kv.unsigned(kv.get(it.value, "move_with")) != id { continue }
        // Reserve the parent first even when a linked item precedes it.
        fresh := target
        if duplicate {
            if it != parent {
                if last == max(u32) { return {} }
                last += 1
                fresh = last
            }
            at = it.begin
            kv.append(&out, "\n\t\t")
        }
        mask := 0
        for f := it.value.fields; f != nil; f = f.next {
            if duplicate {
                key := kv.view(f.key)
                if key == "id" || key == "move_with" && it != parent {
                    kv.append(&out, string(doc.source[:doc.size][at:f.begin]))
                    kv.integer(&out, key == "id" ? fresh : target)
                    at = f.end
                    continue
                }
            }
            if kv.view(f.key) == "actuator" {
                for field := f.value.fields; field != nil; field = field.next {
                    if kv.view(field.key) != "terminal_pos" { continue }
                    if field.begin < at || field.end > doc.size || field.value.kind != .Vec3 { return {} }
                    kv.append(&out, string(doc.source[at:field.begin]))
                    xyz := field.value.vec
                    kv.vector(&out, xyz.x+f64(delta.x), xyz.y+f64(delta.y), xyz.z+f64(delta.z))
                    at = field.end
                }
                continue
            }
            bit: int
            switch kv.view(f.key) {
            case "pos": bit = 1
            case "min": bit = 2
            case "max": bit = 4
            case: continue
            }
            if f.begin < at || f.end > doc.size || mask & bit != 0 || f.value.kind != .Vec3 { return {} }
            mask |= bit
            kv.append(&out, string(doc.source[at:f.begin]))
            xyz := f.value.vec
            kv.vector(&out, xyz.x+f64(delta.x), xyz.y+f64(delta.y), xyz.z+f64(delta.z))
            at = f.end
        }
        if mask != 1 && mask != 6 && !(mask==0 && kv.get(it.value,"socket")!=nil) { return {} }
        if duplicate { kv.append(&out, string(doc.source[:doc.size][at:it.end])) }
    }
    if duplicate { at = doc.tail }
    kv.append(&out, string(doc.source[:doc.size][at:]))
    return candidate(&out,target)
}

transform_item :: proc(doc: ^Source, id: u32, delta: Vec, mode: Transform) -> Candidate {
    brush:=find(doc.index,id)
    if brush==nil || !brush.box { return {} }
    it,a,b:=brush.item,brush.lo,brush.hi
    obj := it.value
    pos := kv.get(obj, "pos")
    has_min := kv.field(obj, "min") != nil
    duplicate, resize := mode == .Copy, mode == .Resize
    if !resize && kind_of(obj) == "gen" && pos != nil && pos.kind == .Vec3 &&
       !has_min && kv.field(obj, "max") == nil { return translate_generator(doc,it, delta, duplicate) }

    key := kv.field(obj, "verts") != nil ? "verts" : "pts"
    if points := kv.get(obj, key); points != nil {
        d := b-a
        for x, i in d { if resize && x+delta[i] <= 0 { return {} } }
        out := kv.buffer(doc.work)
        kv.append(&out, "[")
        for pt := points.items; pt != nil; pt = pt.next {
            p := kv.point(pt.value, a)
            p += resize ? (p-a)*delta/d : delta
            put_point(&out, p)
            if pt.next != nil { kv.append(&out, ", ") }
        }
        kv.append(&out, "]")
        if out.overflow { return {} }
        return update_object(doc,it, []Change{{key, kv.written(&out)}}, duplicate)
    }

    bytes: [3][128]u8
    lo, hi, base := kv.buffer(bytes[0][:]), kv.buffer(bytes[1][:]), kv.buffer(bytes[2][:])
    if pos != nil && !has_min {
        if resize { return {} }
        put_point(&lo, kv.point(pos, a)+delta)
        if lo.overflow { return {} }
        return update_object(doc,it, []Change{{"pos", kv.written(&lo)}}, duplicate)
    }
    if !resize { a += delta }
    b += delta
    if b.x <= a.x || b.y <= a.y || b.z <= a.z { return {} }
    put_point(&lo, a)
    put_point(&hi, b)
    if lo.overflow || hi.overflow { return {} }
    fields := [3]Change{{"min", kv.written(&lo)}, {"max", kv.written(&hi)}, {}}
    if kind_of(obj) == "terrain" && !resize && delta.y != 0 {
        y := kv.number(kv.get(obj, "base_y"), f64(a.y-delta.y))
        kv.coordinate(&base, y+f64(delta.y))
        fields[2] = {"base_y", kv.written(&base)}
        if base.overflow { return {} }
        return update_object(doc,it, fields[:], duplicate)
    }
    return update_object(doc,it, fields[:2], duplicate)
}
