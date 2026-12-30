// The host publishes FBRK for the whole rack and FBUP for one live
// selection. All strings and records borrow the original mount bytes.
package rack

import le "core:encoding/endian"

MAX_WIRES :: 32
MAX_ENTRIES :: 160
WIRE :: 160
RECORD :: 624
CATALOG_BYTES :: 16 + MAX_WIRES*WIRE + MAX_ENTRIES*RECORD
SELECTION_BYTES :: 16 + RECORD + MAX_WIRES*WIRE

Kind :: enum { Catalog, Selection }
State :: enum { Wired, Bridged, Missing }
View :: struct {
    records, sockets: []u8,
    count, wires: int,
    plugged: u32,
}
Entry :: struct {
    category, runtime, declared: u32,
    state: State,
    required, plugged, flags, bytes: u32,
    id, launch, title, summary, hint, reference: string,
}
Wire :: struct { bit, flags: u32, id, title, summary: string }

@(private)
word :: proc(p: []u8) -> u32 {
    n, _ := le.get_u32(p,.Little)
    return n
}

@(private)
field :: proc(p: []u8) -> string {
    for c,i in p {
        if c < 32 || c > 126 || i == len(p)-1 { return string(p[:i]) }
    }
    return ""
}

open :: proc(p: []u8, kind: Kind) -> (v: View, ok: bool) {
    if len(p) < 16 || word(p[4:]) != 1 { return }
    switch kind {
    case .Catalog:
        if string(p[:4]) != "FBRK" { return }
        wires,_ := le.get_u16(p[8:],.Little)
        n,_ := le.get_u16(p[10:],.Little)
        if wires > MAX_WIRES || n > MAX_ENTRIES { return }
        base := 16+int(wires)*WIRE
        if len(p) != base+int(n)*RECORD { return }
        v = {p[base:],p[16:base],int(n),int(wires),word(p[12:])}
    case .Selection:
        if string(p[:4]) != "FBUP" { return }
        wires := word(p[8:])
        if wires > MAX_WIRES || len(p) != 16+RECORD+int(wires)*WIRE { return }
        v = {p[16:16+RECORD],p[16+RECORD:],1,int(wires),word(p[12:])}
    }
    seen: u32
    for i in 0..<v.wires {
        bit := word(v.sockets[i*WIRE:])
        if bit >= 32 || seen & (1<<bit) != 0 { return {},false }
        seen |= 1<<bit
    }
    return v,true
}

entry :: proc(v: View, i: int) -> Entry {
    if i < 0 || i >= v.count { return {} }
    r := v.records[i*RECORD:][:RECORD]
    state := word(r[12:])
    return {
        category=word(r), runtime=word(r[4:]), declared=word(r[8:]),
        state=state < 3 ? State(state) : .Missing,
        required=word(r[16:]), plugged=word(r[20:]), flags=word(r[24:]), bytes=word(r[28:]),
        id=field(r[32:96]), launch=field(r[96:128]), title=field(r[128:208]),
        summary=field(r[208:352]), hint=field(r[352:496]), reference=field(r[496:624]),
    }
}

wire :: proc(v: View, i: int) -> Wire {
    if i < 0 || i >= v.wires { return {} }
    r := v.sockets[i*WIRE:][:WIRE]
    return {word(r),word(r[4:]),field(r[8:40]),field(r[40:88]),field(r[88:160])}
}

popcount :: proc(mask: u32) -> int {
    count := 0
    for m := mask; m != 0; m &= m-1 { count += 1 }
    return count
}
