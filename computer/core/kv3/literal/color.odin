package literal

digit :: proc(c: byte) -> int {
    if '0'<=c && c<='9' { return int(c - '0') }
    if 'a' <= c && c <= 'f' { return int(c - 'a')+10 }
    if 'A' <= c && c <= 'F' { return int(c - 'A')+10 }
    return 16
}

hex_color :: proc(s: string) -> (rgba: [4]f64, ok: bool) {
    if (len(s) != 7 && len(s) != 9) || s[0] != '#' { return {}, false }
    rgba[3] = 1
    for i in 0..<len(s)/2 {
        a, b := digit(s[2*i+1]), digit(s[2*i+2])
        if a == 16 || b == 16 { return {}, false }
        rgba[i] = f64(a*16 + b)/255.0
    }
    return rgba, true
}
