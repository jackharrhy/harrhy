package rules
import "base:intrinsics"

fb_mem_zero :: proc "contextless"(dst: rawptr, n: u32) {
    if n != 0 { intrinsics.mem_zero(dst, int(n)) }
}

fb_mem_copy :: proc "contextless"(dst, src: rawptr, n: u32) {
    if n != 0 { intrinsics.mem_copy(dst, src, int(n)) }
}

fb_buf_init :: proc "contextless"(b: [^]fb_buf_t, mem: [^]u8, cap: u32) {
    b[0].data = mem
    b[0].cap = cap
    b[0].len = 0
    b[0].overflow = 0
    if (mem != nil && (cap > 0)) {
        mem[0] = 0
    }
}

fb_rd_u16 :: proc "contextless"(p: [^]u8) -> u16 {
    return u16((u32(p[0]) | (u32(p[1]) << 8)))
}

fb_rd_u32 :: proc "contextless"(p: [^]u8) -> u32 {
    return (((u32(p[0]) | (u32(p[1]) << 8)) | (u32(p[2]) << 16)) | (u32(p[3]) << 24))
}

fb_wr_u16 :: proc "contextless"(p: [^]u8, v: u16) {
    p[0] = u8(v)
    p[1] = u8((i32(v) >> 8))
}

fb_wr_u32 :: proc "contextless"(p: [^]u8, v: u32) {
    p[0] = u8(v)
    p[1] = u8((v >> 8))
    p[2] = u8((v >> 16))
    p[3] = u8((v >> 24))
}

fb_rd_f32 :: proc "contextless"(p: [^]u8) -> f32 {
    return transmute(f32)fb_rd_u32(p)
}

fb_wr_f32 :: proc "contextless"(p: [^]u8, value: f32) {
    fb_wr_u32(p, transmute(u32)value)
}
