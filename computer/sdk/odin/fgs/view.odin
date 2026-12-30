package fgs

// Native fb_vec_view_t. All byte ranges borrow one immutable validated slab.
// The FGS1 codec owns offsets and wire validation on both architectures.
Table :: struct { data: [^]u8, count: u32 }
Sheet :: struct {
    revision, width_x10, height_x10, paper, medium, flags: u32,
    ascender, descender, line_gap: f32,
    bytes, curves, shapes, instances, clips, glyphs: Table,
}
#assert(size_of(Sheet) == (136 when size_of(uintptr) == 8 else 84))
