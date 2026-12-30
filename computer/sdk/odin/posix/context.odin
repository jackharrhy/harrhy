package fe

import "base:runtime"
import "core:mem"

// Establish the context at a foreign entry point. The caller owns the
// scratch descriptor and its bytes for the whole call. Reusing the bytes
// on the next call reinitializes the arena, including after an early return.
// A persistent allocator, if supplied, must have an independent lifetime.
guest_context :: proc "contextless" (
    scratch: ^mem.Arena = nil,
    storage: []u8 = nil,
    allocator: runtime.Allocator = {},
) -> runtime.Context {
    // ARM64 firmware has no OS thread-local random generator. Only install
    // the allocators the guest owns. Checked traps still use Odin's handler.
    when ODIN_OS == .Freestanding && ODIN_ARCH == .arm64 {
        context = runtime.Context{}
    } else {
        context = runtime.default_context()
    }
    guest := context
    guest.allocator = allocator.procedure == nil ? runtime.nil_allocator() : allocator
    guest.temp_allocator = runtime.nil_allocator()
    if scratch != nil && len(storage) != 0 {
        mem.arena_init(scratch, storage)
        guest.temp_allocator = mem.arena_allocator(scratch)
    }
    return guest
}

// Use the guest scratch arena directly when the cart needs a statically
// auditable tick. The caller must fill all bytes before reading them.
scratch_bytes :: proc(n: int) -> ([]u8, bool) {
    a := context.temp_allocator
    if a.procedure != mem.arena_allocator_proc || a.data == nil || n < 0 { return nil, false }
    arena := cast(^mem.Arena)a.data
    if arena.data == nil || n > len(arena.data)-arena.offset { return nil, false }
    bytes, err := mem.arena_alloc_bytes_non_zeroed(arena, n, 1)
    return bytes, err == .None
}
