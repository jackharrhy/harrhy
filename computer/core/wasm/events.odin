package wasm

import "core:encoding/endian"

Committed_Event :: struct {
    id, target: u32,
    data: []byte,
}

// Borrowed until the next step. Walk committed TX without a graphics device.
next_event :: proc(tx: []byte, cursor: ^int) -> (event: Committed_Event, found, valid: bool) {
    for cursor^ < len(tx) {
        row := tx[cursor^:]
        if len(row)<8 { return {},false,false }
        n := int(endian.unchecked_get_u32le(row[4:]))
        if n > len(row)-8 { return {},false,false }
        cursor^ += (n+23) &~ 15
        if cursor^ > len(tx) { return {},false,false }
        if endian.unchecked_get_u16le(row)!=19 { continue }
        if n<12 { return {},false,false }
        body := row[8:8+n]
        if endian.unchecked_get_u32le(body[8:])!=u32(n-12) { return {},false,false }
        return {endian.unchecked_get_u32le(body),endian.unchecked_get_u32le(body[4:]),body[12:]},true,true
    }
    return {},false,true
}

world_event :: proc(tx: []byte, id: u32) -> (data: []byte, found: bool) {
    cursor: int
    for {
        e,more,valid := next_event(tx,&cursor)
        if !valid { return nil,false }
        if !more { return }
        if e.id!=id || e.target!=0 { continue }
        if found { return nil,false }
        data,found = e.data,true
    }
}
