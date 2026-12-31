// GNU Unifont 16.0.04, SIL Open Font License 1.1. See OFL.txt and pack.mjs.
package bitmap
import le "core:encoding/endian"
import fe "computer:posix"

PATH :: "/lib/bitmap/unifont"

// Cache the hot parts of the sorted index. A page miss costs a positional
// read, never a copy of the entire font into guest memory.
@(private)
index: [32]struct {
    tag: int,
    bytes: [4096]byte,
}
@(private)
rows: [32]byte

@(private)
word :: proc(h: fe.Host, offset: int) -> (int, bool) {
    size :: len(index[0].bytes)
    page := offset / size
    slot := &index[page % len(index)]
    if slot.tag != page+1 {
        slot.tag = 0
        data, err := fe.read_at(h, PATH, u32(page*size), slot.bytes[:])
        if err != .None || len(data) != size { return 0, false }
        slot.tag = page+1
    }
    v, _ := le.get_u32(slot.bytes[offset%size:], .Little)
    return int(v), true
}

// Rows are borrowed until the next glyph request.
glyph :: proc(h: fe.Host, c: rune) -> []byte {
    count, ok := word(h, 0)
    if !ok || count <= 0 || count > 0x110000 { return nil }
    lo, hi := 0, count
    for lo < hi {
        mid := (lo+hi)/2
        code, valid := word(h, 4+mid*8)
        if !valid { return nil }
        if code < int(c) { lo = mid+1 } else { hi = mid }
    }
    code, found := word(h, 4+lo*8)
    if !found { return nil }
    if lo == count || code != int(c) {
        if c == '�' { return nil }
        return glyph(h, '�')
    }
    start, a := word(h, 8+lo*8)
    stop, b := word(h, 16+lo*8)
    n := stop-start
    if !a || !b || start < 0 || stop > count*32 || (n != 16 && n != 32) { return nil }
    data, err := fe.read_at(h, PATH, u32(4+(count+1)*8+start), rows[:n])
    if err != .None || len(data) != n { return nil }
    return data
}
