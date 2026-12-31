package wear

// Preserve ordering for equal-distance ties. A packed offset belongs to
// one output grid and has no bearing on the next bake.
same_sources :: proc(key: Key, before, after: []Seam) -> bool {
    i := 0
    for &s in after {
        if s.key != key { continue }
        for i < len(before) && before[i].key != key { i += 1 }
        if i == len(before) { return false }
        old := &before[i]
        if s.kind != old.kind || s.a != old.a || s.delta != old.delta || s.inverse != old.inverse { return false }
        i += 1
    }
    for &s in before[i:] { if s.key == key { return false } }
    return true
}
