package ports

import "base:runtime"
import "../../../shared/guest"
import r "../../../shared/resource"

// A session owns its ports. Only the host receives these exports. No scope,
// mount or revoke argument comes from the cart's linear memory.
port_buffer: [dynamic]byte
ports: map[u32]^guest.Port
mounts: r.Namespace

@(export)
guest_provide :: proc "c"(n: int, rights: u32) -> bool {
    context = runtime.default_context()
    context.allocator = runtime.default_wasm_allocator()
    if n <= 0 || n > len(port_buffer) || rights > 2 {return false}
    if ports[0] == nil {ports[0] = new(guest.Port)}
    name := string(port_buffer[:n])
    return guest.provide(ports[0], name, transmute(r.Rights)u16(rights), port_buffer[n:]) == .Ok
}

@(export)
guest_output :: proc "c"() -> int {
    context = runtime.default_context()
    context.allocator = runtime.default_wasm_allocator()
    if ports[0] == nil {return -1}
    data, ok := guest.output(ports[0], string(port_buffer[:]))
    if !ok || resize(&port_buffer, len(data)) != nil {return -1}
    return copy(port_buffer[:], data)
}

@(export)
guest_finish :: proc "c"(scope: u32) {
    context = runtime.default_context()
    context.allocator = runtime.default_wasm_allocator()
    if p := ports[scope]; p != nil {guest.finish(p)}
}

@(export)
guest_resume :: proc "c"(size: int) -> bool {
    context = runtime.default_context()
    context.allocator = runtime.default_wasm_allocator()
    if size == 0 {
        if p := ports[0]; p != nil {guest.resumed(p)}
        return true
    }
    if size != len(port_buffer) {return false}
    if ports[0] == nil {ports[0] = new(guest.Port)}
    return guest.resume(ports[0], port_buffer[:])
}

@(export)
guest_buffer :: proc "c"(size: int) -> uintptr {
    context = runtime.default_context()
    context.allocator = runtime.default_wasm_allocator()
    if size <= 0 || size > 4194304 + 1024 {return 0}
    if err := resize(&port_buffer, size); err != nil {return 0}
    return uintptr(raw_data(port_buffer))
}

@(export)
guest_call :: proc "c"(scope: u32, n: int, cap: int) -> i32 {
    context = runtime.default_context()
    context.allocator = runtime.default_wasm_allocator()
    if n <= 0 || n > 1024 || cap <= 0 || cap > 4194304 || n + cap != len(port_buffer) {return -1}
    p := ports[scope]
    if p == nil {
        p = new(guest.Port)
        p.scope = r.Scope(scope)
        if scope != 0 {p.shared = &mounts}
        ports[scope] = p
    }
    return guest.dispatch(p, port_buffer[:n], port_buffer[n:])
}

// Scope zero is reserved for isolated standalone machines. Other scopes
// can be connected by a host using the same name at both endpoints.
@(export)
guest_mount :: proc "c"(owner, target, rights: u32) -> i32 {
    context = runtime.default_context()
    context.allocator = runtime.default_wasm_allocator()
    name := string(port_buffer[:])
    if target == 0 || rights > 127 {return -1}
    mask := transmute(r.Rights)u16(rights)
    if owner == 0 {
        _, status := r.publish(&mounts, r.Scope(target), name, mask, {})
        return -i32(status)
    }
    f, status := r.open(&mounts, r.Scope(owner), name, mask + {.Delegate})
    if status != .Ok {return -i32(status)}
    if rights == 0 {
        return 0 if r.revoke(&mounts, f.token) else -4
    }
    _, result := r.bind(&mounts, f, r.Scope(target), name, mask)
    return -i32(result)
}
