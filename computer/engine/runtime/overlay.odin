package simulation

import fe "computer:posix"

foreign import typeface "footbag.o"
foreign typeface {
    engine_font :: proc "c" () -> [^]u8 ---
}

Panel :: struct {
    pixels: []u32le,
    w, h: int,
}

Label :: struct {
    bytes: Console_Line,
    n: int,
}

put :: proc(line: ^Label, s: string) {
    line.n += copy(line.bytes[line.n:], s)
}

number :: proc(line: ^Label, value: u32) {
    digits: [10]u8
    i := len(digits)
    n := value
    for {
        i -= 1
        digits[i] = u8('0' + n%10)
        n /= 10
        if n == 0 { break }
    }
    line.n += copy(line.bytes[line.n:], digits[i:])
}

text :: proc(line: ^Label) -> string { return string(line.bytes[:line.n]) }

terminate :: proc(line: ^Label) -> cstring {
    line.bytes[min(line.n, len(line.bytes)-1)] = 0
    return cast(cstring)&line.bytes[0]
}

decimal :: proc(line: ^Label, value: f32) {
    if value < 0 { put(line, "-") }
    x := min(abs(value), 10000000)
    whole := u32(x)
    fraction := u32((x-f32(whole))*10000 + 0.5)
    number(line, whole + fraction/10000)
    if fraction%10000 == 0 { return }
    put(line, ".")
    digits: [4]u8
    for i in 0..<4 {
        digits[3-i] = u8('0' + fraction%10)
        fraction /= 10
    }
    n := len(digits)
    for n > 0 && digits[n-1] == '0' { n -= 1 }
    put(line, string(digits[:n]))
}

ui_fill :: proc(p: Panel, x, y, w, h: int, color: u32) {
    left, right := max(0, x), min(p.w, x+w)
    if left >= right { return }
    for j in max(0, y)..<min(p.h, y+h) {
        for &pixel in p.pixels[j*p.w+left:j*p.w+right] { pixel = u32le(color) }
    }
}

ui_pixel :: proc(p: Panel, x, y: int, color: u32) {
    if x >= 0 && x < p.w && y >= 0 && y < p.h {
        p.pixels[y*p.w+x] = u32le(color)
    }
}

label :: proc(p: Panel, x, y: int, s: string, color: u32) {
    font := engine_font()
    for k in 0..<len(s) {
        ch := s[k]
        if ch < 32 || ch > 126 { continue }
        left := x + k*8
        if left >= p.w { break }
        for j in max(0, -y)..<min(16, p.h-y) {
            bits := font[(int(ch)-32)*16+j]
            for i in 0..<8 {
                if bits & (128 >> uint(i)) != 0 { ui_pixel(p, left+i, y+j, color) }
            }
        }
    }
}
