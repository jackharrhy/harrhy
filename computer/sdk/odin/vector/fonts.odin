package vector

import fe "computer:posix"
import "computer:draw"

Face :: enum { UI, Bold, Mono, Mono_Bold }
Glyph :: struct { shape: u32, advance: f32 }
Font :: struct {
    sheet: Sheet,
    ascii: [95]Glyph,
    uploaded: bool,
}
Fonts :: struct {
    faces: [Face]Font,
    ready: bool,
}

foreign import fonts "footbag.o"
@(private, default_calling_convention="c")
foreign fonts {
    fe_cmd_push_vector_slab :: proc(r: draw.Ring, id, action, count, flags: u32, p: [^]u8, n: u32) -> fe.Error ---
}

@(private)
index_font :: proc(f: ^Font, slab: []u8) -> bool {
    sheet, ok := open(slab)
    if !ok || sheet.glyphs.count == 0 { return false }
    f.sheet = sheet
    for &g in f.ascii { g = {max(u32), 0.52} }
    for i in 0..<sheet.glyphs.count {
        record := sheet.glyphs.data[i*16:i*16+16]
        cp := word(record,0)
        if cp >= 32 && cp <= 126 { f.ascii[cp-32] = {word(record,4), scalar(record,8)} }
    }
    return true
}

// Keep the slab alive while this face is in use. Glyph lookups borrow its bytes.
add_face :: proc(set: ^Fonts, face: Face, slab: []u8) -> bool {
    font: Font
    if !index_font(&font, slab) { return false }
    set.faces[face] = font
    set.ready = true
    return true
}

// The host binds a role to a validated Slug sheet at launch. Only programs
// that need a whole family have to keep more than one face in guest memory.
roles := [Face]cstring{.UI="/mnt/font/ui.fvec", .Bold="/mnt/font/bold.fvec",
                        .Mono="/mnt/font/mono.fvec", .Mono_Bold="/mnt/font/mono-bold.fvec"}

load_face :: proc(set: ^Fonts, h: fe.Host, face: Face, storage: []u8, path: cstring = nil) -> bool {
    slab, err := fe.read_file(h, roles[face] if path == nil else path, storage)
    return err == .None && add_face(set, face, slab)
}

@(private)
resolved :: proc(set: ^Fonts, face: Face) -> Face {
    if set.faces[face].sheet.bytes.count != 0 { return face }
    if face == .Mono_Bold && set.faces[.Mono].sheet.bytes.count != 0 { return .Mono }
    return .UI
}

load_fonts :: proc(set: ^Fonts, host: fe.Host, theme: ^Theme, storage: []u8) -> bool {
    set^ = {}
    at := 0
    for &font, face in set.faces {
        if at >= len(storage) { break }
        path := cstring(raw_data(theme.paths[face][:]))
        if !load_face(set, host, face, storage[at:], path) &&
           !load_face(set, host, face, storage[at:]) {
            if face == .UI { return false }
            continue
        }
        at += (int(font.sheet.bytes.count)+15) &~ 15
    }
    return set.ready
}

// Slots 1 through 4 stay resident until the instance is torn down.
upload_fonts :: proc(set: ^Fonts, ring: draw.Ring) -> fe.Error {
    if !set.ready { return .None }
    for &font, face in set.faces {
        if font.uploaded || font.sheet.bytes.count == 0 { continue }
        room, _ := draw.tail(ring)
        if len(room) < 40+int(font.sheet.bytes.count) { return .Overflow }
        err := upload(ring, u32(face)+1, &font.sheet)
        if err != .None { return err }
        font.uploaded = true
    }
    return .None
}

// The font validator checks codepoint order. Leave the Unicode lookup
// table in the original slab and cache just the printable ASCII range.
glyph :: proc(set: ^Fonts, face: Face, cp: rune) -> Glyph {
    f := &set.faces[resolved(set, face)]
    if !set.ready { return {max(u32), 0} }
    if cp >= 32 && cp <= 126 { return f.ascii[cp-32] }
    if cp == '\t' { return {max(u32), f.ascii[0].advance*4} }
    table := f.sheet.glyphs
    lo, hi := u32(0), table.count
    for lo < hi {
        mid := (lo+hi)/2
        row := table.data[mid*16:mid*16+16]
        c := word(row,0)
        if c == u32(cp) { return {word(row,4), scalar(row,8)} }
        if c < u32(cp) { lo = mid+1 } else { hi = mid }
    }
    return f.ascii['?'-32]
}

measure :: proc(set: ^Fonts, face: Face, px: f32, s: string) -> f32 {
    if !set.ready { return 0 }
    width: f32
    for c in s { width += glyph(set, face, c).advance*px }
    return width
}

run :: proc(b: Canvas, set: ^Fonts, face: Face, px, x, base: f32, s: string, color: u32) -> f32 {
    if !set.ready { return x }
    at := x
    slot := u32(resolved(set, face))+1
    for c in s {
        g := glyph(set, face, c)
        if b != nil && g.shape != max(u32) {
            instance(b, slot, g.shape, at, base, px, 0, 0, px, color)
        }
        at += g.advance*px
    }
    return at
}

// Return byte offsets only at rune boundaries.
fit :: proc(set: ^Fonts, face: Face, px, width: f32, s: string) -> int {
    at: f32
    for c, i in s {
        at += glyph(set, face, c).advance*px
        if at > width { return i }
    }
    return len(s)
}

text :: proc(b: Canvas, set: ^Fonts, face: Face, px, x, base, width: f32, s: string, color: u32, ellipsis := false) {
    if len(s) == 0 || width <= 0 || px <= 0 { return }
    n := fit(set, face, px, width, s)
    if ellipsis && n < len(s) {
        tail := measure(set, face, px, "...")
        if width < tail { return }
        n = fit(set, face, px, width-tail, s)
        at := run(b, set, face, px, x, base, s[:n], color)
        run(b, set, face, px, at, base, "...", color)
    } else {
        run(b, set, face, px, x, base, s[:n], color)
    }
}
