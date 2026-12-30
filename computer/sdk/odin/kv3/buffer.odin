// Write to caller-owned scratch shared with fb_buf_t. A failed append
// poisons the whole edit so a clipped value can never enter the document.
package kv3_view

Buffer :: struct {
    data: [^]u8,
    capacity, used: u32,
    overflow: b32,
}

buffer :: proc(memory: []u8) -> Buffer {
    if u64(len(memory)) > 0xffffffff { return {overflow=true} }
    return {data=raw_data(memory), capacity=u32(len(memory))}
}

append :: proc(b: ^Buffer, s: string) {
    if b.overflow { return }
    if u64(len(s)) > u64(b.capacity-b.used) {
        b.overflow = true
        return
    }
    b.used += u32(copy(b.data[b.used:b.capacity], s))
}

finish :: proc(b: ^Buffer) -> cstring {
    if b.overflow || b.used >= b.capacity { b.overflow = true; return nil }
    b.data[b.used] = 0
    return cast(cstring)b.data
}

written :: proc(b: ^Buffer) -> string {
    if b.overflow { return "" }
    return string(b.data[:b.used])
}

integer :: proc(b: ^Buffer, value: u32) {
    digits: [10]u8
    i := len(digits)
    n := value
    for {
        i -= 1
        digits[i] = '0' + u8(n%10)
        n /= 10
        if n == 0 { break }
    }
    append(b, string(digits[i:]))
}

// Write at most nine fractional digits so an edited point can round-trip
// through the map compiler without converting its coordinates to f32 first.
coordinate :: proc(b: ^Buffer, value: f64) {
    if !(value >= -2e9 && value <= 2e9) { b.overflow = true; return }
    x := value
    if x < 0 { append(b, "-"); x = -x }
    whole := u32(x)
    fraction := u32((x-f64(whole))*1e9+0.5)
    if fraction == 1_000_000_000 { whole += 1; fraction = 0 }
    integer(b, whole)
    if fraction == 0 { return }
    digits: [10]u8
    digits[0] = '.'
    end := len(digits)
    for i := 9; i > 0; i -= 1 {
        digits[i] = '0' + u8(fraction%10)
        if digits[i] == '0' && end == i+1 { end -= 1 }
        fraction /= 10
    }
    append(b, string(digits[:end]))
}

vector :: proc(b: ^Buffer, x, y, z: f64) {
    append(b, "vec3(")
    coordinate(b, x)
    append(b, ", ")
    coordinate(b, y)
    append(b, ", ")
    coordinate(b, z)
    append(b, ")")
}

quote :: proc(b: ^Buffer, value: string) {
    append(b, "\"")
    start := 0
    for i in 0..<len(value) {
        if value[i] == '"' || value[i] == '\\' {
            append(b, value[start:i])
            append(b, "\\")
            start = i
        }
    }
    append(b, value[start:])
    append(b, "\"")
}
