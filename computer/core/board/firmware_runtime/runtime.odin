package firmware_runtime

import le "core:encoding/endian"

Descriptor :: struct {
    flags: u32,
    tx, tx_size, rx, rx_size, input, output, regions: int,
    hz: u32,
    wrapping: bool,
}

Region :: struct { start, size: int }

valid :: proc(r: Region, n: int) -> bool {
    return r.start >= 0 && r.start&3 == 0 && r.start <= n && r.size >= 0 && r.size <= n-r.start
}

decode :: proc(mem: []byte, at: int) -> (d: Descriptor, reason: string) {
    if !valid({at,64}, len(mem)) { return {}, "misaligned or out of bounds descriptor" }
    p := mem[at:][:64]
    if le.unchecked_get_u32le(p) != 0x31414246 { return {}, "bad descriptor magic" }
    if le.unchecked_get_u16le(p[4:]) != 1 { return {}, "unsupported abi_version" }
    if le.unchecked_get_u16le(p[6:]) != 64 { return {}, "invalid desc_bytes" }
    for byte_value in p[44:] {
        if byte_value != 0 { return {}, "reserved fields must be zero" }
    }
    d.flags = le.unchecked_get_u32le(p[8:])
    d.wrapping = d.flags&1 != 0
    d.tx = int(le.unchecked_get_u32le(p[12:]))
    d.tx_size = int(le.unchecked_get_u32le(p[16:]))
    d.rx = int(le.unchecked_get_u32le(p[20:]))
    d.rx_size = int(le.unchecked_get_u32le(p[24:]))
    d.input = int(le.unchecked_get_u32le(p[28:]))
    d.output = int(le.unchecked_get_u32le(p[32:]))
    d.regions = int(le.unchecked_get_u32le(p[36:]))
    d.hz = le.unchecked_get_u32le(p[40:])
    ranges := [4]Region{{d.tx,d.tx_size},{d.rx,d.rx_size},{d.input,4},{d.output,4}}
    for r, i in ranges {
        if !valid(r,len(mem)) { return {}, "misaligned or out of bounds mailbox or pin" }
        if i < 2 {
            if r.size&3 != 0 || r.size > 2097152 { return {}, "invalid ring capacity" }
            if d.wrapping {
                n := r.size-16
                if n < 512 || n&(n-1) != 0 { return {}, "SPSC data capacity must be a power of two >= 512" }
            } else if r.size < 64 { return {}, "bump ring too small" }
        }
        for other in ranges[:i] {
            if r.start < other.start+other.size && other.start < r.start+r.size {
                return {}, "overlapping regions"
            }
        }
    }
    if d.regions != 0 && !valid({d.regions,28},len(mem)) { return {}, "invalid memmap" }
    return d, ""
}

clear_rings :: proc(mem: []byte, d: Descriptor) {
    rings := [2]Region{{d.tx,d.tx_size},{d.rx,d.rx_size}}
    for r in rings {
        p := mem[r.start:][:r.size]
        if d.wrapping {
            for &x in p[:12] { x = 0 }
            _ = le.put_u32(p[12:], .Little, u32(r.size-16))
        } else {
            _ = le.put_u32(p, .Little, 0)
            _ = le.put_u32(p[4:], .Little, 8)
        }
    }
}

rx_status :: proc(mem: []byte, d: Descriptor, count: ^u32, used: ^u32) -> bool {
    p := mem[d.rx:][:8]
    a, b := le.unchecked_get_u32le(p), le.unchecked_get_u32le(p[4:])
    if d.wrapping {
        used^ = a-b
        return a != b
    }
    count^, used^ = a, max(b,8)-8
    return a != 0
}

Cycle :: struct {
    rate, spare, used: u64,
    temp: u32,
    clocked, throttled, faulted: bool,
}

cool :: proc(c: ^Cycle) {
    delta := max(c.temp,25000)-25000
    c.temp = 25000+delta-(delta>>9)
    if c.temp < 85000 { c.throttled = false }
}

// The execution provider alone enters Wasm. Never retain a linear memory
// pointer over that call, since memory.grow can relocate the entire image.
Invoke :: proc "c"(provider: rawptr, frame: u32, allowance: u64, remaining: ^u64) -> bool
tick :: proc(c: ^Cycle, frame: u32, ceiling: u64, provider: rawptr, invoke: Invoke) {
    rate := clamp(c.rate, 1000, ceiling)
    if c.throttled { rate = max(rate>>1,1000) }
    carry := c.clocked && !c.throttled
    budget := min(rate + min(rate,c.spare),ceiling) if carry else rate
    remaining: u64
    c.faulted = !invoke(provider,frame,budget,&remaining)
    c.spare = min(remaining,rate) if carry && !c.faulted else 0
    c.used = budget-min(budget,remaining)
    warm(c,rate)
}

warm :: proc(c: ^Cycle, rate: u64) {
    util := u32((min(c.used,rate)<<8)/rate)
    heat := (util*util*175)>>16
    loss := (max(c.temp,25000)-25000)>>9
    c.temp = max(25000, min(max(u32)-heat,c.temp)+heat-loss)
    c.throttled = c.temp >= 85000
    c.faulted = c.faulted || c.temp >= 105000
}
