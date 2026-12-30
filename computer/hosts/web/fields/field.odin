package main

import "base:runtime"
import "../../../core/shaders/bento"
import "../../../engine/fields"
import "../../../sdk/odin/pins"

// Each invocation owns one Wasm instance. All graph and compiler scratch
// allocations expire together after the host copies the result.
@(export)
compile_field :: proc "c"(target: u32, a, b, saved: [^]pins.Row, na, nb, ns: u32, result: ^[2]u32) -> u32 {
    context = runtime.default_context()
    if target > 1 { return 0 }
    rows := saved[:ns]
    graphs: [dynamic]fields.Graph
    for len(rows) > 0 {
        n := int(rows[0][1])
        if n < 2 || n > len(rows) { return 0 }
        append(&graphs, rows[:n])
        rows = rows[n:]
    }
    code, why := fields.compile(fields.Target(target), {a[:na], b[:nb]}, graphs[:])
    if why != "" { code = why }
    result^ = {u32(uintptr(raw_data(code))), u32(len(code))}
    return u32(why == "")
}

@(export)
compile_mesh :: proc "c"(source:[^]byte,n:u32,result:^[2]u32)->u32 {
    context=runtime.default_context()
    seed:bento.Seed
    _,code,why:=bento.cart(&seed,"live.mesh.bento",string(source[:n]))
    if why!="" {code=why}
    result^={u32(uintptr(raw_data(code))),u32(len(code))}
    return u32(why=="")
}
