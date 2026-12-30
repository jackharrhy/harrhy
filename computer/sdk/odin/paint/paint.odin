/*
One RGBA8 image per submission. Paint directly into the lent command buffer.
Fill all pixels before returning the byte count. Return zero on idle ticks
to keep the last submitted image. The pixel slice expires with the tick.
*/
package paint

import "core:mem"
import fe "computer:posix"

Pixel :: [4]u8

foreign import sdk "footbag.o"

@(private, default_calling_convention="c")
foreign sdk {
    fe_frame_rgba8 :: proc(tx: [^]u8, cap, texture, w, h: u32, pixels: ^[^]Pixel) -> i32 ---
}

// On failure the slice is empty and the signed FE error can be returned as-is.
begin :: proc "contextless" (tx: [^]u8, cap, w, h: u32, texture: u32 = 1) -> ([]Pixel, i32) {
    pixels: [^]Pixel
    n := fe_frame_rgba8(tx, cap, texture, w, h, &pixels)
    if n < 0 { return nil, n }
    return pixels[:w*h], n
}

// For a staged image (e.g. from the file port), validate its extent before
// borrowing the command buffer. A producer drawing its own image uses begin.
upload :: proc "contextless" (tx: [^]u8, cap, w, h: u32, rgba: []u8, texture: u32 = 1) -> i32 {
    if w == 0 || h == 0 || u64(w)*u64(h) != u64(len(rgba))/4 || len(rgba)%4 != 0 {
        return i32(fe.Error.Invalid)
    }
    pixels, n := begin(tx, cap, w, h, texture)
    if n > 0 { copy(mem.slice_to_bytes(pixels), rgba) }
    return n
}
