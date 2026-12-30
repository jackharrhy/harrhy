package vector

import "core:mem"

// One palette index per physical pixel. The caller owns storage and presentation.
Scanout :: struct {
    pixels: []u8,
    w,h: int,
}

foreign import rom "footbag.o"
@(private, default_calling_convention="c")
foreign rom {
    fb_ui_spleen_small :: proc() -> [^]u8 ---
    fb_ui_spleen_regular :: proc() -> [^]u8 ---
}

paint :: proc "contextless" (s: Scanout, r: Cell, ink:u8) {
    if s.w <= 0 || s.h <= 0 || len(s.pixels)/s.w < s.h || ink >= 26 { return }
    left, right := max(0,r.x), min(s.w,r.x+r.w)
    if right <= left { return }
    for y in max(0,r.y)..<min(s.h,r.y+r.h) {
        mem.set(&s.pixels[y*s.w+left], ink, right-left)
    }
}

ROM_Face :: enum { Small, Regular }

// ASCII 32 through 126, one byte per scanline, leftmost bit first.
rom_rows :: proc "contextless" (face: ROM_Face) -> []u8 {
    if face == .Regular { return fb_ui_spleen_regular()[:95*16] }
    return fb_ui_spleen_small()[:95*8]
}

// Pixel-aligned Spleen ROM glyphs. No coverage values or filtered scaling.
legend :: proc "contextless" (s: Scanout, x,y:int, str:string, ink:u8, face:ROM_Face = .Small, scale := 1) {
    if scale <= 0 { return }
    w,h,font := 5,8,fb_ui_spleen_small()
    if face == .Regular { w,h,font = 8,16,fb_ui_spleen_regular() }
    // Clip once for complete lines at the two common ROM sizes.
    if scale <= 2 && x >= 0 && y >= 0 && x <= s.w && y <= s.h && h <= (s.h-y)/scale &&
       len(str) <= (s.w-x)/scale/w && s.w > 0 && len(s.pixels)/s.w >= s.h && ink < 26 {
        if scale == 1 { blit_line(s,x,y,str,ink,font,w,h,1) }
        else { blit_line(s,x,y,str,ink,font,w,h,2) }
        return
    }
    left := x
    for cp in transmute([]u8)str {
        if left >= s.w { break }
        glyph := int(cp) if cp>=32 && cp<=126 else 63
        for row in 0..<h {
            bits := font[(glyph-32)*h+row]
            for col in 0..<w {
                if bits & (u8(1)<<uint(w-1-col)) != 0 {
                    paint(s,{left+col*scale,y+row*scale,scale,scale},ink)
                }
            }
        }
        left += w*scale
    }
}

@(private)
blit_line :: proc "contextless" (s: Scanout, x,y:int, str:string, ink:u8, font:[^]u8, w,h:int, $scale:int) {
    dst := raw_data(s.pixels)
    at := y*s.w+x
    for ch in transmute([]u8)str {
        g := int(ch) if ch>=32 && ch<=126 else 63
        for row in 0..<h {
            bits := font[(g-32)*h+row]
            if bits == 0 { continue }
            base := at+row*scale*s.w
            for col in 0..<w {
                if bits & (u8(1)<<uint(w-1-col)) == 0 { continue }
                i := base+col*scale
                dst[i] = ink
                when scale == 2 {
                    dst[i+1] = ink
                    dst[i+s.w] = ink
                    dst[i+s.w+1] = ink
                }
            }
        }
        at += w*scale
    }
}
