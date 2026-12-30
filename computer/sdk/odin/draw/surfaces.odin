// Retained FE surfaces. A clean frame can composite a previous upload.
// The encoder copies the rectangle before returning to its caller.
package draw

import fe "computer:posix"

Filter :: enum u32 { Nearest, Linear, Nearest_Over, Import_Nearest = 128, Import_Linear }
Source :: struct { x, y, w, h: u32 }
Rect :: struct { x, y: i32, w, h: u32 }
Composite :: struct {
    handle: u32,
    filter: Filter,
    epoch: u32,
    src: Source,
    dst, clip: Rect,
}
#assert(size_of(Composite) == 60 && offset_of(Composite, dst) == 28)

foreign import surfaces "footbag.o"
@(private, default_calling_convention="c")
foreign surfaces {
    fe_cmd_push_surface_create :: proc(r: Ring, id, w, h: u32) -> i32 ---
    fe_cmd_push_surface_upload_rect :: proc(r: Ring, id, x, y, w, h: u32, data: rawptr, bytes: u32) -> i32 ---
    fe_cmd_push_surface_composite :: proc(r: Ring, op: ^Composite) -> i32 ---
    fe_cmd_push_surface_fragment :: proc(r: Ring, op: ^Composite, program: u32, args: ^[4]f32) -> i32 ---
    fe_cmd_push_surface_destroy :: proc(r: Ring, id: u32) -> i32 ---
}

create :: proc(r: Ring, id, w, h: u32) -> fe.Error {
    return fe.Error(fe_cmd_push_surface_create(r, id, w, h))
}

// RGBA8 packed as 0xAABBGGRR, stored in little-endian byte order.
upload :: proc(r: Ring, id: u32, area: Source, pixels: []u32le) -> fe.Error {
    count := u64(area.w)*u64(area.h)
    if count == 0 || count > u64(max(u32))/4 || count != u64(len(pixels)) { return .Invalid }
    return fe.Error(fe_cmd_push_surface_upload_rect(
        r, id, area.x, area.y, area.w, area.h, raw_data(pixels), u32(count)*4,
    ))
}

composite :: proc(r: Ring, op: Composite) -> fe.Error {
    row := op
    return fe.Error(fe_cmd_push_surface_composite(r, &row))
}

// The .bento sources in cart.kv3 are numbered from one, in declaration order.
// Select Nearest or Linear for the image. Fragments return straight alpha.
fragment :: proc(r: Ring, op: Composite, program: u32, args: [4]f32) -> fe.Error {
    row, root := op, args
    return fe.Error(fe_cmd_push_surface_fragment(r, &row, program, &root))
}

destroy :: proc(r: Ring, id: u32) -> fe.Error {
    return fe.Error(fe_cmd_push_surface_destroy(r, id))
}

// Packed RGBA8 from byte-oriented rasterizers may start at any byte offset.
upload_bytes :: proc(r: Ring, id: u32, area: Source, pixels: []u8) -> fe.Error {
    count := u64(area.w)*u64(area.h)
    if count == 0 || count > u64(max(u32))/4 || count*4 != u64(len(pixels)) { return .Invalid }
    return fe.Error(fe_cmd_push_surface_upload_rect(
        r, id, area.x, area.y, area.w, area.h, raw_data(pixels), u32(len(pixels)),
    ))
}
