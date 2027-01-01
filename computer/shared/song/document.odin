// Sparse tracker patterns and sample payloads share a single immutable bank.
// An editor can change a cell in its private copy without moving the bank.
package playback

import "core:mem"

SCRATCH_BYTES :: 4096*size_of(Span)+align_of(Span)

Document :: struct {
    data: []byte,
    title: string,
    im: Image,
}

// The cart has no heap. Only the sorted sample descriptors need scratch.
// The returned tables borrow data. None of them reference scratch.
open_document :: proc(data: []byte, scratch: []byte) -> (Document, string) {
    arena: mem.Arena
    mem.arena_init(&arena, scratch)
    context.allocator = mem.arena_allocator(&arena)
    im, _, issue := inspect(data)
    if issue != "" { return {}, issue }
    end := 20
    for end < 36 && data[end] != 0 { end += 1 }
    return {data, string(data[20:end]), im}, ""
}

orders :: proc(d: ^Document) -> int { return d.im.t[.Orders].count }

pattern_number :: proc(d: ^Document, order: int) -> int {
    return read16(at(d.im.t[.Orders], order), 0)
}

rows :: proc(d: ^Document, order: int) -> int {
    return read16(at(d.im.t[.Patterns], pattern_number(d, order)), 0)
}

events :: proc(d: ^Document, order: int) -> int {
    return int(read32(at(d.im.t[.Patterns], pattern_number(d, order)), 8))
}

Cell :: struct #packed {
    row: u16le,
    track, column, note, instrument: u8,
    volume: Volume,
    level: u8,
    effect: Effect,
    parameter, explicit, reserved: u8,
}
#assert(size_of(Cell) == STRIDES[.Cells])

event :: proc(d: ^Document, order, index: int) -> ^Cell {
    if order < 0 || order >= orders(d) || index < 0 || index >= events(d, order) { return nil }
    first := int(read32(at(d.im.t[.Patterns], pattern_number(d, order)), 4))
    return cast(^Cell)raw_data(at(d.im.t[.Cells], first+index))
}

Column :: enum { Pitch, Instrument, Volume_Mode, Level, Command, Parameter }
edit :: proc(d: ^Document, order, index: int, column: Column, step: int) -> bool {
    c := event(d, order, index)
    if c == nil || (step != 1 && step != -1) { return false }
    cycle :: proc(value: u8, delta, last: int) -> u8 {
        return u8((int(value)+delta+last+1)%(last+1))
    }
    switch column {
    case .Pitch: c.note = cycle(c.note, step, 122)
    case .Instrument: c.instrument = cycle(c.instrument, step, d.im.t[.Instruments].count)
    case .Volume_Mode:
        c.volume = Volume(cycle(u8(c.volume), step, int(Volume.Pan)))
        if c.volume == .Set { c.level = min(c.level, 128) }
    case .Level:
        c.level = cycle(c.level, step, 128 if c.volume == .Set else 255)
    case .Command, .Parameter:
        if column == .Command {
            c.effect = Effect(cycle(u8(c.effect), step, int(Effect.Multi_Retrig)))
        }
        last := 128 if c.effect == .Volume else min(255, orders(d)-1) if c.effect == .Jump else 255
        if c.effect == .Pattern_Delay { last = 15 }
        c.parameter = cycle(c.parameter, step, last) if column == .Parameter else min(c.parameter,u8(last))
        c.explicit = u8(c.effect != .None)
    }
    return true
}
