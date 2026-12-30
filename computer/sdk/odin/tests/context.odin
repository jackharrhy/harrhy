package tests

import fe "computer:posix"
import "core:mem"
import "core:testing"

@(test)
scratch_lifetime :: proc(t: ^testing.T) {
    temp, persistent: mem.Arena
    frame, state: [128]u8
    mem.arena_init(&persistent, state[:])
    parent := mem.arena_allocator(&persistent)
    keep: []u8
    for tick in 0..<8 {
        context = fe.guest_context(&temp, frame[:], parent)
        testing.expect_value(t, temp.offset, 0)
        if tick == 0 {
            saved, err := make([]u8, 16)
            testing.expect(t, err == nil)
            keep = saved
            keep[0] = 42
        }
        testing.expect_value(t, keep[0], u8(42))
        bytes, err := make([]u8, 96, context.temp_allocator)
        testing.expect(t, err == nil && bytes[0] == 0)
        bytes[0] = 37
        _, full := make([]u8, 96, context.temp_allocator)
        testing.expect(t, full == .Out_Of_Memory)
    }
    {
        context = fe.guest_context()
        _, heap := make([]u8, 1)
        _, scratch := make([]u8, 1, context.temp_allocator)
        testing.expect(t, heap == .Out_Of_Memory && scratch == .Out_Of_Memory)
    }
}

@(test)
checked_scratch_bytes :: proc(t: ^testing.T) {
    temp: mem.Arena
    storage: [8]u8
    context = fe.guest_context()
    _, absent := fe.scratch_bytes(1)
    testing.expect(t, !absent)
    context = fe.guest_context(&temp, storage[:])
    _, negative := fe.scratch_bytes(-1)
    testing.expect(t, !negative)
    first, ok := fe.scratch_bytes(5)
    testing.expect(t, ok && len(first) == 5 && raw_data(first) == &storage[0])
    _, too_big := fe.scratch_bytes(4)
    testing.expect(t, !too_big)
    rest, fits := fe.scratch_bytes(3)
    testing.expect(t, fits && len(rest) == 3 && raw_data(rest) == &storage[5])
}
