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
    fb_ui_stroke :: proc(b: Canvas, x, y, height: f32, data: [^]u8, n, color: u32) ---
    fb_vec_stroke_text_width :: proc(n: u32, height: f32) -> f32 ---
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

// Same resident face as the World menu, for carts without a document mount.
add_ui_face :: proc(set: ^Fonts) -> bool {
    return add_face(set, .UI, #load("../../../data/fonts/inter/Inter-Regular.fvec"))
}

// Font bytes belong to the cartridge and must outlive all static uploads.
load_fonts :: proc(set: ^Fonts, host: fe.Host, theme: ^Theme, storage: []u8) -> bool {
    defaults := [Face]cstring{
        .UI = "/mnt/docs/fonts/IBMPlexSans-Regular.fvec", .Bold = "/mnt/docs/fonts/IBMPlexSans-SemiBold.fvec",
        .Mono = "/mnt/docs/fonts/IBMPlexMono-Regular.fvec", .Mono_Bold = "/mnt/docs/fonts/IBMPlexMono-SemiBold.fvec",
    }
    set^ = {}
    at := 0
    for &font, face in set.faces {
        if at >= len(storage) { return false }
        path := cstring(raw_data(theme.paths[face][:]))
        slab, err := fe.read_file(host, path, storage[at:])
        if err != .None { slab, err = fe.read_file(host, defaults[face], storage[at:]) }
        if err != .None || !index_font(&font, slab) { return false }
        at += (len(slab)+15) &~ 15
    }
    set.ready = true
    return true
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
    f := &set.faces[face]
    if !set.ready { return {max(u32), fb_vec_stroke_text_width(1, 0.72)} }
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
    if !set.ready { return fb_vec_stroke_text_width(u32(len(s)), px*0.72) }
    width: f32
    for c in s { width += glyph(set, face, c).advance*px }
    return width
}

run :: proc(b: Canvas, set: ^Fonts, face: Face, px, x, base: f32, s: string, color: u32) -> f32 {
    if !set.ready {
        if b != nil && len(s) > 0 { fb_ui_stroke(b, x, base-px*0.72, px*0.72, raw_data(s), u32(len(s)), color) }
        return x+measure(set, face, px, s)
    }
    at := x
    for c in s {
        g := glyph(set, face, c)
        if b != nil && g.shape != max(u32) {
            instance(b, u32(face)+1, g.shape, at, base, px, 0, 0, px, color)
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
