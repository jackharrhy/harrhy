package main

import "core:os"
import "core:fmt"
import "../../../../engine/fields"

read :: proc(name:string, step, index:int) -> []u8 {
    bytes, err := os.read_entire_file(fmt.aprintf("target/graph-tests/%s%d.%d", name, step, index), context.allocator)
    assert(err == nil)
    return bytes
}

main :: proc() {
    context.allocator = context.temp_allocator
    for name in ([4]string{"Concrete", "Floor", "Steel", "Burnished"}) {
        for step in 0..<2 {
            bytes := read(name, step, 0)
            assert(len(bytes)%size_of(fields.Row) == 0)
            rows := (cast([^]fields.Row)raw_data(bytes))[:len(bytes)/size_of(fields.Row)]
            preview, a := fields.compile(.Preview, {rows, nil})
            live, b := fields.compile(.Receiver, {rows, nil})
            saved, c := fields.compile(.Receiver, {nil, nil}, []fields.Graph{rows})
            assert(a == "" && b == "" && c == "")
            for shader, i in ([3]string{preview, live, saved}) {
                assert(shader == string(read(name, step, i+1)), name)
            }
            free_all(context.temp_allocator)
        }
        fmt.println(name, "6 matching native and Wasm shaders")
    }
}
