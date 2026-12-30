// Borrow the same circuit and rasterizer as the Stage A fallback.
// Adder mirrors stitch_adder_t in fb_ripple.h, never a wire image.
package ripple

Adder :: struct {
    w, h: u32,
    a_bits, b_bits, cin: u8,
    cut_c2: b8,
    sum_bits, cout: u8,
    dark, dirty: b8,
    pixels: [320*200*4]u8,
}
#assert(size_of(Adder) == 256016 && offset_of(Adder, pixels) == 16)

foreign import sdk "footbag.o"
@(private, default_calling_convention="c")
foreign sdk {
    stitch_adder_init      :: proc(a: ^Adder, dark: i32) ---
    stitch_adder_set_theme :: proc(a: ^Adder, dark: i32) ---
    stitch_adder_pointer   :: proc(a: ^Adder, x, y, buttons, kind: u32) -> i32 ---
}

@(default_calling_convention="c")
foreign sdk {
    @(link_name="stitch_adder_render")
    render :: proc(a: ^Adder) ---
}

init :: proc(a: ^Adder, dark: bool) {
    stitch_adder_init(a, i32(dark))
}

set_theme :: proc(a: ^Adder, dark: bool) {
    stitch_adder_set_theme(a, i32(dark))
}

pointer :: proc(a: ^Adder, x, y, buttons, kind: u32) -> bool {
    return stitch_adder_pointer(a, x, y, buttons, kind) != 0
}
